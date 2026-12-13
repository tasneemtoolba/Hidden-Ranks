import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ARMY,
  LAKES,
  Outcome,
  RANK,
  defaultLayout,
  homeSquares,
  isMovable,
  legalTargets,
  randomLayout,
  squareName,
} from "./rules";

// The UI mirrors the contract's rules. These tests read the Solidity source so the two cannot drift apart.
const SOL = readFileSync(new URL("../../../contracts/HiddenRanks.sol", import.meta.url), "utf8");

const solConstant = (name: string) => {
  const m = SOL.match(new RegExp(`uint8 internal constant ${name} = (\\d+);`));
  if (!m) throw new Error(`constant ${name} not found in HiddenRanks.sol`);
  return Number(m[1]);
};

const emptyBoard = () => new Array<number>(64).fill(0);
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

/** Counts per rank, like the contract's packed ARMY_HISTOGRAM. */
const histogram = (ranks: Iterable<number>) => {
  const h = new Map<number, number>();
  for (const r of ranks) h.set(r, (h.get(r) ?? 0) + 1);
  return h;
};

describe("mirrors HiddenRanks.sol", () => {
  it("uses the same rank numbers", () => {
    for (const name of ["FLAG", "SPY", "SCOUT", "MINER", "MARSHAL", "BOMB"] as const) {
      expect(RANK[name], name).toBe(solConstant(name));
    }
  });

  it("uses the same fight outcome codes", () => {
    expect(Outcome.AttackerWins).toBe(solConstant("ATTACKER_WINS"));
    expect(Outcome.DefenderWins).toBe(solConstant("DEFENDER_WINS"));
    expect(Outcome.BothDie).toBe(solConstant("BOTH_DIE"));
    expect(Outcome.FlagCaptured).toBe(solConstant("FLAG_CAPTURED"));
    expect(Outcome.IllegalMove).toBe(solConstant("ILLEGAL_MOVE"));
  });

  it("builds the same army as ARMY_HISTOGRAM", () => {
    const block = SOL.slice(SOL.indexOf("ARMY_HISTOGRAM ="), SOL.indexOf(";", SOL.indexOf("ARMY_HISTOGRAM =")));
    const fromSol = new Map<number, number>();
    for (const [, count, rank] of block.matchAll(/\((\d+) << \(4 \* (\d+)\)\)/g))
      fromSol.set(Number(rank), Number(count));
    expect(fromSol.size).toBeGreaterThan(0);
    expect(histogram(ARMY)).toEqual(fromSol);
    expect(ARMY).toHaveLength(Number(SOL.match(/uint8 public constant PIECES = (\d+);/)?.[1]));
  });

  it("puts the lakes on the same squares as isLake", () => {
    const body = SOL.slice(SOL.indexOf("function isLake"), SOL.indexOf("}", SOL.indexOf("function isLake")));
    const fromSol = [...body.matchAll(/sq == (\d+)/g)].map((m) => Number(m[1]));
    expect(sorted([...LAKES])).toEqual(sorted(fromSol));
  });
});

