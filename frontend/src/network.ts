import type { Address } from "viem";
import { hardhat, sepolia } from "wagmi/chains";

/** `local` = Hardhat FHEVM mock node + @fhevm/mock-utils; `sepolia` = real Zama protocol via @zama-fhe/sdk. */
export const NETWORK: "local" | "sepolia" = import.meta.env.VITE_NETWORK === "local" ? "local" : "sepolia";
export const IS_LOCAL = NETWORK === "local";

export const LOCAL_RPC_URL: string = import.meta.env.VITE_LOCAL_RPC_URL || "http://127.0.0.1:8545";
export const SEPOLIA_RPC_URL: string =
  import.meta.env.VITE_SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";

export const CHAIN = IS_LOCAL ? hardhat : sepolia;
export const RPC_URL = IS_LOCAL ? LOCAL_RPC_URL : SEPOLIA_RPC_URL;

// Local: the first contract deployed by account #0 on a fresh `npx hardhat node`.
// Sepolia: deployments/sepolia/HiddenRanks.json. VITE_HIDDEN_RANKS_ADDRESS overrides either.
const DEFAULT_ADDRESS = IS_LOCAL
  ? "0x5FbDB2315678afecb367f032d93F642f64180aa3"
  : "0x274A07D51f8fee6762e0D17f0bc04A19a83c1557";
export const GAME_ADDRESS = (import.meta.env.VITE_HIDDEN_RANKS_ADDRESS || DEFAULT_ADDRESS) as Address;

/** Polling interval for game state. */
export const POLL_MS = IS_LOCAL ? 1000 : 4000;

/** Hardhat's built-in accounts #1-#3 (mnemonic "test test ... junk"); unlocked on the local node. */
export const LOCAL_ACCOUNTS: Address[] = [
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
];
