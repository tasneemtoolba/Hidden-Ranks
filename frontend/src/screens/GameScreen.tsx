import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { useAutomation, useGame, useMyRanks, useTx } from "../game/hooks";
import { OUTCOME_TEXT, Outcome, Status, squareName } from "../game/rules";
import { IS_LOCAL } from "../network";
import { Setup } from "./Setup";
import { Battle } from "./Battle";
import { GameOver } from "./GameOver";

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const fmt = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;

/** Fight outcome from one player's point of view (no ranks involved). */
function perspective(outcome: number, iAttacked: boolean | null) {
  if (iAttacked === null) return OUTCOME_TEXT[outcome];
  const mine: Record<number, [string, string]> = {
    [Outcome.AttackerWins]: ["Your attack broke through", "Your piece fell"],
    [Outcome.DefenderWins]: ["Your attacker fell", "Your defender held"],
    [Outcome.BothDie]: ["Both pieces fell", "Both pieces fell"],
    [Outcome.FlagCaptured]: ["You captured the flag!", "Your flag was captured"],
    [Outcome.IllegalMove]: ["Illegal move: you forfeit", "Their move was illegal"],
  };
  return mine[outcome][iAttacked ? 0 : 1];
}

export function GameScreen({ id }: { id: bigint }) {
  const { address } = useAccount();
  const { data: game, isLoading, error: loadError } = useGame(id);
  const now = useNow();
  const { send, pending, error } = useTx();

  const me: 0 | 1 | null =
    game && address
      ? game.players[0].toLowerCase() === address.toLowerCase()
        ? 0
        : game.players[1].toLowerCase() === address.toLowerCase()
          ? 1
          : null
      : null;

  const ranks = useMyRanks(game, me);
  const auto = useAutomation(game, me);

  // Fight banner: remember who attacked while the fight is pending, show the outcome when it resolves.
  const attacker = useRef<Map<number, number>>(new Map());
  const seen = useRef<Set<string> | null>(null);
  const [banner, setBanner] = useState<{ sq: number; text: string } | null>(null);
  useEffect(() => {
    if (!game) return;
    if (game.status === Status.PendingFight) attacker.current.set(game.pendingTo, game.turn);
    if (seen.current === null) {
      seen.current = new Set(game.fights.map((f) => f.key)); // don't replay old fights on load
      return;
    }
    const fresh = game.fights.filter((f) => !seen.current!.has(f.key));
    for (const f of fresh) seen.current.add(f.key);
    const last = fresh[fresh.length - 1];
    if (last) {
      const who = attacker.current.get(last.to);
      setBanner({ sq: last.to, text: perspective(last.outcome, me === null || who === undefined ? null : who === me) });
      const t = setTimeout(() => setBanner(null), 4000);
      return () => clearTimeout(t);
    }
  }, [game, me]);

  if (isLoading) return <p className="notice">Loading game #{id.toString()}…</p>;
  if (loadError) return <p className="notice notice--error">{String(loadError)}</p>;
  if (!game) return <p className="notice">Game #{id.toString()} does not exist.</p>;

  const left = game.deadline - now;
  const opp = me === null ? null : ((1 - me) as 0 | 1);
  const canClaimTimeout =
    me !== null &&
    left < 0 &&
    ((game.status === Status.Active && game.turn !== me) ||
      (game.status === Status.Setup && game.committed[me] && !game.committed[opp!]));
  const canResign = me !== null && [Status.Setup, Status.Active, Status.PendingFight].includes(game.status);
  const shareUrl = `${window.location.origin}${window.location.pathname}#/game/${id}`;

  const statusLine = (() => {
    switch (game.status) {
      case Status.WaitingForOpponent:
        return "Waiting for an opponent to join.";
      case Status.Setup:
        return "Both players deploy their armies.";
      case Status.SetupCheck:
        return "Checking both armies on encrypted data…";
      case Status.Active:
        return me === null ? `Player ${game.turn + 1} to move.` : game.turn === me ? "Your move." : "Opponent's move.";
      case Status.PendingFight:
        return `⚔️ Battle at ${squareName(game.pendingTo)}: decrypting the outcome…`;
      case Status.PendingSettlement:
        return "Game decided. Checking both public cheat flags before it becomes final…";
      default:
        return "Game over.";
    }
  })();

  return (
    <div className="game">
      <div className="statusbar">
        <div>
          <b>Game #{id.toString()}</b>
          {me !== null && <span className="muted"> · you are player {me + 1}</span>}
          <div>{statusLine}</div>
        </div>
        {[Status.Setup, Status.Active].includes(game.status) && (
          <div className={`clock ${left < 60 ? "clock--low" : ""}`} title="Time left for the current turn">
            ⏳ {fmt(left)}
          </div>
        )}
      </div>

      {banner && (
        <div className="banner" role="status">
          ⚔️ Battle at {squareName(banner.sq)}: <b>{banner.text}</b>
        </div>
      )}

      {game.status === Status.WaitingForOpponent && (
        <section className="panel center">
          <h2>Challenge issued</h2>
          <p className="muted">Share this link with your opponent:</p>
          <div className="row center">
            <code className="share">{shareUrl}</code>
            <button className="btn btn--small" onClick={() => navigator.clipboard.writeText(shareUrl)}>
              Copy
            </button>
          </div>
          {me === 0 && (
            <button className="btn" onClick={() => send("cancel", [id])} disabled={!!pending}>
              Cancel game
            </button>
          )}
        </section>
      )}

      {game.status === Status.Setup && me !== null && <Setup game={game} me={me} />}
      {game.status === Status.Setup && me === null && <p className="notice">Players are deploying their armies.</p>}

      {[Status.SetupCheck, Status.Active, Status.PendingFight, Status.PendingSettlement].includes(game.status) && (
        <div className="battle-layout">
          <Battle
            game={game}
            me={me}
            rankAt={ranks.rankAt}
            marks={game.status === Status.PendingFight ? [game.pendingFrom, game.pendingTo] : banner ? [banner.sq] : []}
          />
          <aside className="panel side">
            {me !== null && !ranks.unlocked && (
              <>
                <p className="muted">Your ranks are encrypted on-chain too. Sign once to decrypt your own pieces.</p>
                <button className="btn btn--primary" onClick={ranks.unlock}>
                  Reveal my army (to me only)
                </button>
              </>
            )}
            {ranks.decrypting && <p className="muted">Decrypting your pieces…</p>}
            {ranks.error && <p className="notice notice--error">{ranks.error}</p>}
            <h3>Moves</h3>
            <p>{game.moveCount}</p>
            <h3>FHE activity</h3>
            {auto.working && <p className="muted">{auto.working}…</p>}
            <ul className="log">
              {auto.log.map((l, i) => (
                <li key={i}>
                  {l.label}: {l.ms} ms
                </li>
              ))}
              {auto.log.length === 0 && !auto.working && <li className="muted">Nothing yet.</li>}
            </ul>
            {IS_LOCAL && (
              <p className="muted small">Local mock: decryptions are instant. On Sepolia they take seconds.</p>
            )}
          </aside>
        </div>
      )}

      {game.status === Status.Finished && <GameOver game={game} me={me} />}

      {(canClaimTimeout || canResign) && (
        <div className="row actions">
          {canClaimTimeout && (
            <button className="btn btn--primary" onClick={() => send("claimTimeoutWin", [id])} disabled={!!pending}>
              Opponent ran out of time: claim the win
            </button>
          )}
          {canResign && (
            <button
              className="btn btn--danger"
              onClick={() => window.confirm("Resign this game?") && send("resign", [id])}
              disabled={!!pending}
            >
              Resign
            </button>
          )}
        </div>
      )}
      {error && <p className="notice notice--error">{error}</p>}
    </div>
  );
}
