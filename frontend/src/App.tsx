import { useEffect, useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Lobby } from "./screens/Lobby";
import { GameScreen } from "./screens/GameScreen";
import { useFhe } from "./fhe/FheProvider";
import { GAME_ADDRESS, IS_LOCAL } from "./network";

function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const m = hash.match(/^#\/game\/(\d+)/);
  return m ? BigInt(m[1]) : null;
}

export const goToGame = (id: bigint | null) => {
  window.location.hash = id === null ? "#/" : `#/game/${id}`;
};

function WalletPill({ gameId }: { gameId: bigint | null }) {
  return (
    <ConnectButton.Custom>
      {({ account, chain, openAccountModal, openChainModal, openConnectModal, mounted }) => {
        if (!mounted) return null;
        if (!account)
          return (
            <button className="pill pill--brass" onClick={openConnectModal}>
              Connect Wallet
            </button>
          );
        if (chain?.unsupported)
          return (
            <button className="pill pill--red" onClick={openChainModal}>
              Wrong network
            </button>
          );
        return (
          <button className="pill pill--wide" onClick={openAccountModal}>
            {gameId !== null && <span>Game #{gameId.toString()} · </span>}
            {account.displayName}
          </button>
        );
      }}
    </ConnectButton.Custom>
  );
}

export default function App() {
  const gameId = useHashRoute();
  const { error } = useFhe();
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="brand__title">Hidden Ranks</span>
          <span className="brand__sub">Encrypted warfare · Zama FHEVM</span>
        </a>
        <div className="topbar__right">
          <span className="pill">
            <span className={`dot ${IS_LOCAL ? "dot--local" : ""}`} />
            {IS_LOCAL ? "Local mock" : "Sepolia"}
          </span>
          <WalletPill gameId={gameId} />
        </div>
      </header>
      {!GAME_ADDRESS && (
        <p className="notice notice--error">No contract address configured (VITE_HIDDEN_RANKS_ADDRESS).</p>
      )}
      {error && <p className="notice notice--error">{error}</p>}
      <main>{gameId === null ? <Lobby /> : <GameScreen id={gameId} />}</main>
      <footer className="footer">
        Ranks are encrypted with Zama FHEVM · fights are computed on ciphertexts · only the outcome is ever revealed
      </footer>
    </div>
  );
}
