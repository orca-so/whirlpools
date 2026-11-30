# Whirlpools Next.js Example

This example demonstrates how to use the Orca Whirlpools SDK in a Next.js application to build a token swap interface with wallet integration. It runs against Solana devnet.

## Features

- Wallet connection using Wallet Standard
- A single exact-in swap of 0.1 SOL → devUSDC on Orca's devnet SOL/devUSDC Whirlpool (`WhirlpoolDeployment.devnet`)
- Real-time transaction status tracking with a link to the transaction on Solscan

The connected wallet needs devnet SOL to pay for the swap and transaction fees.

## Getting Started

After [building the repository](../../../README.md#getting-started), start the development server:

```bash
yarn workspace @orca-so/whirlpools-example-ts-next start
```

Navigate to [http://localhost:3000](http://localhost:3000).

By default the example uses the public devnet RPC endpoint (`https://api.devnet.solana.com`), which is rate limited. To use a different devnet RPC endpoint, set `NEXT_PUBLIC_RPC_URL` before starting the server:

```bash
NEXT_PUBLIC_RPC_URL=https://your-devnet-rpc.example.com yarn workspace @orca-so/whirlpools-example-ts-next start
```

## Using as a Standalone Project

This example references the local version of the Whirlpools SDK via the monorepo workspace (`"@orca-so/whirlpools": "*"`).

To use this as a standalone project outside the monorepo:

1. Copy this directory to your desired location
2. Update `package.json` to use the published package version:
   ```json
   "@orca-so/whirlpools": "^{current version}"
   ```
3. In `tsconfig.json`, replace `"extends": "../../../tsconfig.json"` with your own `compilerOptions` (the root config only exists inside the monorepo).
4. Remove the `CopyWebpackPlugin` block (and the `copy-webpack-plugin` dev dependency) from `next.config.mjs`. It copies the WebAssembly file from `../../../ts-sdk/core`, which only exists inside the monorepo.
5. Run `npm install` or `yarn install`
6. Start the development server with `npm run start` or `yarn start`

## WebAssembly Configuration

The Orca SDK uses WebAssembly for performance-critical operations. See `next.config.mjs` for the required webpack configuration that enables `experiments.asyncWebAssembly` and adds `@orca-so/whirlpools-core` to `serverExternalPackages`.
