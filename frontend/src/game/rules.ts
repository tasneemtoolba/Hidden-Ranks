// Mirrors contracts/HiddenRanks.sol. Squares are row * 8 + col.

export const RANK = {
  FLAG: 0,
  SPY: 1,
  SCOUT: 2,
  MINER: 3,
  CAPTAIN: 6,
  GENERAL: 9,
  MARSHAL: 10,
  BOMB: 11,
} as const;

export interface PieceInfo {
  rank: number;
  name: string;
  short: string;
  blurb: string;
}

export const PIECES: Record<number, PieceInfo> = {
  0: { rank: 0, name: "Flag", short: "⚑", blurb: "Immovable. Lose it and you lose the war." },
  1: { rank: 1, name: "Spy", short: "1", blurb: "Defeats the Marshal, but only when the Spy attacks." },
  2: { rank: 2, name: "Scout", short: "2", blurb: "Moves any number of empty squares in a straight line." },
  3: { rank: 3, name: "Miner", short: "3", blurb: "The only piece that defuses a Bomb." },
  6: { rank: 6, name: "Captain", short: "6", blurb: "Solid mid-rank officer." },
  9: { rank: 9, name: "General", short: "9", blurb: "Second only to the Marshal." },
  10: { rank: 10, name: "Marshal", short: "10", blurb: "Highest rank. Fears only the Spy and Bombs." },
  11: { rank: 11, name: "Bomb", short: "💣", blurb: "Immovable. Destroys any attacker except a Miner." },
};

/** The 10 ranks every army must contain. */
export const ARMY: number[] = [0, 1, 2, 2, 3, 6, 9, 10, 11, 11];

export const LAKES = new Set([26, 29, 34, 37]);

export enum Status {
  None = 0,
  WaitingForOpponent = 1,
  Setup = 2,
  SetupCheck = 3,
  Active = 4,
  PendingFight = 5,
  PendingSettlement = 6,
  Finished = 7,
}

export enum Outcome {
  AttackerWins = 0,
  DefenderWins = 1,
  BothDie = 2,
  FlagCaptured = 3,
  IllegalMove = 4,
}

export const OUTCOME_TEXT: Record<number, string> = {
  0: "Attacker won",
  1: "Defender won",
  2: "Both fell",
  3: "Flag captured",
  4: "Illegal move: attacker forfeits",
};

/** Roster order, as in the mockup: strongest first. */
export const ROSTER = [10, 9, 6, 3, 2, 1, 11, 0] as const;

export const row = (sq: number) => Math.floor(sq / 8);
export const col = (sq: number) => sq % 8;

/** The 16 home squares of a player (0: rows 0-1, 1: rows 6-7). */
export const homeSquares = (player: 0 | 1) => Array.from({ length: 16 }, (_, i) => (player === 0 ? i : 48 + i));

export const isMovable = (rank: number | undefined) => rank !== undefined && rank !== RANK.FLAG && rank !== RANK.BOMB;

/**
 * Targets a piece can legally reach (empty squares or enemy pieces). `owners[sq]`: 0 empty, 1 = player 0,
 * 2 = player 1. Uses the piece's own (decrypted) rank, so the UI never offers a move that would flag the player.
 */
export function legalTargets(owners: number[], from: number, me: 0 | 1, rank: number | undefined): number[] {
  if (!isMovable(rank)) return [];
  const mine = me + 1;
  const maxSteps = rank === RANK.SCOUT ? 7 : 1;
  const out: number[] = [];
  for (const [dr, dc] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    let r = row(from);
    let c = col(from);
    for (let step = 0; step < maxSteps; step++) {
      r += dr;
      c += dc;
      if (r < 0 || r > 7 || c < 0 || c > 7) break;
      const sq = r * 8 + c;
      if (LAKES.has(sq) || owners[sq] === mine) break;
      out.push(sq);
      if (owners[sq] !== 0) break; // enemy: can attack, cannot pass
    }
  }
  return out;
}

/** A sensible starting layout for a player: Flag in the back corner guarded by Bombs. */
export function defaultLayout(player: 0 | 1): Map<number, number> {
  // index 0-7: back row (col 0..7), 8-15: front row (col 0..7), in "player 0" orientation.
  const back: (number | null)[] = [RANK.FLAG, RANK.BOMB, null, null, null, null, null, null];
  const front: (number | null)[] = [
    RANK.BOMB,
    RANK.MARSHAL,
    RANK.MINER,
    RANK.SPY,
    RANK.GENERAL,
    RANK.CAPTAIN,
    RANK.SCOUT,
    RANK.SCOUT,
  ];
  const layout = new Map<number, number>();
  back.forEach((r, c) => r !== null && layout.set(player === 0 ? c : 56 + c, r));
  front.forEach((r, c) => r !== null && layout.set(player === 0 ? 8 + c : 48 + c, r));
  return layout;
}

/** Random legal layout on the player's home rows. */
export function randomLayout(player: 0 | 1): Map<number, number> {
  const squares = homeSquares(player);
  for (let i = squares.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)); // Fisher-Yates: every arrangement equally likely
    [squares[i], squares[j]] = [squares[j], squares[i]];
  }
  const layout = new Map<number, number>();
  ARMY.forEach((r, i) => layout.set(squares[i], r));
  return layout;
}

export const squareName = (sq: number) => `${"abcdefgh"[col(sq)]}${row(sq) + 1}`;
