import { useEffect, useState } from "react";
import { Board, short } from "../components/Board";
import { Progress } from "../components/Progress";
import { useTx, type AutoWork, type GameView, type LogEntry } from "../game/hooks";
import { ARMY, Outcome, PIECES, ROSTER, Status, isMovable, legalTargets, squareName } from "../game/rules";
import { IS_LOCAL } from "../network";
import { ErrorNote } from "../components/ErrorNote";

interface Ranks {
  rankAt: (sq: number) => number | undefined;
  unlocked: boolean;
  unlock: () => void;
  decrypting: boolean;
  error: string | null;
}

interface Props {
  game: GameView;
  me: 0 | 1 | null;
  ranks: Ranks;
  working: AutoWork | null;
  now: number;
  marks: number[];
}

const mmss = (s: number) => {
  const t = Math.max(0, s);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

/** Outcome line and colour for the battle log, from the reader's point of view. */
function logLine(e: LogEntry, me: 0 | 1 | null): { text: string; tone: string } {
  if (e.outcome === undefined) return { text: "Decrypting the outcome…", tone: "pending" };
  const iAttacked = me !== null && e.player === me;
  const good = (attackerGood: boolean) => (me === null ? "neutral" : attackerGood === iAttacked ? "good" : "bad");
  switch (e.outcome) {
    case Outcome.AttackerWins:
      return { text: "Attacker won · ranks stay secret", tone: good(true) };
    case Outcome.DefenderWins:
      return { text: "Defender won · ranks stay secret", tone: good(false) };
    case Outcome.BothDie:
      return { text: "Both fell · equal ranks", tone: "neutral" };
    case Outcome.FlagCaptured:
      return { text: "Flag captured!", tone: good(true) };
    default:
      return { text: "Illegal move · attacker forfeits", tone: good(false) };
  }
}

export function Battle({ game, me, ranks, working, now, marks }: Props) {
  const { send, pending, stage, error } = useTx();
  const [selected, setSelected] = useState<number | null>(null);
  const [armed, setArmed] = useState<number | null>(null);

  const myTurn = me !== null && game.status === Status.Active && game.turn === me;
  const targets = myTurn && selected !== null ? legalTargets(game.owners, selected, me, ranks.rankAt(selected)) : [];

  useEffect(() => {
    if (!myTurn) {
      setSelected(null);
      setArmed(null);
    }
  }, [myTurn]);

  const move = async (from: number, to: number) => {
    setSelected(null);
    setArmed(null);
    await send("move", [game.id, from, to]).catch(() => undefined);
  };

  const onSquare = (sq: number) => {
    if (!myTurn || pending) return;
    if (selected !== null && targets.includes(sq)) {
      if (game.owners[sq] !== 0)
        setArmed(sq === armed ? null : sq); // attacks need a confirmation
      else void move(selected, sq);
      return;
    }
    setArmed(null);
    if (game.owners[sq] === me! + 1 && isMovable(ranks.rankAt(sq))) setSelected(sq === selected ? null : sq);
    else setSelected(null);
  };

  // Army roster: what is left of each rank (needs your own decrypted ranks).
  const mySquares = me === null ? [] : game.owners.flatMap((o, sq) => (o === me + 1 ? [sq] : []));
  const remaining = (r: number) => mySquares.filter((sq) => ranks.rankAt(sq) === r).length;
  const oppPieces = me === null ? 0 : game.owners.filter((o) => o === 2 - me).length;
  const opp = me === null ? null : game.players[1 - me];

  const left = game.deadline - now;
  const share = Math.max(0, Math.min(1, left / Math.max(1, game.turnDuration)));
  const canClaim = me !== null && game.status === Status.Active && game.turn !== me && left < 0;
  const canResign = me !== null && [Status.Active, Status.PendingFight].includes(game.status);

  const heading =
    game.status === Status.SetupCheck
      ? "Verifying armies"
      : game.status === Status.PendingFight
        ? "Battle in progress"
        : game.status === Status.PendingSettlement
          ? "Settling the game"
          : me === null
            ? `Player ${game.turn + 1} to move`
            : myTurn
              ? "Your turn"
              : "Opponent's turn";

  const sel = selected !== null ? ranks.rankAt(selected) : undefined;
  const hint = !ranks.unlocked
    ? "Reveal your army (left) to see your ranks and move."
    : myTurn
      ? armed !== null
        ? `Attack ${squareName(armed)}? Only the outcome will be revealed.`
        : sel !== undefined
          ? `${PIECES[sel].name}: ${PIECES[sel].blurb}`
          : "Your move: pick one of your pieces."
      : game.status === Status.Active
        ? "Waiting for your opponent…"
        : "";

  const busy = stage ?? (working ? working.label : null);

  return (
    <div className="warroom">
      {/* ── Left: opponent and your army ── */}
      <aside className="card card--left">
        <div className="eyebrow">Opponent</div>
        <div className="opponent">
          <span className="avatar" aria-hidden />
          <div>
            <div className="opponent__addr">{opp ? short(opp) : "Spectating"}</div>
            <div className="opponent__sub">{oppPieces} pieces · ranks encrypted</div>
          </div>
        </div>
        <hr />
        <div className="eyebrow">Your army (only you see this)</div>
        {!ranks.unlocked && me !== null ? (
          <div className="unlock">
            <p>Your ranks are encrypted on-chain too. Sign once to decrypt them, for your eyes only.</p>
            <button className="btn btn--brass" onClick={ranks.unlock}>
              Reveal my army
            </button>
          </div>
        ) : null}
        <ul className="roster">
          {ROSTER.map((r) => {
            const total = ARMY.filter((x) => x === r).length;
            const n = ranks.unlocked ? remaining(r) : null;
            return (
              <li key={r} className={n === 0 ? "roster--gone" : ""}>
                <span>
                  {r === 0 || r === 11 ? PIECES[r].short : r} {PIECES[r].name}
                </span>
                <span className="roster__n">×{n ?? total}</span>
              </li>
            );
          })}
        </ul>
        {ranks.decrypting && <p className="tiny muted">Decrypting your pieces…</p>}
        <ErrorNote message={ranks.error} small />
        <div className="lockcard">
          <b>🔒 Encrypted on-chain</b>
          <p>Your ranks are FHE ciphertexts. Nobody, not your opponent and not the chain, can read them.</p>
        </div>
        {canResign && (
          <button
            className="btn btn--ghost-red"
            onClick={() => window.confirm("Resign this game?") && send("resign", [game.id])}
            disabled={!!pending}
          >
            Resign
          </button>
        )}
      </aside>

      {/* ── Centre: the board ── */}
      <section className="center-col">
        <Board
          owners={game.owners}
          me={me}
          rankAt={ranks.rankAt}
          selected={selected}
          targets={targets}
          armed={armed}
          marks={marks}
          onSquare={onSquare}
          disabled={!myTurn || !!pending}
        />
        {hint && <p className="hint">{hint}</p>}
      </section>

      {/* ── Right: clock, log, actions ── */}
      <aside className="card card--right">
        <div className="eyebrow">{heading}</div>
        {game.status === Status.Active && (
          <>
            <div className={`timer ${left < 60 ? "timer--low" : ""}`}>{mmss(left)}</div>
            <div className="bar">
              <span style={{ width: `${share * 100}%` }} />
            </div>
            <p className="tiny muted">
              {myTurn
                ? "Miss the clock and your opponent can claim the win."
                : "If they miss the clock, you can claim the win."}
            </p>
            {canClaim && (
              <button
                className="btn btn--brass"
                onClick={() => send("claimTimeoutWin", [game.id])}
                disabled={!!pending}
              >
                Opponent ran out of time: claim the win
              </button>
            )}
          </>
        )}
        {busy && <Progress label={busy} work={stage ? null : working} />}
        {game.firstPlayer !== null && (
          <div
            className="coin"
            title="FHE.randEbool() drawn at join, revealed with a KMS proof after both armies were committed"
          >
            <span aria-hidden>🎲</span>
            <span>
              First move decided by on-chain encrypted randomness:{" "}
              <b>
                {me === null ? `player ${game.firstPlayer + 1}` : game.firstPlayer === me ? "you" : "your opponent"}
              </b>
            </span>
          </div>
        )}
        <hr />
        <div className="eyebrow">Battle log</div>
        <ul className="battlelog">
          {[...game.log]
            .reverse()
            .slice(0, 5)
            .map((e) =>
              e.attack ? (
                <li key={e.key} className={`log--${logLine(e, me).tone}`}>
                  <span className="log__move">
                    ⚔ {squareName(e.from)} → {squareName(e.to)}
                  </span>
                  <span className="log__res">{logLine(e, me).text}</span>
                </li>
              ) : (
                <li key={e.key} className="log--quiet">
                  {squareName(e.from)} → {squareName(e.to)} · quiet move
                </li>
              ),
            )}
          {game.log.length === 0 && <li className="log--quiet">No moves yet.</li>}
        </ul>
        <div className="howto">
          <b>How a fight works</b>
          <ol>
            <li>Both ranks stay encrypted</li>
            <li>The contract compares ciphertexts</li>
            <li>Only the result is decrypted, with a KMS proof</li>
          </ol>
        </div>
        <button
          className="btn btn--brass btn--block"
          disabled={armed === null || selected === null || !!pending}
          onClick={() => selected !== null && armed !== null && move(selected, armed)}
        >
          {pending === "move" ? (stage ?? "Sending…") : "Confirm attack ⚔"}
        </button>
        <ErrorNote message={error} small />
        {IS_LOCAL && <p className="tiny muted">Local mock: decryption is instant. On Sepolia it takes seconds.</p>}
      </aside>
    </div>
  );
}
