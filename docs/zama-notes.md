# Zama notes: exact APIs and versions used

Checked on 2026-12-12 against the installed packages, the official Zama Skills (`zama-ai/skills`: zama-protocol,
zama-solidity, zama-typescript), `zama-ai/sdk` v3.9.2 docs, and `zama-ai/protocol-registry` `testnet.json`.

## Package versions

| Package                                | Version     | Where     | Notes                                                                                                                                                            |
| -------------------------------------- | ----------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@fhevm/solidity`                      | 0.11.1      | contracts | Pinned by `@openzeppelin/confidential-contracts@0.5.3` (peer `0.11.1`). Latest is 0.13.4; we stay on 0.11.1 so ERC-7984 compiles against the same `FHE` library. |
| `@fhevm/hardhat-plugin`                | 0.4.2       | contracts | Hardhat 2 plugin shipped by `fhevm-hardhat-template` (mock mode for tests).                                                                                      |
| `@fhevm/mock-utils`                    | 0.4.2       | contracts | Mock coprocessor/KMS used by the plugin.                                                                                                                         |
| `hardhat`                              | 2.28.x      | contracts | From the template.                                                                                                                                               |
| `@openzeppelin/confidential-contracts` | 0.5.3       | contracts | ERC-7984 (Milestone 5).                                                                                                                                          |
| `@zama-fhe/sdk`                        | 3.9.2       | frontend  | Core client SDK. `@zama-fhe/relayer-sdk` is deprecated and not used in app code.                                                                                 |
| `@zama-fhe/react-sdk`                  | 3.9.2       | frontend  | `ZamaProvider`, `useEncrypt`, `useDecryptValues`, `useDecryptPublicValues`, wagmi adapter.                                                                       |
| `wagmi` / `viem`                       | 2.19 / 2.58 | frontend  | wagmi 2 because RainbowKit 2 needs it; the react-sdk wagmi adapter feature-detects wagmi 2 vs 3.                                                                 |
| `@rainbow-me/rainbowkit`               | 2.2.x       | frontend  | Wallet connect UI.                                                                                                                                               |

## Solidity (`@fhevm/solidity/lib/FHE.sol`)

```solidity
import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

contract HiddenRanks is ZamaEthereumConfig { ... }   // sets ACL/executor/KMS for the chain; never hard-code
```

- Inputs: `euint8 r = FHE.fromExternal(externalEuint8 h, bytes proof);` works only in the contract the client encrypted
  for.
- Constants: `FHE.asEuint8(uint8)`, `FHE.asEbool(bool)`. A plaintext constant is public, which is fine for rank
  constants.
- Comparisons (encrypted vs encrypted or vs plaintext scalar): `FHE.eq/ne/gt/ge/lt/le(euint8, euint8|uint8) -> ebool`.
- Boolean logic: `FHE.and/or/not(ebool)`.
- Selection: `FHE.select(ebool c, euint8 a, euint8 b) -> euint8` (also for `ebool`). Never branch on an encrypted value.
- Arithmetic: `FHE.add(euint8, uint8)`, wraps on overflow.
- ACL: `FHE.allowThis(h)` for every stored handle; `FHE.allow(h, player)` so a player can user-decrypt their own pieces;
  `FHE.isSenderAllowed(h)`.
- Public decryption:
  1. `FHE.makePubliclyDecryptable(h)`, then store `h` and move the game to a pending stage.
  2. Off-chain, the relayer/KMS returns `{clearValues, abiEncodedClearValues, decryptionProof}`.
  3. `FHE.checkSignatures(bytes32[] handles, bytes abiEncodedCleartexts, bytes decryptionProof)`. Reverts
     `InvalidKMSSignatures` if invalid. Always pass the stored handle (`FHE.toBytes32(h)`), never one the caller
     supplies, and advance the stage so it runs once.

## Hardhat tests (mock mode)

```ts
import { fhevm } from "hardhat";
import { FhevmType } from "@fhevm/hardhat-plugin";

const enc = await fhevm.createEncryptedInput(contractAddr, signer.address).add8(10).add8(0).encrypt();
// enc.handles[i], enc.inputProof
await fhevm.userDecryptEuint(FhevmType.euint8, handle, contractAddr, signer);
await fhevm.publicDecryptEuint(FhevmType.euint8, handle);
const { clearValues, abiEncodedClearValues, decryptionProof } = await fhevm.publicDecrypt([handle]);
```

Mocks compute in cleartext: they prove logic and ACL, not latency or real cost.

## Frontend (`@zama-fhe/sdk` / `@zama-fhe/react-sdk` 3.9.2)

```ts
import { ZamaProvider, useEncrypt, useDecryptValues, useDecryptPublicValues, useZamaSDK } from "@zama-fhe/react-sdk";
import { createConfig } from "@zama-fhe/react-sdk/wagmi";
import { indexedDBStorage } from "@zama-fhe/sdk";
import { sepolia } from "@zama-fhe/sdk/chains";
import { web } from "@zama-fhe/sdk/web";

const zamaConfig = createConfig({
  wagmiConfig,
  chains: [sepolia],
  relayers: { [sepolia.id]: web() },
  storage: indexedDBStorage,
  permitStorage: indexedDBStorage,
});
```

- Encrypt: `sdk.encrypt({ values: [{ value: 10n, type: "euint8" }, ...], contractAddress, userAddress })` returns
  `{ encryptedValues: Hex[], inputProof: Hex }`. React: `useEncrypt().mutateAsync(...)`.
- User decrypt: `sdk.decryption.decryptValues([{ encryptedValue, contractAddress }])` returns
  `Record<handle, ClearValue>`. React: `useDecryptValues(inputs, { enabled })`, which builds the EIP-712 permit (one
  wallet signature, then cached). Only call it after a click.
- Public decrypt: `sdk.decryption.decryptPublicValues(handles)`; React: `useDecryptPublicValues().mutateAsync(handles)`
  returns `{ clearValues, abiEncodedClearValues, decryptionProof }`. Pass `abiEncodedClearValues` and `decryptionProof`
  straight to `resolve(...)`.
- The testnet relayer needs no API key. `web()` offloads encryption to a Web Worker. COOP/COEP headers enable
  multithreading.
- A mined receipt does not mean a handle is decryptable yet, so retry with backoff.

## Sepolia addresses (from `zama-ai/protocol-registry/testnet.json`)

Contracts do not use these directly (`ZamaEthereumConfig` handles it). They are listed for reference only:

| Registry key                                   | Address                                      |
| ---------------------------------------------- | -------------------------------------------- |
| `ACL_HOST` (fhevm_acl)                         | `0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D` |
| `FHEVM_EXECUTOR`                               | `0x92C920834Ec8941d2C77D188936E1f7A6f49c127` |
| `INPUT_VERIFIER`                               | `0xBBC1fFCdc7C316aAAd72E807D9b0272BE8F84DA0` |
| `KMS_VERIFIER`                                 | `0xbE0E383937d564D7FF0BC3b46c51f0bF8d5C311A` |
| `CONFIDENTIAL_USDT_MOCK` (cUSDTMock, ERC-7984) | `0x4E7B06D78965594eB5EF5414c357ca21E1554491` |
