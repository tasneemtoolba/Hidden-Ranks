// Local-mode stub for `@zama-fhe/relayer-sdk/node`.
// @fhevm/mock-utils imports two symbols from the (deprecated) relayer SDK that it only uses for
// mock *user* decryption and keypair generation. The app never calls those paths (local user
// decryption checks the ACL and reads the mock coprocessor directly), so this stub keeps the
// deprecated package and its WASM out of the browser bundle.
const unsupported = () => {
  throw new Error("relayer-sdk is not available in the browser bundle");
};
export const KmsEIP712 = new Proxy({}, { get: unsupported });
export const TKMSPkeKeypair = new Proxy({}, { get: unsupported });
export default {};
