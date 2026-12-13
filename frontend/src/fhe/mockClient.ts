import type { Address, Hex } from "viem";
import { ethers } from "ethers";
import { MockFhevmInstance, contracts } from "@fhevm/mock-utils";
import { lower, type FheClient } from "./types";

// Local only: talks to `npx hardhat node`, whose FHEVM mock engine answers the fhevm_relayer_* RPC methods.
const ACL = "0x50157CFfD6bBFA2DECe204a89ec419c23ef5755D";
const KMS = "0x901F8942346f7AB3a01F6D7613119Bca447Bb030";
const ACL_ABI = ["function persistAllowed(bytes32 handle, address account) view returns (bool)"];

/** FheClient backed by @fhevm/mock-utils (used against a local Hardhat FHEVM mock node). */
export async function createMockClient(rpcUrl: string, getUser: () => Address | undefined): Promise<FheClient> {
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const meta = (await provider.send("fhevm_relayer_metadata", [])) as {
    chainId: number;
    gatewayChainId: number;
    ACLAddress: Hex;
    KMSVerifierAddress: Hex;
    InputVerifierAddress: Hex;
  };
  const repo = await contracts.FhevmContractsRepository.create(provider, {
    aclContractAddress: meta.ACLAddress ?? (ACL as Hex),
    kmsContractAddress: meta.KMSVerifierAddress ?? (KMS as Hex),
  });
  const instance = await MockFhevmInstance.create(
    provider,
    provider,
    {
      aclContractAddress: meta.ACLAddress as Hex,
      chainId: meta.chainId,
      gatewayChainId: meta.gatewayChainId,
      inputVerifierContractAddress: meta.InputVerifierAddress as Hex,
      kmsContractAddress: meta.KMSVerifierAddress as Hex,
      verifyingContractAddressDecryption: repo.kmsVerifier.eip712Domain.verifyingContract as Hex,
      verifyingContractAddressInputVerification: repo.inputVerifier.eip712Domain.verifyingContract as Hex,
    },
    {
      inputVerifierProperties: repo.inputVerifier.inputVerifierProperties,
      kmsVerifierProperties: repo.kmsVerifier.kmsVerifierProperties,
    },
  );
  const acl = new ethers.Contract(meta.ACLAddress, ACL_ABI, provider);

  return {
    kind: "mock",

    async encryptU8(contract: Address, user: Address, values: number[]) {
      const input = instance.createEncryptedInput(contract, user);
      for (const v of values) input.add8(v);
      const enc = await input.encrypt();
      return {
        handles: enc.handles.map((h) => ethers.hexlify(h) as Hex),
        inputProof: ethers.hexlify(enc.inputProof) as Hex,
      };
    },

    // Mock: enforce the same ACL rule as the KMS (both the user and the contract must be allowed),
    // then read the cleartext from the mock coprocessor. On Sepolia the SDK does the real permit flow.
    async userDecrypt(contract: Address, handles: Hex[]) {
      const user = getUser();
      if (!user) throw new Error("No connected account");
      for (const h of handles) {
        const [userOk, contractOk] = await Promise.all([acl.persistAllowed(h, user), acl.persistAllowed(h, contract)]);
        if (!userOk || !contractOk) throw new Error(`Not allowed to decrypt ${h}`);
      }
      const clear = (await provider.send("fhevm_getClearText", [handles])) as string[];
      const out: Record<string, bigint> = {};
      handles.forEach((h, i) => (out[lower(h)] = BigInt(clear[i])));
      return out;
    },

    async publicDecrypt(handles: Hex[]) {
      const res = await instance.publicDecrypt(handles);
      const clearValues: Record<string, bigint | boolean> = {};
      for (const [h, v] of Object.entries(res.clearValues)) {
        clearValues[lower(h)] = typeof v === "boolean" ? v : BigInt(v as bigint);
      }
      return {
        clearValues,
        abiEncodedClearValues: res.abiEncodedClearValues as Hex,
        decryptionProof: res.decryptionProof as Hex,
      };
    },
  };
}
