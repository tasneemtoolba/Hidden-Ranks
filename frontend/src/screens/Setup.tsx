import { useMemo, useState, type DragEvent } from "react";
import { useAccount } from "wagmi";
import { ARMY, PIECES, homeSquares, defaultLayout, randomLayout, squareName } from "../game/rules";
import { useTx, prettyError, type GameView } from "../game/hooks";
import { useFhe } from "../fhe/FheProvider";
import { GAME_ADDRESS } from "../network";
import { viewOrder } from "../components/Board";

type Pick = { kind: "tray"; rank: number } | { kind: "square"; sq: number } | null;

/** Ranks not yet on the board, as a multiset. */
function trayOf(layout: Map<number, number>): number[] {
  const left = [...ARMY];
  for (const r of layout.values()) left.splice(left.indexOf(r), 1);
  return left;
}

export function Setup({ game, me }: { game: GameView; me: 0 | 1 }) {
  const { address } = useAccount();
  const { client } = useFhe();
  const { send, pending, error } = useTx();
  const [layout, setLayout] = useState<Map<number, number>>(() => defaultLayout(me));
  const [pick, setPick] = useState<Pick>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [encError, setEncError] = useState<string | null>(null);

  const home = useMemo(() => new Set(homeSquares(me)), [me]);
  // Only the two home rows, oriented like the battle board (front row on top).
  const squares = viewOrder(me).filter((sq) => home.has(sq));
  const tray = trayOf(layout);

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
      setPhase("Committing encrypted ranks on-chain…");
      await send("commitSetup", [game.id, enc.handles, enc.inputProof, entries.map(([sq]) => sq)]);
    } catch (e) {
      setEncError(prettyError(e));
    } finally {
      setPhase(null);
    }
  };

  if (game.committed[me]) {
    return (
      <section className="panel center">
        <h2>Army committed</h2>
        <p className="muted">
          Your ranks are on-chain as ciphertexts.{" "}
          {game.committed[1 - me] ? "Verifying both armies…" : "Waiting for your opponent to deploy…"}
        </p>
      </section>
    );
  }

  return (
    <section className="setup">
      <div className="panel">
        <h2>Deploy your army</h2>
        <p className="muted">
          Place all 10 pieces on your two home rows. Click a piece then a square, or drag. Positions become public;
          ranks are encrypted before they leave your browser.
        </p>
        <div className="setup__rows">
          {squares.map((sq) => {
            const r = layout.get(sq);
            const selected = pick?.kind === "square" && pick.sq === sq;
            return (
              <button
                key={sq}
                className={`sq sq--light ${selected ? "sq--selected" : ""}`}
                onClick={() => onSquare(sq)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={drop(sq)}
                aria-label={`${squareName(sq)} ${r !== undefined ? PIECES[r].name : "empty"}`}
              >
                {r !== undefined && (
                  <span className="piece piece--mine" draggable onDragStart={drag({ kind: "square", sq })}>
                    {PIECES[r].short}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="tray">
          {tray.length === 0 ? (
            <span className="muted">All pieces placed.</span>
          ) : (
            tray.map((r, i) => (
              <button
                key={`${r}-${i}`}
                className={`piece piece--mine piece--tray ${pick?.kind === "tray" && pick.rank === r ? "piece--picked" : ""}`}
                draggable
                onDragStart={drag({ kind: "tray", rank: r })}
                onClick={() => setPick({ kind: "tray", rank: r })}
                title={PIECES[r].blurb}
              >
                {PIECES[r].short}
              </button>
            ))
          )}
        </div>
        <div className="row">
          <button className="btn" onClick={() => setLayout(defaultLayout(me))}>
            Default
          </button>
          <button className="btn" onClick={() => setLayout(randomLayout(me))}>
            Shuffle
          </button>
          <button className="btn" onClick={() => setLayout(new Map())}>
            Clear
          </button>
          <button
            className="btn btn--primary"
            onClick={commit}
            disabled={layout.size !== 10 || !!phase || !!pending || !client}
          >
            {phase ?? "Encrypt & commit"}
          </button>
        </div>
        {(encError || error) && <p className="notice notice--error">{encError ?? error}</p>}
      </div>
      <aside className="panel legend">
        <h3>Your pieces</h3>
        <ul>
          {[0, 1, 2, 3, 6, 9, 10, 11].map((r) => (
            <li key={r}>
              <span className="piece piece--mine piece--tiny">{PIECES[r].short}</span>
              <b>{PIECES[r].name}</b> ×{ARMY.filter((x) => x === r).length}: {PIECES[r].blurb}
            </li>
          ))}
        </ul>
      </aside>
    </section>
  );
}
