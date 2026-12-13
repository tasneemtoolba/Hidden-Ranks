import { useState } from "react";
import { Board } from "../components/Board";
import { useTx, type GameView } from "../game/hooks";
import { PIECES, Status, legalTargets, isMovable } from "../game/rules";

interface Props {
  game: GameView;
  me: 0 | 1 | null;
  rankAt: (sq: number) => number | undefined;
  marks: number[];
}

export function Battle({ game, me, rankAt, marks }: Props) {
  const { send, pending, error } = useTx();
  const [selected, setSelected] = useState<number | null>(null);

  const myTurn = me !== null && game.status === Status.Active && game.turn === me;
  const targets = myTurn && selected !== null ? legalTargets(game.owners, selected, me, rankAt(selected)) : [];

  const onSquare = async (sq: number) => {
    if (!myTurn || pending) return;
    if (selected !== null && targets.includes(sq)) {
      setSelected(null);
      await send("move", [game.id, selected, sq]).catch(() => undefined);
      return;
    }
    if (game.owners[sq] === me! + 1 && isMovable(rankAt(sq))) setSelected(sq === selected ? null : sq);
    else setSelected(null);
  };

  const sel = selected !== null ? rankAt(selected) : undefined;
  return (
    <div className="battle">
      <Board
        owners={game.owners}
        me={me}
        rankAt={rankAt}
        selected={selected}
        targets={targets}
        marks={marks}
        onSquare={onSquare}
        disabled={!myTurn || !!pending}
      />
      <p className="hint">
        {pending === "move"
          ? "Sending your move…"
          : myTurn
            ? sel !== undefined
              ? `${PIECES[sel].name} selected: ${PIECES[sel].blurb}`
              : "Your move: pick one of your pieces."
            : me === null
              ? "Spectating."
              : game.status === Status.PendingFight
                ? "Battle in progress…"
                : "Waiting for your opponent…"}
      </p>
      {error && <p className="notice notice--error">{error}</p>}
    </div>
  );
}