describe("legalTargets", () => {
  it("never moves the Flag or a Bomb", () => {
    expect(isMovable(RANK.FLAG)).toBe(false);
    expect(isMovable(RANK.BOMB)).toBe(false);
    expect(isMovable(undefined)).toBe(false);
    expect(legalTargets(emptyBoard(), 20, 0, RANK.FLAG)).toEqual([]);
    expect(legalTargets(emptyBoard(), 20, 0, RANK.BOMB)).toEqual([]);
  });

  it("moves an ordinary piece one square orthogonally", () => {
    // d3 = 19: neighbours d2 = 11, c3 = 18, e3 = 20, d4 = 27.
    expect(sorted(legalTargets(emptyBoard(), 19, 0, RANK.CAPTAIN))).toEqual([11, 18, 20, 27]);
  });

  it("stays on the board at corners and edges", () => {
    expect(sorted(legalTargets(emptyBoard(), 0, 0, RANK.MARSHAL))).toEqual([1, 8]);
    expect(sorted(legalTargets(emptyBoard(), 63, 1, RANK.MARSHAL))).toEqual([55, 62]);
    expect(sorted(legalTargets(emptyBoard(), 7, 0, RANK.GENERAL))).toEqual([6, 15]);
  });

  it("does not enter lakes", () => {
    // c3 = 18 sits right below the lake at c4 = 26.
    const targets = legalTargets(emptyBoard(), 18, 0, RANK.MINER);
    expect(targets).not.toContain(26);
    expect(sorted(targets)).toEqual([10, 17, 19]);
  });

  it("does not move onto its own pieces but can attack enemies", () => {
    const owners = emptyBoard();
    owners[20] = 1; // own piece (player 0 is stored as 1)
    owners[28] = 2; // enemy
    const targets = legalTargets(owners, 19, 0, RANK.CAPTAIN);
    expect(targets).not.toContain(20);
    const enemyTargets = legalTargets(owners, 27, 0, RANK.CAPTAIN);
    expect(enemyTargets).toContain(28);
  });

  it("lets a Scout run along an empty line", () => {
    // a1 = 0 on an empty board: the whole a-file and the whole first rank.
    const targets = sorted(legalTargets(emptyBoard(), 0, 0, RANK.SCOUT));
    expect(targets).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 16, 24, 32, 40, 48, 56]);
  });

  it("stops a Scout at the first piece, attacking it only if it is an enemy", () => {
    const owners = emptyBoard();
    owners[24] = 2; // enemy on a4
    owners[3] = 1; // own piece on d1
    const targets = legalTargets(owners, 0, 0, RANK.SCOUT);
    expect(targets).toContain(24);
    expect(targets).not.toContain(32); // cannot jump over the enemy
    expect(targets).toContain(2);
    expect(targets).not.toContain(3); // own piece
    expect(targets).not.toContain(4);
  });

  it("stops a Scout before a lake", () => {
    // c1 = 2 runs up the c-file until the lake at c4 = 26.
    const targets = legalTargets(emptyBoard(), 2, 0, RANK.SCOUT);
    expect(targets).toContain(18);
    expect(targets).not.toContain(26);
    expect(targets).not.toContain(42); // beyond the lake
  });

  it("gives player 1 the same geometry from its side", () => {
    const owners = emptyBoard();
    owners[47] = 2; // player 1's own piece
    owners[39] = 1; // player 0's piece is the enemy for player 1
    const targets = legalTargets(owners, 55, 1, RANK.CAPTAIN);
    expect(targets).not.toContain(47);
    expect(legalTargets(owners, 47, 1, RANK.CAPTAIN)).toContain(39);
  });
});

describe("starting layouts", () => {
  for (const player of [0, 1] as const) {
    it(`defaultLayout(${player}) is a valid army on the home rows`, () => {
      const layout = defaultLayout(player);
      const home = new Set(homeSquares(player));
      expect(layout.size).toBe(ARMY.length);
      for (const sq of layout.keys()) expect(home.has(sq), squareName(sq)).toBe(true);
      expect(histogram(layout.values())).toEqual(histogram(ARMY));
    });

    it(`randomLayout(${player}) is always a valid army on the home rows`, () => {
      const home = new Set(homeSquares(player));
      for (let i = 0; i < 200; i++) {
        const layout = randomLayout(player);
        expect(layout.size).toBe(ARMY.length);
        for (const sq of layout.keys()) expect(home.has(sq)).toBe(true);
        expect(histogram(layout.values())).toEqual(histogram(ARMY));
      }
    });
  }

  it("keeps home rows clear of lakes", () => {
    for (const player of [0, 1] as const) for (const sq of homeSquares(player)) expect(LAKES.has(sq)).toBe(false);
  });
});

describe("squareName", () => {
  it("names squares like a chessboard", () => {
    expect(squareName(0)).toBe("a1");
    expect(squareName(7)).toBe("h1");
    expect(squareName(26)).toBe("c4");
    expect(squareName(63)).toBe("h8");
  });
});
