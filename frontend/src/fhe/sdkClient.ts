import type { Address, Hex } from "viem";
import type { ZamaSDK } from "@zama-fhe/sdk";
import { lower, type FheClient } from "./types";

/** FheClient backed by @zama-fhe/sdk (used on Sepolia). */
export function createSdkClient(sdk: ZamaSDK): FheClient {
  return {
    kind: "sdk",

    async encryptU8(contract: Address, user: Address, values: number[]) {
      const res = await sdk.encrypt({
        values: values.map((v) => ({ type: "euint8" as const, value: BigInt(v) })),
        contractAddress: contract,
        userAddress: user,
      });
      return { handles: [...res.encryptedValues] as Hex[], inputProof: res.inputProof };
    },

    // Builds/uses the EIP-712 decryption permit (one wallet signature, then cached by the SDK).
    async userDecrypt(contract: Address, handles: Hex[]) {
      const res = await sdk.decryption.decryptValues(
        handles.map((encryptedValue) => ({ encryptedValue, contractAddress: contract })),
      );
      const out: Record<string, bigint> = {};
      for (const [h, v] of Object.entries(res)) out[lower(h)] = BigInt(v as bigint | number | boolean);
      return out;
    },

    async publicDecrypt(handles: Hex[]) {
      const res = await sdk.decryption.decryptPublicValues(handles);
      const clearValues: Record<string, bigint | boolean> = {};
      for (const [h, v] of Object.entries(res.clearValues)) {
        clearValues[lower(h)] = typeof v === "boolean" ? v : BigInt(v as bigint);
      }
      return { clearValues, abiEncodedClearValues: res.abiEncodedClearValues, decryptionProof: res.decryptionProof };
    },
  };
}
