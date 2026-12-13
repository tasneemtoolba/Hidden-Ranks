import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, usePublicClient } from "wagmi";
import { parseEventLogs, type Address } from "viem";
import { hiddenRanksAbi as abi } from "../contract/abi";
import { GAME_ADDRESS, POLL_MS } from "../network";
import { useTx } from "../game/hooks";
import { Status } from "../game/rules";
import { goToGame } from "../App";

const DURATIONS = [
  { label: "2 min", s: 120 },
  { label: "5 min", s: 300 },
  { label: "10 min", s: 600 },
  { label: "30 min", s: 1800 },
];

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const ZERO = "0x0000000000000000000000000000000000000000";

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
  const { send, pending, error } = useTx();
  const [duration, setDuration] = useState(600);
  const [joinId, setJoinId] = useState("");
  const games = useRecentGames();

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

  return (
    <div className="lobby">
      <section className="hero">
        <h1>A hidden-rank war game where even the blockchain can't see your army.</h1>
        <p className="muted">
          Inspired by classic hidden-rank war games. Every rank is encrypted in your browser with Zama FHE. Fights are
          resolved on ciphertexts: the chain learns who won, never what fought.
        </p>
      </section>

      {!isConnected ? (
        <p className="notice">Connect a wallet to create or join a game.</p>
      ) : (
        <div className="lobby__grid">
          <section className="panel">
            <h2>Raise an army</h2>
            <label className="field">
              Turn clock
              <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                {DURATIONS.map((d) => (
                  <option key={d.s} value={d.s}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn btn--primary" onClick={create} disabled={!!pending}>
              {pending === "createGame" ? "Creating…" : "Create game"}
            </button>
          </section>

          <section className="panel">
            <h2>Answer a challenge</h2>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                if (/^\d+$/.test(joinId)) join(BigInt(joinId));
              }}
            >
              <input
                className="input"
                inputMode="numeric"
                placeholder="Game #"
                value={joinId}
                onChange={(e) => setJoinId(e.target.value.trim())}
              />
              <button className="btn" disabled={!!pending || !joinId}>
                {pending === "joinGame" ? "Joining…" : "Join"}
              </button>
            </form>
            {open.length > 0 && (
              <ul className="list">
                {open.map((g) => (
                  <li key={g.id.toString()}>
                    <span>
                      Game #{g.id.toString()} by {short(g.players[0])}
                    </span>
                    <button className="btn btn--small" onClick={() => join(g.id)} disabled={!!pending}>
                      Join
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {mine.length > 0 && (
            <section className="panel">
              <h2>Your campaigns</h2>
              <ul className="list">
                {mine.map((g) => (
                  <li key={g.id.toString()}>
                    <span>
                      Game #{g.id.toString()} ·{" "}
                      {g.players[1] === ZERO
                        ? "waiting for opponent"
                        : Status[g.status].replace(/([A-Z])/g, " $1").trim()}
                    </span>
                    <button className="btn btn--small" onClick={() => goToGame(g.id)}>
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      {error && <p className="notice notice--error">{error}</p>}
    </div>
  );
}
