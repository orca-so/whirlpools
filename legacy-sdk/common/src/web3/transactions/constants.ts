import { PACKET_DATA_SIZE } from "@solana/web3.js";

/** Maximum signed wire size in bytes for legacy and V0 transactions. */
export const TX_SIZE_LIMIT = PACKET_DATA_SIZE;

/** Maximum length of the same packet in padded base64 characters. */
export const TX_BASE64_ENCODED_SIZE_LIMIT = Math.ceil(TX_SIZE_LIMIT / 3) * 4;

// A dummy blockhash to use for measuring transaction sizes
export const MEASUREMENT_BLOCKHASH = {
  blockhash: "65FJ2gp6jC2x87bycfdZpxDyjiodcAoymxR6PMZzfavY",
  lastValidBlockHeight: 160381350,
};
