import type { DragEvent, ReactNode } from "react";
import { LAKES, PIECES, squareName } from "../game/rules";

/** Display order: your home rows at the bottom. Player 1 sees the board rotated 180°. */
export function viewOrder(me: 0 | 1 | null): number[] {
  const out: number[] = [];
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      out.push(me === 1 ? i * 8 + (7 - j) : (7 - i) * 8 + j);
    }
  }
  return out;
}

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** A piece tile: parchment-gold with its rank for you, dark red with "?" for the enemy. */
export function Tile({ rank, mine, extra = "" }: { rank?: number; mine: boolean; extra?: string }) {
  const icon = rank === 0 || rank === 11;
  return (
    <span className={`tile ${mine ? "tile--mine" : "tile--enemy"} ${icon ? "tile--icon" : ""} ${extra}`}>
      {mine ? (rank !== undefined ? PIECES[rank].short : "…") : "?"}
    </span>
  );
}

export interface BoardProps {
  owners: number[];
  me: 0 | 1 | null;
  rankAt: (sq: number) => number | undefined;
  selected?: number | null;
  targets?: number[];
  armed?: number | null; // attack target waiting for confirmation
  marks?: number[]; // highlighted squares (e.g. the current fight)
  onSquare?: (sq: number) => void;
  disabled?: boolean;
  /** Setup mode: only these squares are interactive; others are dimmed. */
  active?: Set<number>;
  label?: (sq: number) => string;
  onDrop?: (sq: number) => (e: DragEvent) => void;
  onDragStart?: (sq: number) => (e: DragEvent) => void;
  children?: ReactNode;
}

export function Board(p: BoardProps) {
  const { owners, me, rankAt, selected, targets = [], armed, marks = [], onSquare, disabled, active } = p;
  const files = me === 1 ? "hgfedcba" : "abcdefgh";
  return (
    <div className="board-wrap">
      <div className="board-frame">
        <div className={`board ${disabled ? "board--disabled" : ""}`} role="grid" aria-label="Battlefield">
          {viewOrder(me).map((sq) => {
            const owner = owners[sq];
            const mine = me !== null && owner === me + 1;
            const enemy = owner !== 0 && !mine;
            const rank = mine ? rankAt(sq) : undefined;
            const lake = LAKES.has(sq);
            const inactive = active !== undefined && !active.has(sq);
            const isTarget = targets.includes(sq);
            const classes = [
              "sq",
              lake ? "sq--lake" : (Math.floor(sq / 8) + (sq % 8)) % 2 ? "sq--dark" : "sq--light",
              inactive && !lake ? "sq--inactive" : "",
              active?.has(sq) ? "sq--home" : "",
              selected === sq ? "sq--selected" : "",
              isTarget ? (enemy ? "sq--attack" : "sq--target") : "",
              armed === sq ? "sq--armed" : "",
              marks.includes(sq) ? "sq--mark" : "",
            ].join(" ");
            const aria =
              p.label?.(sq) ??
              `${squareName(sq)}${owner ? (mine ? ` your ${rank !== undefined ? PIECES[rank].name : "piece"}` : " enemy piece") : ""}`;
            return (
              <button
                key={sq}
                className={classes}
                onClick={() => onSquare?.(sq)}
                disabled={disabled || lake || inactive}
                aria-label={aria}
                onDragOver={p.onDrop ? (e) => e.preventDefault() : undefined}
                onDrop={p.onDrop?.(sq)}
              >
                {lake && <span className="lake-label">LAKE</span>}
                {armed === sq && <span className="attack-label">⚔ ATTACK</span>}
                {owner !== 0 && (
                  <span draggable={!!p.onDragStart && mine} onDragStart={p.onDragStart?.(sq)}>
                    <Tile rank={rank} mine={mine} extra={selected === sq ? "tile--selected" : ""} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {p.children}
      </div>
      <div className="files" aria-hidden>
        {[...files].map((f) => (
          <span key={f}>{f}</span>
        ))}
      </div>
    </div>
  );
}
