import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { ZamaProvider } from "@zama-fhe/react-sdk";
import { createConfig as createZamaConfig } from "@zama-fhe/react-sdk/wagmi";
import { indexedDBStorage } from "@zama-fhe/sdk";
import { sepolia } from "@zama-fhe/sdk/chains";
import { web } from "@zama-fhe/sdk/web";
import { wagmiConfig } from "./config";
import "@rainbow-me/rainbowkit/styles.css";

const queryClient = new QueryClient();

// Module-level so re-renders never reset the SDK.
const zamaConfig = createZamaConfig({
  wagmiConfig,
  chains: [sepolia],
  relayers: { [sepolia.id]: web() },
  storage: indexedDBStorage,
  permitStorage: indexedDBStorage,
});

export function Providers({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          theme={darkTheme({ accentColor: "#c9a24a", accentColorForeground: "#1a140b", borderRadius: "small" })}
        >
          <ZamaProvider config={zamaConfig}>{children}</ZamaProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
