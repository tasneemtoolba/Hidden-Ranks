import type { Address, Hex } from "viem";

/** Result of a public decryption: values plus the KMS proof the contract verifies. */
export interface PublicDecryption {
  /** Clear values keyed by handle (lower-case hex). Booleans come back as bigint 0n/1n or boolean. */
  clearValues: Record<string, bigint | boolean>;
  /** ABI-encoded clear values, in request order: pass straight to the contract. */
  abiEncodedClearValues: Hex;
  /** KMS signatures: pass straight to the contract. */
  decryptionProof: Hex;
}

/**
 * The only FHE surface the app uses. Two implementations:
 * - `sdkClient`  : @zama-fhe/sdk (Sepolia, real relayer + KMS)
 * - `mockClient` : @fhevm/mock-utils against a local Hardhat FHEVM mock node
 */
export interface FheClient {
  readonly kind: "sdk" | "mock";
  /** Encrypt uint8 values as inputs for `contract`, bound to `user`. */
  encryptU8(contract: Address, user: Address, values: number[]): Promise<{ handles: Hex[]; inputProof: Hex }>;
  /** Decrypt handles the connected user is allowed to read. Keys are lower-case handles. */
  userDecrypt(contract: Address, handles: Hex[]): Promise<Record<string, bigint>>;
  /** Decrypt handles marked publicly decryptable. Request each handle once (no duplicates). */
  publicDecrypt(handles: Hex[]): Promise<PublicDecryption>;
}

export const lower = (h: string) => h.toLowerCase();
