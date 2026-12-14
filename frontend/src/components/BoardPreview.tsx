import { Board } from "./Board";

// A fixed mid-game position from the mockup: your Marshal on e4 about to attack the "?" on e5.
const MINE: Record<number, number> = { 0: 11, 2: 0, 3: 11, 8: 3, 9: 6, 11: 9, 13: 1, 15: 2, 28: 10 };
const ENEMY = [56, 57, 59, 61, 62, 48, 50, 55, 36];
const OWNERS = Array.from({ length: 64 }, (_, sq) => (sq in MINE ? 1 : ENEMY.includes(sq) ? 2 : 0));

/** The landing page's showpiece: a static, non-interactive war-room board. */
export function BoardPreview() {
  return (
    <div className="preview" aria-hidden>
      <Board
        owners={OWNERS}
        me={0}
        rankAt={(sq) => MINE[sq]}
        selected={28}
        targets={[20, 27, 36]}
        armed={36}
        disabled
      />
    </div>
  );
}
