# Hidden Ranks frontend

React + Vite + wagmi/RainbowKit. FHE goes through one small adapter (`src/fhe/`): `@zama-fhe/sdk` on Sepolia,
`@fhevm/mock-utils` against a local Hardhat FHEVM mock node.

## Local game (no wallet extension needed)

```bash
# terminal 1, repo root: FHEVM mock node (auto-deploys HiddenRanks at 0x5FbDB…0aa3)
npm run node:local

# terminal 2
cd frontend
npm install
npm run dev:local        # http://localhost:5173
```

Open two tabs (each tab keeps its own session). Connect "Local player 1" in one and "Local player 2" in the other.

Checks against the local node:

```bash
npm run smoke:local      # adapter: encrypt, user/public decrypt, one fight
npm run e2e:local        # Playwright: two players play a full game in the browser
```

## Sepolia

```bash
cp .env.example .env     # set VITE_HIDDEN_RANKS_ADDRESS (and optionally VITE_SEPOLIA_RPC_URL)
npm run dev
```

All reads go through `VITE_SEPOLIA_RPC_URL`, never the wallet's provider.

After changing the contract, regenerate the ABI from the repo root: `npm run compile && npm run export:abi`.
