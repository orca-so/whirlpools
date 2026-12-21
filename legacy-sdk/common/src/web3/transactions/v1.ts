import type {
  Instruction as V1Instruction,
  TransactionMessage,
  TransactionMessageWithBlockhashLifetime,
  TransactionMessageWithFeePayer,
  V1TransactionConfig as TransactionConfig,
} from "@solana/kit";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  assertIsTransactionMessageWithinSizeLimit,
  setTransactionMessageConfig,
} from "@solana/kit";
import type { Signer, TransactionInstruction } from "@solana/web3.js";
import { ComputeBudgetProgram } from "@solana/web3.js";
import type { TransactionBuilder } from "./transactions-builder";

const COMPUTE_BUDGET_PROGRAM_ADDRESS = address(
  ComputeBudgetProgram.programId.toBase58(),
);
const MAX_COMPUTE_UNIT_LIMIT = 1_400_000;
const MAX_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 0xffffffff;
const MAX_PRIORITY_FEE_LAMPORTS = 0xffffffffffffffffn;

/**
 * Resource configuration required by native transaction version 1 messages.
 *
 * Version 1 defaults both resource limits to zero, so callers must select
 * explicit limits. The priority fee is a total in lamports, not a price per CU.
 */
export type V1TransactionConfig = TransactionConfig &
  Required<
    Pick<TransactionConfig, "computeUnitLimit" | "loadedAccountsDataSizeLimit">
  >;

/**
 * A fully prepared Kit version 1 message. The caller owns its payer, lifetime,
 * and signing flow before passing it to {@link appendToV1TransactionMessage}.
 */
export type V1OuterTransactionMessage = TransactionMessage &
  TransactionMessageWithFeePayer &
  TransactionMessageWithBlockhashLifetime & {
    version: 1;
  };

/**
 * The native version 1 message and legacy signers needed to complete it.
 *
 * Callers must adapt these legacy signers to Kit signers and sign the outer
 * message fee payer in their own signing flow.
 */
export type V1TransactionPayload = {
  message: V1OuterTransactionMessage;
  signers: Signer[];
};

/**
 * Appends a legacy builder to a caller-owned native Kit version 1 message.
 *
 * The legacy builder's cleanup instructions retain their reverse execution
 * order. Legacy compute-budget instructions are rejected because version 1
 * encodes resource limits and total priority fees in its message header.
 */
export function appendToV1TransactionMessage(
  transactionBuilder: TransactionBuilder,
  transactionMessage: V1OuterTransactionMessage,
  config: V1TransactionConfig,
): V1TransactionPayload {
  if (transactionMessage.version !== 1) {
    throw new TypeError("Expected a native version 1 message.");
  }
  const combinedConfig = { ...transactionMessage.config, ...config };
  validateResourceLimits(combinedConfig);
  validatePriorityFee(combinedConfig.priorityFeeLamports);

  const compressedInstruction = transactionBuilder.compressIx(true);
  const message = setTransactionMessageConfig(
    combinedConfig,
    appendTransactionMessageInstructions(
      compressedInstruction.instructions.map(toV1Instruction),
      transactionMessage,
    ),
  );
  if (
    message.instructions.some(
      (ix) => ix.programAddress === COMPUTE_BUDGET_PROGRAM_ADDRESS,
    )
  ) {
    throw new Error(
      "Native version 1 transactions use setTransactionMessageConfig instead of ComputeBudgetProgram instructions.",
    );
  }
  assertIsTransactionMessageWithinSizeLimit(message);

  return {
    message,
    signers: compressedInstruction.signers.concat(
      transactionBuilder.getSigners(),
    ),
  };
}

function validateResourceLimits(config: V1TransactionConfig): void {
  if (
    !Number.isInteger(config.computeUnitLimit) ||
    config.computeUnitLimit < 1 ||
    config.computeUnitLimit > MAX_COMPUTE_UNIT_LIMIT
  ) {
    throw new RangeError(
      "computeUnitLimit must be an integer from 1 through 1400000.",
    );
  }
  if (
    !Number.isInteger(config.loadedAccountsDataSizeLimit) ||
    config.loadedAccountsDataSizeLimit < 1 ||
    config.loadedAccountsDataSizeLimit > MAX_LOADED_ACCOUNTS_DATA_SIZE_LIMIT
  ) {
    throw new RangeError(
      "loadedAccountsDataSizeLimit must be an integer from 1 through 4294967295.",
    );
  }
}

function validatePriorityFee(
  fee: TransactionConfig["priorityFeeLamports"],
): void {
  if (
    fee !== undefined &&
    (typeof fee !== "bigint" || fee < 0n || fee > MAX_PRIORITY_FEE_LAMPORTS)
  ) {
    throw new RangeError(
      "priorityFeeLamports must be an unsigned 64-bit integer.",
    );
  }
}

function toV1Instruction(instruction: TransactionInstruction): V1Instruction {
  return {
    programAddress: address(instruction.programId.toBase58()),
    accounts: instruction.keys.map((account) => ({
      address: address(account.pubkey.toBase58()),
      role: getAccountRole(account.isSigner, account.isWritable),
    })),
    data: new Uint8Array(instruction.data),
  };
}

function getAccountRole(isSigner: boolean, isWritable: boolean): AccountRole {
  if (isSigner) {
    return isWritable
      ? AccountRole.WRITABLE_SIGNER
      : AccountRole.READONLY_SIGNER;
  }
  return isWritable ? AccountRole.WRITABLE : AccountRole.READONLY;
}
