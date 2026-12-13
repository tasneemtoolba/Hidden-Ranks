import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";
import { useZamaSDK } from "@zama-fhe/react-sdk";
import type { Address } from "viem";
import { IS_LOCAL, LOCAL_RPC_URL } from "../network";
import { createSdkClient } from "./sdkClient";
import type { FheClient } from "./types";

interface FheState {
  client: FheClient | null;
  error: string | null;
}
const FheContext = createContext<FheState>({ client: null, error: null });

export const useFhe = () => useContext(FheContext);

function MockFheProvider({ children }: { children: ReactNode }) {
  const { address } = useAccount();
  const userRef = useRef<Address | undefined>(address);
  userRef.current = address;
  const [state, setState] = useState<FheState>({ client: null, error: null });

  useEffect(() => {
    let cancelled = false;
    // Dynamic import keeps @fhevm/mock-utils out of the Sepolia bundle.
    import("./mockClient")
      .then(({ createMockClient }) => createMockClient(LOCAL_RPC_URL, () => userRef.current))
      .then((client) => !cancelled && setState({ client, error: null }))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setState({ client: null, error: `Local FHEVM mock node not reachable at ${LOCAL_RPC_URL}: ${String(e)}` }),
      );
    return () => {
      cancelled = true;
    };
  }, []);

  return <FheContext.Provider value={state}>{children}</FheContext.Provider>;
}

function SdkFheProvider({ children }: { children: ReactNode }) {
  const sdk = useZamaSDK();
  const value = useMemo<FheState>(() => ({ client: createSdkClient(sdk), error: null }), [sdk]);
  return <FheContext.Provider value={value}>{children}</FheContext.Provider>;
}

export function FheProvider({ children }: { children: ReactNode }) {
  return IS_LOCAL ? <MockFheProvider>{children}</MockFheProvider> : <SdkFheProvider>{children}</SdkFheProvider>;
}
