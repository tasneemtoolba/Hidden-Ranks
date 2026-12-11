import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount } from "wagmi";

export default function App() {
  const { isConnected, address } = useAccount();
  return (
    <div className="app">
      <header className="topbar">
        <h1 className="brand">Hidden Ranks</h1>
        <ConnectButton chainStatus="icon" showBalance={false} />
      </header>
      <main className="hero">
        <p className="tagline">A hidden-rank war game where even the blockchain can't see your army.</p>
        {isConnected ? (
          <p className="muted">Connected as {address}. Lobby coming soon.</p>
        ) : (
          <p className="muted">Connect a wallet on Sepolia to enter the war room.</p>
        )}
      </main>
    </div>
  );
}
