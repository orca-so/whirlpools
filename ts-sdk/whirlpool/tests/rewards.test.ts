import {
  fetchPosition,
  getInitializeRewardV2Instruction,
  getTokenBadgeAddress,
  getPositionAddress,
  getSetRewardEmissionsV2Instruction,
} from "@orca-so/whirlpools-client";
import {
  fetchToken,
  getTransferInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import type { Address } from "@solana/kit";
import assert from "assert";
import { beforeAll, describe, it } from "vitest";
import {
  closePositionInstructions,
  decreaseLiquidityInstructions,
} from "../src/decreaseLiquidity";
import { harvestPositionInstructions } from "../src/harvest";
import {
  getTestContext,
  rpc,
  sendTransaction,
  signer,
  TEST_WHIRLPOOL_DEPLOYMENTS,
} from "./utils/mockRpc";
import { getNextKeypair } from "./utils/keypair";
import { setupPosition, setupWhirlpool } from "./utils/program";
import { setupAta, setupMint } from "./utils/token";

// Liquidity-mining rewards: initialize a reward on a pool, fund its vault, set emissions,
// let time pass and check that harvest / decrease / close collect exactly what they quote.

const EMISSIONS_PER_SECOND = 1_000n; // reward token base units per second
const ELAPSED_SECONDS = 600n;

const testContext = await getTestContext();

function advanceClock(seconds: bigint) {
  const clock = testContext.getClock();
  clock.unixTimestamp = clock.unixTimestamp + seconds;
  testContext.setClock(clock);
}

describe.each(TEST_WHIRLPOOL_DEPLOYMENTS)(
  "Rewards ($programId)",
  (whirlpoolDeployment) => {
    const tickSpacing = 64;
    const liquidity = 100_000n;
    let rewardMint: Address;
    let rewardAta: Address;
    let pool: Address;
    const positions: Map<string, Address> = new Map();

    beforeAll(async () => {
      const mintA = await setupMint();
      const mintB = await setupMint();
      rewardMint = await setupMint();
      await setupAta(mintA, { amount: 1_000_000n });
      await setupAta(mintB, { amount: 1_000_000n });
      rewardAta = await setupAta(rewardMint, { amount: 1_000_000_000n });
      pool = await setupWhirlpool(mintA, mintB, tickSpacing, {
        whirlpoolDeployment,
      });

      // in range (current tick is 0) and out of range (above the current price)
      for (const name of ["harvest", "decrease", "close"]) {
        positions.set(
          name,
          await setupPosition(pool, {
            tickLower: -128,
            tickUpper: 128,
            liquidity,
            whirlpoolDeployment,
          }),
        );
      }
      positions.set(
        "out of range",
        await setupPosition(pool, {
          tickLower: 128,
          tickUpper: 256,
          liquidity,
          whirlpoolDeployment,
        }),
      );

      // the test config uses `signer` as reward emissions super authority,
      // which a new pool inherits as its reward authority
      const rewardVault = getNextKeypair();
      const [rewardTokenBadge] = await getTokenBadgeAddress(
        rewardMint,
        whirlpoolDeployment,
      );
      await sendTransaction([
        getInitializeRewardV2Instruction(
          {
            rewardAuthority: signer,
            funder: signer,
            whirlpool: pool,
            rewardMint,
            rewardTokenBadge,
            rewardVault,
            rewardTokenProgram: TOKEN_PROGRAM_ADDRESS,
            rewardIndex: 0,
          },
          { programAddress: whirlpoolDeployment.programId },
        ),
      ]);
      await sendTransaction([
        getTransferInstruction({
          source: rewardAta,
          destination: rewardVault.address,
          authority: signer,
          amount: EMISSIONS_PER_SECOND * 86_400n * 2n,
        }),
        getSetRewardEmissionsV2Instruction(
          {
            whirlpool: pool,
            rewardAuthority: signer,
            rewardVault: rewardVault.address,
            rewardIndex: 0,
            emissionsPerSecondX64: EMISSIONS_PER_SECOND << 64n,
          },
          { programAddress: whirlpoolDeployment.programId },
        ),
      ]);

      advanceClock(ELAPSED_SECONDS);
    });

    const rewardBalance = async () =>
      (await fetchToken(rpc, rewardAta)).data.amount;

    it("Should collect the quoted rewards when harvesting an in-range position", async () => {
      const before = await rewardBalance();
      const { instructions, rewardsQuote } = await harvestPositionInstructions(
        rpc,
        positions.get("harvest")!,
        { whirlpoolDeployment },
      );
      const quoted = rewardsQuote.rewards[0].rewardsOwed;
      assert.ok(quoted > 0n, "in-range position should have rewards owed");
      // three in-range positions share the emissions equally (the out-of-range one gets nothing)
      assert.ok(quoted <= (EMISSIONS_PER_SECOND * ELAPSED_SECONDS) / 3n);
      await sendTransaction(instructions);
      assert.strictEqual(await rewardBalance(), before + quoted);
    });

    it("Should quote and collect no rewards for an out-of-range position", async () => {
      const before = await rewardBalance();
      const { instructions, rewardsQuote } = await harvestPositionInstructions(
        rpc,
        positions.get("out of range")!,
        { whirlpoolDeployment },
      );
      assert.strictEqual(rewardsQuote.rewards[0].rewardsOwed, 0n);
      await sendTransaction(instructions);
      assert.strictEqual(await rewardBalance(), before);
    });

    it("Should keep accrued rewards collectable after all liquidity is removed", async () => {
      const positionMint = positions.get("decrease")!;
      const { instructions: decrease } = await decreaseLiquidityInstructions(
        rpc,
        positionMint,
        { liquidity },
        { whirlpoolDeployment },
      );
      await sendTransaction(decrease);
      const [positionAddress] = await getPositionAddress(
        positionMint,
        whirlpoolDeployment.programId,
      );
      const position = await fetchPosition(rpc, positionAddress);
      assert.strictEqual(position.data.liquidity, 0n);
      assert.ok(position.data.rewardInfos[0].amountOwed > 0n);

      // time passing after the position is empty must not add rewards
      advanceClock(ELAPSED_SECONDS);
      const before = await rewardBalance();
      const { instructions, rewardsQuote } = await harvestPositionInstructions(
        rpc,
        positionMint,
        { whirlpoolDeployment },
      );
      assert.strictEqual(
        rewardsQuote.rewards[0].rewardsOwed,
        position.data.rewardInfos[0].amountOwed,
      );
      await sendTransaction(instructions);
      assert.strictEqual(
        await rewardBalance(),
        before + position.data.rewardInfos[0].amountOwed,
      );
    });

    it("Should collect the quoted rewards when closing a position", async () => {
      const positionMint = positions.get("close")!;
      const before = await rewardBalance();
      const { instructions, rewardsQuote } = await closePositionInstructions(
        rpc,
        positionMint,
        { whirlpoolDeployment },
      );
      const quoted = rewardsQuote.rewards[0].rewardsOwed;
      assert.ok(quoted > 0n);
      await sendTransaction(instructions);
      assert.strictEqual(await rewardBalance(), before + quoted);
      const [positionAddress] = await getPositionAddress(
        positionMint,
        whirlpoolDeployment.programId,
      );
      const account = await rpc.getAccountInfo(positionAddress).send();
      assert.strictEqual(account.value, null);
    });
  },
);
