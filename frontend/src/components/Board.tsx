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

export interface BoardProps {
  owners: number[];
  me: 0 | 1 | null;
  rankAt: (sq: number) => number | undefined;
  selected?: number | null;
  targets?: number[];
  marks?: number[]; // highlighted squares (e.g. the current fight)
  onSquare?: (sq: number) => void;
  disabled?: boolean;
}

export function Board({ owners, me, rankAt, selected, targets = [], marks = [], onSquare, disabled }: BoardProps) {
  return (
    <div className={`board ${disabled ? "board--disabled" : ""}`} role="grid" aria-label="Battlefield">
      {viewOrder(me).map((sq) => {
        const owner = owners[sq];
        const mine = me !== null && owner === me + 1;
        const enemy = owner !== 0 && !mine;
        const rank = mine ? rankAt(sq) : undefined;
        const classes = [
          "sq",
          LAKES.has(sq) ? "sq--lake" : (Math.floor(sq / 8) + (sq % 8)) % 2 ? "sq--dark" : "sq--light",
          selected === sq ? "sq--selected" : "",
          targets.includes(sq) ? (enemy ? "sq--attack" : "sq--target") : "",
          marks.includes(sq) ? "sq--mark" : "",
        ].join(" ");
        return (
          <button
            key={sq}
            className={classes}
            onClick={() => onSquare?.(sq)}
            disabled={disabled || LAKES.has(sq)}
            aria-label={`${squareName(sq)}${owner ? (mine ? ` your ${rank !== undefined ? PIECES[rank].name : "piece"}` : " enemy piece") : ""}`}
          >
            {owner !== 0 && (
              <span
                className={`piece ${mine ? "piece--mine" : "piece--enemy"} ${owner === 1 ? "piece--p0" : "piece--p1"}`}
              >
                {mine ? (rank !== undefined ? PIECES[rank].short : "…") : "?"}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
