/**
 * Shared Sepolia plumbing for the scripts that play HiddenRanks from Node (smoke test, bot):
 * the deployed contract, the Zama SDK per signer, and sends / public decryptions that survive
 * Sepolia's reorgs and the coprocessor's lag.
 */
import "dotenv/config";
import { readFileSync } from "node:fs";
import { JsonRpcProvider, Wallet, isError, type BaseWallet, type ContractTransactionResponse } from "ethers";
import { MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { sepolia, type FheChain } from "@zama-fhe/sdk/chains";
import { createConfig } from "@zama-fhe/sdk/ethers";
import { node } from "@zama-fhe/sdk/node";

export const RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
export const deployment = JSON.parse(readFileSync("deployments/sepolia/HiddenRanks.json", "utf8"));
export const ADDRESS = deployment.address as `0x${string}`;

export const provider = new JsonRpcProvider(RPC);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A wallet from a private key in .env (with or without the 0x prefix). */
export const wallet = (key: string) => new Wallet(key.replace(/^(0x)?/, "0x"), provider);

const chain = { ...sepolia, network: RPC } as const satisfies FheChain;
export const sdkFor = (signer: BaseWallet) =>
  new ZamaSDK(
    createConfig({ chains: [chain], signer, storage: new MemoryStorage(), relayers: { [chain.id]: node() } }),
  );

/**
 * Sends a tx and waits for it. A revert is retried: Sepolia can reorg the block that held the previous tx,
 * so a call that depends on it (e.g. resolveSetup after the last commitSetup) may land first and revert.
 * A reverted tx changes no state, so resending it is safe.
 */
export async function sendTx(
  send: () => Promise<ContractTransactionResponse>,
  onRetry: (attempt: number, why: string) => void = () => {},
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await (await send()).wait())!;
    } catch (e) {
      // ethers throws CALL_EXCEPTION for a reverted tx (and for a failed gas estimate).
      if (!isError(e, "CALL_EXCEPTION") || attempt === 3) throw e;
      onRetry(attempt, `${e.revert?.name ?? "reverted"} (${e.receipt?.hash ?? "estimate"})`);
      await sleep(6000);
    }
  }
}

/** Public decryption with retries: the coprocessor/KMS can lag behind a mined tx. */
export async function publicDecrypt(
  sdk: ZamaSDK,
  handles: string[],
  onRetry: (attempt: number, why: string) => void = () => {},
) {
  const unique = [...new Set(handles.map((h) => h.toLowerCase()))] as `0x${string}`[];
  for (let attempt = 1; attempt <= 60; attempt++) {
    try {
      return { ...(await sdk.decryption.decryptPublicValues(unique)), attempts: attempt };
    } catch (e) {
      onRetry(attempt, (e instanceof Error ? e.message : String(e)).slice(0, 200));
      await sleep(3000);
    }
  }
  throw new Error("public decryption did not succeed within ~3 min");
}
