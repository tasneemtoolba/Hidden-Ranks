import { useMemo, useState, type DragEvent } from "react";
import { useAccount } from "wagmi";
import { ARMY, PIECES, ROSTER, homeSquares, defaultLayout, randomLayout, squareName } from "../game/rules";
import { useTx, type GameView } from "../game/hooks";
import { prettyError } from "../game/errors";
import { useFhe } from "../fhe/FheProvider";
import { GAME_ADDRESS } from "../network";
import { Board, Tile, short } from "../components/Board";
import { Progress } from "../components/Progress";
import { ErrorNote } from "../components/ErrorNote";

type Pick = { kind: "tray"; rank: number } | { kind: "square"; sq: number } | null;

/** Ranks not yet on the board, as a multiset. */
function trayOf(layout: Map<number, number>): number[] {
  const left = [...ARMY];
  for (const r of layout.values()) left.splice(left.indexOf(r), 1);
  return left;
}

const mmss = (s: number) => {
  const t = Math.max(0, s);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

export function Setup({ game, me, now }: { game: GameView; me: 0 | 1; now: number }) {
  const { address } = useAccount();
  const { client } = useFhe();
  const { send, pending, stage, error } = useTx();
  const [layout, setLayout] = useState<Map<number, number>>(() => defaultLayout(me));
  const [pick, setPick] = useState<Pick>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [encError, setEncError] = useState<string | null>(null);

  const home = useMemo(() => new Set(homeSquares(me)), [me]);
  const tray = trayOf(layout);
  const committed = game.committed[me];
  const opp = game.players[1 - me];

  // My layout on top of the public board (the opponent's committed squares show as "?").
  const owners = game.owners.map((o, sq) => (home.has(sq) && !committed ? (layout.has(sq) ? me + 1 : 0) : o));

  const place = (target: number, source: Pick) => {
    if (!source) return;
    const next = new Map(layout);
    if (source.kind === "tray") {
      next.set(target, source.rank); // a displaced piece goes back to the tray (the tray is derived)
    } else if (source.sq !== target) {
      const a = next.get(source.sq);
      const b = next.get(target);
      next.delete(source.sq);
      next.delete(target);
      if (a !== undefined) next.set(target, a);
      if (b !== undefined) next.set(source.sq, b);
    }
    setLayout(next);
    setPick(null);
  };

  const onSquare = (sq: number) => {
    if (pick) return place(sq, pick);
    if (layout.has(sq)) setPick({ kind: "square", sq });
  };

  const drag = (p: Pick) => (e: DragEvent) => e.dataTransfer.setData("text/plain", JSON.stringify(p));
  const drop = (sq: number) => (e: DragEvent) => {
    e.preventDefault();
    place(sq, JSON.parse(e.dataTransfer.getData("text/plain")) as Pick);
  };

  const commit = async () => {
    if (!client || !address) return;
    setEncError(null);
    const entries = [...layout.entries()];
    try {
      setPhase("Encrypting your army in the browser…");
      const enc = await client.encryptU8(
        GAME_ADDRESS,
        address,
        entries.map(([, r]) => r),
      );
      setPhase(null);
      await send("commitSetup", [game.id, enc.handles, enc.inputProof, entries.map(([sq]) => sq)]);
    } catch (e) {
      setEncError(prettyError(e));
    } finally {
      setPhase(null);
    }
  };

  const busy = phase ?? (pending === "commitSetup" ? stage : null);
  const left = game.deadline - now;

  return (
    <div className="warroom">
      <aside className="card card--left">
        <div className="eyebrow">Opponent</div>
        <div className="opponent">
          <span className="avatar" aria-hidden />
          <div>
            <div className="opponent__addr">{short(opp)}</div>
            <div className="opponent__sub">{game.committed[1 - me] ? "army committed · encrypted" : "deploying…"}</div>
          </div>
        </div>
        <hr />
        <div className="eyebrow">Your pieces</div>
        {committed ? (
          <p className="muted small">Committed. Your ranks are on-chain as ciphertexts.</p>
        ) : (
          <>
            <div className="tray">
              {tray.length === 0 ? (
                <span className="muted small">All 10 pieces placed.</span>
              ) : (
                tray.map((r, i) => (
                  <button
                    key={`${r}-${i}`}
                    className={`tray__piece ${pick?.kind === "tray" && pick.rank === r ? "tray__piece--picked" : ""}`}
                    draggable
                    onDragStart={drag({ kind: "tray", rank: r })}
                    onClick={() => setPick({ kind: "tray", rank: r })}
                    title={`${PIECES[r].name}: ${PIECES[r].blurb}`}
                    aria-label={`Tray ${PIECES[r].name}`}
                  >
                    <Tile rank={r} mine />
                  </button>
                ))
              )}
            </div>
            <ul className="legend">
              {ROSTER.map((r) => (
                <li key={r}>
                  <b>
                    {PIECES[r].name} ×{ARMY.filter((x) => x === r).length}
                  </b>
                  <span>{PIECES[r].blurb}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>

      <section className="center-col">
        <Board
          owners={owners}
          me={me}
          rankAt={(sq) => (home.has(sq) ? layout.get(sq) : undefined)}
          selected={pick?.kind === "square" ? pick.sq : null}
          onSquare={committed ? undefined : onSquare}
          disabled={committed || !!busy}
          active={committed ? new Set() : home}
          label={(sq) => {
            const r = home.has(sq) ? layout.get(sq) : undefined;
            return `${squareName(sq)} ${r !== undefined ? PIECES[r].name : "empty"}`;
          }}
          onDrop={committed ? undefined : drop}
          onDragStart={committed ? undefined : (sq) => drag({ kind: "square", sq })}
        />
        <p className="hint">
          {committed
            ? "Your army is committed."
            : "Drag pieces onto your two home rows, or click a piece then a square. Positions are public; ranks are encrypted before they leave your browser."}
        </p>
      </section>

      <aside className="card card--right">
        <div className="eyebrow">{committed ? "Army committed" : "Deploy your army"}</div>
        <div className={`timer ${left < 60 ? "timer--low" : ""}`}>{mmss(left)}</div>
        <div className="bar">
          <span style={{ width: `${Math.max(0, Math.min(1, left / Math.max(1, game.turnDuration))) * 100}%` }} />
        </div>
        <p className="tiny muted">Both players commit before the clock runs out.</p>
        <hr />
        {committed ? (
          <Progress
            label={
              game.committed[1 - me]
                ? "Checking both armies on encrypted data…"
                : "Waiting for your opponent to deploy…"
            }
          />
        ) : (
          <>
            <div className="btnrow">
              <button className="btn" onClick={() => setLayout(randomLayout(me))} disabled={!!busy}>
                🎲 Randomize
              </button>
              <button className="btn" onClick={() => setLayout(defaultLayout(me))} disabled={!!busy}>
                Default
              </button>
              <button className="btn" onClick={() => setLayout(new Map())} disabled={!!busy}>
                Clear
              </button>
            </div>
            <div className="howto">
              <b>What happens on commit</b>
              <ol>
                <li>Your 10 ranks are encrypted in this browser</li>
                <li>The contract checks the army is valid without decrypting it</li>
                <li>Only “valid / invalid” is ever revealed</li>
              </ol>
            </div>
            {busy && <Progress label={busy} />}
            <button
              className="btn btn--brass btn--block"
              onClick={commit}
              disabled={layout.size !== 10 || !!busy || !client}
            >
              Encrypt & commit 🔒
            </button>
          </>
        )}
        <ErrorNote message={encError ?? error} small />
      </aside>
    </div>
  );
}
