import { connectorsForWallets, type Wallet } from "@rainbow-me/rainbowkit";
import {
  coinbaseWallet,
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { createConfig, createConnector, createStorage, http, type Transport } from "wagmi";
import { mock } from "wagmi/connectors";
import { CHAIN, IS_LOCAL, LOCAL_ACCOUNTS, RPC_URL } from "./network";

const wcProjectId: string = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID || "";

const crest = (n: number) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#2b2116"/><text x="20" y="27" font-size="20" text-anchor="middle" fill="#c9a24a" font-family="Georgia">${n}</text></svg>`,
  )}`;

/** Local-only "wallets": Hardhat's unlocked dev accounts. The node signs their transactions. */
const localWallet = (index: number): Wallet => ({
  id: `local-player-${index + 1}`,
  name: `Local player ${index + 1}`,
  iconUrl: crest(index + 1),
  iconBackground: "#2b2116",
  installed: true,
  createConnector: (details) =>
    createConnector((config) => ({
      ...mock({ accounts: [LOCAL_ACCOUNTS[index]], features: { reconnect: true } })(config),
      ...details,
    })),
});

const connectors = connectorsForWallets(
  [
    IS_LOCAL
      ? { groupName: "Local Hardhat accounts", wallets: LOCAL_ACCOUNTS.map((_, i) => () => localWallet(i)) }
      : {
          groupName: "Wallets",
          wallets: wcProjectId
            ? [injectedWallet, metaMaskWallet, rabbyWallet, coinbaseWallet, walletConnectWallet]
            : [injectedWallet, rabbyWallet, coinbaseWallet],
        },
  ],
  { appName: "Hidden Ranks", projectId: wcProjectId || "unused" },
);

// All reads go through our RPC (public Sepolia RPC or the local node), never the wallet's
// injected provider: some wallets (e.g. Rabby) return empty results for eth_call / getLogs.
export const wagmiConfig = createConfig({
  chains: [CHAIN],
  connectors,
  transports: { [CHAIN.id]: http(RPC_URL) } as Record<typeof CHAIN.id, Transport>,
  // Local: per-tab session, so two tabs can be two different players.
  storage: createStorage({ storage: IS_LOCAL ? window.sessionStorage : window.localStorage }),
});
