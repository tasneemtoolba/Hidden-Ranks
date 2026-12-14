import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import { indexedDBStorage, type ZamaConfig } from "@zama-fhe/sdk";
import { sepolia } from "@zama-fhe/sdk/chains";
import { web } from "@zama-fhe/sdk/web";
import { wagmiConfig } from "./config";
import { FheProvider } from "./fhe/FheProvider";
import { IS_LOCAL } from "./network";
import "@rainbow-me/rainbowkit/styles.css";

const queryClient = new QueryClient();

// Module-level so re-renders never reset the SDK. Not created in local mode.
const zamaConfig: ZamaConfig | null = IS_LOCAL
  ? null
  : createZamaConfig({
      wagmiConfig,
      chains: [sepolia],
      relayers: { [sepolia.id]: web() },
      storage: indexedDBStorage,
      permitStorage: indexedDBStorage,
    });

export function Providers({ children }: { children: ReactNode }) {
  const inner = <FheProvider>{children}</FheProvider>;
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          theme={darkTheme({ accentColor: "#ffd60a", accentColorForeground: "#0b0f1a", borderRadius: "small" })}
        >
          {zamaConfig ? <ZamaProvider config={zamaConfig}>{inner}</ZamaProvider> : inner}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
