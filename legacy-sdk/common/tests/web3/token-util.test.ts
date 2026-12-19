import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
  TokenOwnerOffCurveError,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import type { Connection } from "@solana/web3.js";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import BN from "bn.js";
import { ZERO } from "../../src/math";
import { resolveOrCreateATA } from "../../src/web3/ata-util";
import { TokenUtil } from "../../src/web3/token-util";

describe("token-util", () => {
  const payer = Keypair.generate().publicKey;
  const [offCurveOwner] = PublicKey.findProgramAddressSync(
    [Buffer.from("off-curve-owner")],
    TOKEN_PROGRAM_ID,
  );

  it("rejects off-curve owner for WSOL ATA by default", () => {
    expect(() =>
      TokenUtil.createWrappedNativeAccountInstruction(
        offCurveOwner,
        ZERO,
        0,
        payer,
        undefined,
        "ata",
      ),
    ).toThrow(TokenOwnerOffCurveError);
  });

  it("allows off-curve owner for WSOL ATA when allowPDAOwnerAddress is true", () => {
    const expectedAta = getAssociatedTokenAddressSync(
      NATIVE_MINT,
      offCurveOwner,
      true,
    );

    const resolved = TokenUtil.createWrappedNativeAccountInstruction(
      offCurveOwner,
      new BN(LAMPORTS_PER_SOL),
      0,
      payer,
      payer,
      "ata",
      true,
    );

    expect(resolved.address.equals(expectedAta)).toBe(true);
    expect(resolved.tokenProgram.equals(TOKEN_PROGRAM_ID)).toBe(true);
    expect(resolved.instructions.length).toBe(3);
    expect(
      resolved.instructions[0].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID),
    ).toBe(true);
    expect(
      resolved.instructions[1].programId.equals(SystemProgram.programId),
    ).toBe(true);
    expect(resolved.instructions[2].programId.equals(TOKEN_PROGRAM_ID)).toBe(
      true,
    );
    expect(resolved.cleanupInstructions.length).toBe(1);
    expect(
      resolved.cleanupInstructions[0].programId.equals(TOKEN_PROGRAM_ID),
    ).toBe(true);
    expect(resolved.signers.length).toBe(0);
  });

  it("resolveOrCreateATA forwards allowPDAOwnerAddress for NATIVE_MINT with ata method", async () => {
    const unusedConnection = {} as Connection;
    const expectedAta = getAssociatedTokenAddressSync(
      NATIVE_MINT,
      offCurveOwner,
      true,
    );

    await expect(
      resolveOrCreateATA(
        unusedConnection,
        offCurveOwner,
        NATIVE_MINT,
        async () => 0,
        ZERO,
        payer,
        false,
        false,
        "ata",
      ),
    ).rejects.toThrow(TokenOwnerOffCurveError);

    const resolved = await resolveOrCreateATA(
      unusedConnection,
      offCurveOwner,
      NATIVE_MINT,
      async () => 0,
      ZERO,
      payer,
      false,
      true,
      "ata",
    );

    expect(resolved.address.equals(expectedAta)).toBe(true);
    expect(resolved.instructions.length).toBe(1);
    expect(
      resolved.instructions[0].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID),
    ).toBe(true);
  });
});
