# Decisions

| # | Decision | Why |
|---|---|---|
| 1 | The project lives in `hidden-ranks/` with a fresh git history, scaffolded from `zama-ai/fhevm-hardhat-template`. | The parent folder holds other hackathon projects. Template history isn't needed. |
| 2 | Keep the template's Hardhat 2 + `@fhevm/hardhat-plugin` 0.4.2 rather than Hardhat 3 + `@fhevm/hardhat-plugin-v3`. | The brief asks for the template. The zama-solidity skill calls Hardhat 2 "legacy" but supported, and switching costs time before the deadline. |
| 3 | `@fhevm/solidity` stays at 0.11.1 (not 0.13.4). | `@openzeppelin/confidential-contracts@0.5.3` pins a peer of 0.11.1, which ERC-7984 stakes need. |
| 4 | Frontend uses wagmi 2 + RainbowKit 2. | RainbowKit 2 requires wagmi 2. `@zama-fhe/react-sdk/wagmi` feature-detects wagmi 2 (`watchAccount`) vs 3 (`watchConnection`). |
| 5 | COEP is `credentialless`, not `require-corp`. | It keeps wallet icons and other cross-origin assets loading while still enabling SharedArrayBuffer in Chromium and Firefox. Safari falls back to single-threaded encryption. |
| 6 | All reads use a public Sepolia RPC (`VITE_SEPOLIA_RPC_URL`, default publicnode) as the wagmi transport. | Some wallets (e.g. Rabby) return empty results through their injected provider. |
