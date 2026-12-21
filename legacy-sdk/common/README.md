# Orca Common SDK
This package contains a set of utility functions used by other Typescript components in Orca.

## Adding legacy instructions to a Kit V1 message

Use Node.js 20.18 or newer for this entry point. Install the optional `@solana/kit` 8.x peer and import
`appendToV1TransactionMessage` from `@orca-so/common-sdk/v1`. On a cluster
supporting native V1 messages, pass a legacy builder, a Kit version 1 message
with its fee payer and blockhash lifetime, and the resource limits for the
whole transaction.

```ts
const { message, signers } = appendToV1TransactionMessage(builder, outerMessage, {
  computeUnitLimit,
  loadedAccountsDataSizeLimit,
  priorityFeeLamports,
});
```

The priority fee is a total in lamports. Omit it to preserve the existing fee.
The helper appends instructions and cleanup steps, rejects legacy compute-budget
instructions, and checks the resulting message size. Use the returned web3.js
signers alongside the payer and any other required signers in your Kit signing flow.
