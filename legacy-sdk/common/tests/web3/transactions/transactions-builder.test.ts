import type { TransactionInstruction } from "@solana/web3.js";
import { ComputeBudgetProgram, SystemProgram, Keypair } from "@solana/web3.js";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransactionMessage,
  createTransactionMessage,
  getCompiledTransactionMessageCodec,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageConfig,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import {
  defaultTransactionBuilderOptions,
  isVersionedTransaction,
  MEASUREMENT_BLOCKHASH,
  TransactionBuilder,
} from "../../../src/web3";
import { appendToV1TransactionMessage } from "../../../src/web3/transactions/v1";
import { createTestContext } from "../../test-context";

describe("transactions-builder", () => {
  const ctx = createTestContext();

  describe("txnSize", () => {
    const buildTransactionBuilder = (
      transferIxNum: number,
      version: "legacy" | number,
    ) => {
      const { wallet, connection } = ctx;

      const ixs: TransactionInstruction[] = [];
      for (let i = 0; i < transferIxNum; i++) {
        ixs.push(
          SystemProgram.transfer({
            programId: SystemProgram.programId,
            fromPubkey: wallet.publicKey,
            lamports: 10_000_000,
            toPubkey: Keypair.generate().publicKey,
          }),
        );
      }

      const builder = new TransactionBuilder(connection, wallet, {
        ...defaultTransactionBuilderOptions,
        defaultBuildOption: {
          maxSupportedTransactionVersion: version,
          latestBlockhash: MEASUREMENT_BLOCKHASH,
          blockhashCommitment: "confirmed",
        },
      });

      builder.addInstruction({
        instructions: ixs,
        cleanupInstructions: [],
        signers: [],
      });

      return builder;
    };

    it("empty", async () => {
      const { wallet, connection } = ctx;
      const builder = new TransactionBuilder(connection, wallet);

      const size = builder.txnSize();
      expect(size).toEqual(0);
    });

    it("legacy: size < PACKET_DATA_SIZE", async () => {
      const builder = buildTransactionBuilder(15, "legacy");

      // should be legacy
      const transaction = await builder.build();
      expect(isVersionedTransaction(transaction.transaction)).toBeFalsy();

      const size = builder.txnSize();
      expect(size).toEqual(901);
    });

    it("legacy: size > PACKET_DATA_SIZE", async () => {
      const builder = buildTransactionBuilder(22, "legacy");

      // should be legacy
      const transaction = await builder.build();
      expect(isVersionedTransaction(transaction.transaction)).toBeFalsy();

      // logical size: 1244 > PACKET_DATA_SIZE
      expect(() => builder.txnSize()).toThrow(
        /Unable to measure transaction size/,
      );
    });

    it("v0: size < PACKET_DATA_SIZE", async () => {
      const builder = buildTransactionBuilder(15, 0);

      // should be versioned
      const transaction = await builder.build();
      expect(isVersionedTransaction(transaction.transaction)).toBeTruthy();

      const size = builder.txnSize();
      expect(size).toEqual(903);
    });

    it("v0: size > PACKET_DATA_SIZE", async () => {
      const builder = buildTransactionBuilder(22, 0);

      // should be versioned
      const transaction = await builder.build();
      expect(isVersionedTransaction(transaction.transaction)).toBeTruthy();

      // logical size: 1246 > PACKET_DATA_SIZE
      expect(() => builder.txnSize()).toThrow(
        /Unable to measure transaction size/,
      );
    });

    it("v0: size >> PACKET_DATA_SIZE", async () => {
      const builder = buildTransactionBuilder(42, 0);

      // should be versioned
      const transaction = await builder.build();
      expect(isVersionedTransaction(transaction.transaction)).toBeTruthy();

      // logical size: 2226 >> PACKET_DATA_SIZE
      expect(() => builder.txnSize()).toThrow(
        /Unable to measure transaction size/,
      );
    });
  });

  describe("appendToV1TransactionMessage", () => {
    const config = {
      computeUnitLimit: 100_000,
      loadedAccountsDataSizeLimit: 1_000_000,
      priorityFeeLamports: 10n,
    };

    const createOuterMessage = () => {
      return pipe(
        createTransactionMessage({ version: 1 }),
        (message) =>
          setTransactionMessageFeePayer(
            address(Keypair.generate().publicKey.toBase58()),
            message,
          ),
        (message) =>
          setTransactionMessageLifetimeUsingBlockhash(
            {
              blockhash: blockhash("11111111111111111111111111111111"),
              lastValidBlockHeight: 1n,
            },
            message,
          ),
        (message) => setTransactionMessageConfig({ heapSize: 32_768 }, message),
      );
    };

    it("preserves native config, cleanup order, and all signers", () => {
      const { wallet, connection } = ctx;
      const firstRecipient = Keypair.generate().publicKey;
      const secondRecipient = Keypair.generate().publicKey;
      const firstCleanupRecipient = Keypair.generate().publicKey;
      const secondCleanupRecipient = Keypair.generate().publicKey;
      const instructionSigner = Keypair.generate();
      const additionalSigner = Keypair.generate();
      const builder = new TransactionBuilder(connection, wallet);

      builder
        .addInstruction({
          instructions: [
            SystemProgram.transfer({
              fromPubkey: wallet.publicKey,
              toPubkey: firstRecipient,
              lamports: 1,
            }),
          ],
          cleanupInstructions: [
            SystemProgram.transfer({
              fromPubkey: wallet.publicKey,
              toPubkey: firstCleanupRecipient,
              lamports: 1,
            }),
          ],
          signers: [instructionSigner],
        })
        .addInstruction({
          instructions: [
            SystemProgram.transfer({
              fromPubkey: wallet.publicKey,
              toPubkey: secondRecipient,
              lamports: 1,
            }),
          ],
          cleanupInstructions: [
            SystemProgram.transfer({
              fromPubkey: wallet.publicKey,
              toPubkey: secondCleanupRecipient,
              lamports: 1,
            }),
          ],
          signers: [],
        })
        .addSigner(additionalSigner);

      const result = appendToV1TransactionMessage(
        builder,
        createOuterMessage(),
        config,
      );

      expect(result.message.version).toEqual(1);
      expect(result.message.config).toEqual({ ...config, heapSize: 32_768 });
      expect(result.signers).toEqual([instructionSigner, additionalSigner]);
      expect(
        result.message.instructions.map((instruction) => {
          return instruction.accounts?.[1].address;
        }),
      ).toEqual([
        address(firstRecipient.toBase58()),
        address(secondRecipient.toBase58()),
        address(secondCleanupRecipient.toBase58()),
        address(firstCleanupRecipient.toBase58()),
      ]);
      expect(result.message.instructions[0].accounts?.[0].role).toEqual(
        AccountRole.WRITABLE_SIGNER,
      );
      const compiledMessage = compileTransactionMessage(result.message);
      const codec = getCompiledTransactionMessageCodec();
      expect(codec.decode(codec.encode(compiledMessage))).toEqual(
        compiledMessage,
      );
    });

    it("rejects legacy compute-budget instructions", () => {
      const { wallet, connection } = ctx;
      const builder = new TransactionBuilder(connection, wallet);
      builder.addInstruction({
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units: 100_000 }),
        ],
        cleanupInstructions: [],
        signers: [],
      });

      expect(() =>
        appendToV1TransactionMessage(builder, createOuterMessage(), config),
      ).toThrow(/setTransactionMessageConfig/);
    });

    it("rejects legacy compute-budget instructions on the outer message", () => {
      const { wallet, connection } = ctx;
      const builder = new TransactionBuilder(connection, wallet);
      const outerMessage = appendTransactionMessageInstructions(
        [
          {
            data: new Uint8Array([2]),
            programAddress: address(ComputeBudgetProgram.programId.toBase58()),
          },
        ],
        createOuterMessage(),
      );

      expect(() =>
        appendToV1TransactionMessage(builder, outerMessage, config),
      ).toThrow(/setTransactionMessageConfig/);
    });

    it("validates the effective fee after applying overrides", () => {
      const { wallet, connection } = ctx;
      const builder = new TransactionBuilder(connection, wallet);
      const limits = {
        computeUnitLimit: config.computeUnitLimit,
        loadedAccountsDataSizeLimit: config.loadedAccountsDataSizeLimit,
      };
      const outer = setTransactionMessageConfig(
        { priorityFeeLamports: 1n << 64n },
        createOuterMessage(),
      );
      expect(() =>
        appendToV1TransactionMessage(builder, outer, limits),
      ).toThrow(/priorityFeeLamports/);
      const { message } = appendToV1TransactionMessage(builder, outer, config);
      expect(message.config?.priorityFeeLamports).toEqual(10n);
      expect(outer.config?.priorityFeeLamports).toEqual(1n << 64n);
    });

    it("rejects a numeric fee from JavaScript callers", () => {
      const { wallet, connection } = ctx;
      const builder = new TransactionBuilder(connection, wallet);
      expect(() =>
        appendToV1TransactionMessage(builder, createOuterMessage(), {
          ...config,
          // @ts-expect-error Kit requires bigint even for small fees.
          priorityFeeLamports: 10,
        }),
      ).toThrow(RangeError);
    });

    it("validates native version 1 resource limits", () => {
      const { wallet, connection } = ctx;
      const builder = new TransactionBuilder(connection, wallet);

      expect(() =>
        appendToV1TransactionMessage(builder, createOuterMessage(), {
          ...config,
          computeUnitLimit: 0,
        }),
      ).toThrow(/computeUnitLimit/);
      expect(() =>
        appendToV1TransactionMessage(builder, createOuterMessage(), {
          ...config,
          loadedAccountsDataSizeLimit: 0,
        }),
      ).toThrow(/loadedAccountsDataSizeLimit/);
      expect(() =>
        appendToV1TransactionMessage(builder, createOuterMessage(), {
          ...config,
          priorityFeeLamports: -1n,
        }),
      ).toThrow(/priorityFeeLamports/);
    });

    it("rejects messages that exceed the packet size limit", () => {
      const { wallet, connection } = ctx;
      const builder = new TransactionBuilder(connection, wallet);
      const instructions = Array.from({ length: 100 }, () => {
        return SystemProgram.transfer({
          fromPubkey: wallet.publicKey,
          toPubkey: Keypair.generate().publicKey,
          lamports: 1,
        });
      });
      builder.addInstruction({
        instructions,
        cleanupInstructions: [],
        signers: [],
      });

      expect(() =>
        appendToV1TransactionMessage(builder, createOuterMessage(), config),
      ).toThrow();
    });
  });
});
