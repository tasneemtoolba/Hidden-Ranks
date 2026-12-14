import { useState, type MouseEvent } from "react";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import { useAccount, usePublicClient } from "wagmi";
import { parseEventLogs, type Address } from "viem";
import { hiddenRanksAbi as abi } from "../contract/abi";
import { GAME_ADDRESS, POLL_MS } from "../network";
import { useTx } from "../game/hooks";
import { Status } from "../game/rules";
import { goToGame } from "../App";
import { short } from "../components/Board";
import { BoardPreview } from "../components/BoardPreview";
import { ErrorNote } from "../components/ErrorNote";

const DURATIONS = [
  { label: "2 min", s: 120 },
  { label: "5 min", s: 300 },
  { label: "10 min", s: 600 },
  { label: "30 min", s: 1800 },
];

const ZERO = "0x0000000000000000000000000000000000000000";

/** Smooth-scrolls to a lobby card (and focuses it if it is an input) without touching the hash route. */
const jumpTo = (id: string) => (e: MouseEvent) => {
  e.preventDefault();
  const el = document.getElementById(id);
  el?.scrollIntoView({ behavior: "smooth", block: "center" });
  el?.focus({ preventScroll: true });
};

interface GameRow {
  id: bigint;
  players: readonly [Address, Address];
  status: Status;
}

/** The last 20 games: open ones to join, and yours to resume. */
function useRecentGames() {
  const client = usePublicClient();
  return useQuery({
    queryKey: ["recent", GAME_ADDRESS],
    enabled: !!client && !!GAME_ADDRESS,
    refetchInterval: POLL_MS * 2,
    queryFn: async (): Promise<GameRow[]> => {
      const count = await client!.readContract({ address: GAME_ADDRESS, abi, functionName: "gameCount" });
      const ids: bigint[] = [];
      for (let i = count; i > 0n && ids.length < 20; i--) ids.push(i);
      return Promise.all(
        ids.map(async (id) => {
          const g = await client!.readContract({ address: GAME_ADDRESS, abi, functionName: "getGame", args: [id] });
          return { id, players: g.players, status: Number(g.status) as Status };
        }),
      );
    },
  });
}

export function Lobby() {
  const { address, isConnected } = useAccount();
  const { send, pending, stage, error } = useTx();
  const [duration, setDuration] = useState(600);
  const [joinId, setJoinId] = useState("");
  const games = useRecentGames();
  const { openConnectModal } = useConnectModal();

  const create = async () => {
    const receipt = await send("createGame", [duration]);
    const [ev] = parseEventLogs({ abi, logs: receipt.logs, eventName: "GameCreated" });
    if (ev) goToGame(ev.args.gameId);
  };
  const join = async (id: bigint) => {
    await send("joinGame", [id]);
    goToGame(id);
  };

  const me = address?.toLowerCase();
  const rows = games.data ?? [];
  const open = rows.filter((g) => g.status === Status.WaitingForOpponent && g.players[0].toLowerCase() !== me);
  const mine = rows.filter((g) => g.players.some((p) => p.toLowerCase() === me));

  const statusText = (g: GameRow) =>
    g.players[1] === ZERO
      ? "waiting for opponent"
      : g.status === Status.Finished
        ? "finished"
        : Status[g.status]
            .replace(/([A-Z])/g, " $1")
            .trim()
            .toLowerCase();

  return (
    <div className="lobby">
      <section className="hero">
        <div className="hero__copy">
          <div className="eyebrow">Confidential gaming on Zama FHEVM</div>
          <h1>A hidden-rank war game where even the blockchain can't see your army.</h1>
          <p>
            Inspired by classic hidden-rank war games. Your ranks are encrypted in your browser and fights are resolved
            on ciphertexts: the chain learns who won, never what fought.
          </p>
          <ul className="features">
            <li>
              <b>🔒 Encrypted ranks</b> only you can decrypt your pieces
            </li>
            <li>
              <b>⚔ Blind fights</b> only the outcome is revealed, with a KMS proof
            </li>
            <li>
              <b>🎲 Fair play</b> on-chain coin flip, illegal moves caught at settlement
            </li>
          </ul>
          <div className="btnrow">
            {isConnected ? (
              <>
                <a className="btn btn--brass" href="#new-game" onClick={jumpTo("new-game")}>
                  Create game
                </a>
                <a className="btn" href="#join" onClick={jumpTo("join-id")}>
                  Join by ID
                </a>
              </>
            ) : (
              <button className="btn btn--brass" onClick={openConnectModal}>
                Connect wallet
              </button>
            )}
          </div>
        </div>
        <BoardPreview />
      </section>

      {isConnected && (
        <div className="lobby__grid">
          <section className="card" id="new-game">
            <div className="eyebrow">New game</div>
            <h2 className="title">Raise an army</h2>
            <p className="muted small">Pick a turn clock. Miss it and your opponent can claim the win.</p>
            <div className="chips" role="radiogroup" aria-label="Turn clock">
              {DURATIONS.map((d) => (
                <button
                  key={d.s}
                  role="radio"
                  aria-checked={duration === d.s}
                  className={`chip ${duration === d.s ? "chip--on" : ""}`}
                  onClick={() => setDuration(d.s)}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <button className="btn btn--brass btn--block" onClick={create} disabled={!!pending}>
              {pending === "createGame" ? (stage ?? "Creating…") : "Create game"}
            </button>
          </section>

          <section className="card">
            <div className="eyebrow">Join</div>
            <h2 className="title">Answer a challenge</h2>
            <form
              className="joinrow"
              onSubmit={(e) => {
                e.preventDefault();
                if (/^\d+$/.test(joinId)) join(BigInt(joinId));
              }}
            >
              <input
                id="join-id"
                className="input"
                inputMode="numeric"
                placeholder="Game #"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value.trim())}
              />
              <button className="btn btn--brass" disabled={!!pending || !joinId}>
                {pending === "joinGame" ? (stage ?? "Joining…") : "Join"}
              </button>
            </form>
            <div className="eyebrow eyebrow--sub">Open challenges</div>
            {open.length > 0 ? (
              <ul className="gamelist">
                {open.map((g) => (
                  <li key={g.id.toString()}>
                    <span>
                      <b>#{g.id.toString()}</b> by {short(g.players[0])}
                    </span>
                    <button className="btn btn--small" onClick={() => join(g.id)} disabled={!!pending}>
                      Join
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">No open games right now. Create one and share the link.</p>
            )}
          </section>

          <section className="card">
            <div className="eyebrow">Your games</div>
            <h2 className="title">Campaigns</h2>
            {mine.length > 0 ? (
              <ul className="gamelist">
                {mine.map((g) => (
                  <li key={g.id.toString()}>
                    <span>
                      <b>#{g.id.toString()}</b> · {statusText(g)}
                    </span>
                    <button className="btn btn--small" onClick={() => goToGame(g.id)}>
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Games you create or join show up here.</p>
            )}
          </section>
        </div>
      )}
      <ErrorNote message={error} />
    </div>
  );
}
