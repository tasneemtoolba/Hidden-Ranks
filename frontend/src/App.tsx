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

export default function App() {
  const gameId = useHashRoute();
  const { error } = useFhe();
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          Hidden Ranks
        </a>
        <div className="topbar__right">
          <span className={`badge ${IS_LOCAL ? "badge--local" : ""}`}>{IS_LOCAL ? "Local mock" : "Sepolia"}</span>
          <ConnectButton chainStatus="icon" showBalance={false} accountStatus="address" />
        </div>
      </header>
      {!GAME_ADDRESS && (
        <p className="notice notice--error">No contract address configured (VITE_HIDDEN_RANKS_ADDRESS).</p>
      )}
      {error && <p className="notice notice--error">{error}</p>}
      <main>{gameId === null ? <Lobby /> : <GameScreen id={gameId} />}</main>
      <footer className="footer">
        Ranks are encrypted with Zama FHEVM. Fights are computed on ciphertexts; only the outcome is ever revealed.
      </footer>
    </div>
  );
}
