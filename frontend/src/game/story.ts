// Plain-English story of a game, from one player's point of view: battle-log sentences, the fight
// headline and the score. Pure functions, so they are unit-tested.
import type { GameView, LogEntry } from "./hooks";
import { Outcome, PIECES, squareName } from "./rules";

export type Tone = "good" | "bad" | "neutral" | "pending";

/** Name of one of my pieces, when I knew its rank at fight time ("your Spy"), else "your piece". */
const mine = (rank: number | undefined) => `your ${rank !== undefined ? PIECES[rank].name : "piece"}`;

/**
 * One battle-log sentence. `myRank` is the rank of my piece in that fight (attacker or defender), if known.
 * Opponent ranks are never known: they are "a hidden piece".
 */
export function narrate(e: LogEntry, me: 0 | 1 | null, myRank?: number): { text: string; tone: Tone } {
  const from = squareName(e.from);
  const to = squareName(e.to);
  const who = me === null ? `Player ${e.player + 1}` : e.player === me ? "You" : "They";
  if (!e.attack) return { text: `${who} moved ${from} → ${to}.`, tone: "neutral" };
  if (e.outcome === undefined)
    return { text: `${who} attacked ${to}. Zama is decrypting the result…`, tone: "pending" };

  if (me === null) {
    const res: Record<number, string> = {
      [Outcome.AttackerWins]: "the attacker won",
      [Outcome.DefenderWins]: "the defender held",
      [Outcome.BothDie]: "both pieces fell",
      [Outcome.FlagCaptured]: "the flag was captured",
      [Outcome.IllegalMove]: "the move was illegal: the attacker forfeits",
    };
    return { text: `${who} attacked ${to}: ${res[e.outcome] ?? "resolved"}.`, tone: "neutral" };
  }

  const iAttacked = e.player === me;
  const piece = mine(myRank);
  const Piece = piece[0].toUpperCase() + piece.slice(1);
  switch (e.outcome) {
    case Outcome.AttackerWins:
      return iAttacked
        ? { text: `${Piece} attacked ${to} and won. Their piece is gone; its rank stays secret.`, tone: "good" }
        : { text: `A hidden piece attacked ${piece} on ${to} and won. ${Piece} is lost.`, tone: "bad" };
    case Outcome.DefenderWins:
      return iAttacked
        ? { text: `${Piece} attacked ${to} and lost to a hidden piece.`, tone: "bad" }
        : { text: `A hidden piece attacked ${piece} on ${to}. ${Piece} held.`, tone: "good" };
    case Outcome.BothDie:
      return { text: `${Piece} and a hidden piece met on ${to}: equal ranks, both fell.`, tone: "neutral" };
    case Outcome.FlagCaptured:
      return iAttacked
        ? { text: `${Piece} captured their Flag on ${to}!`, tone: "good" }
        : { text: `They captured your Flag on ${to}.`, tone: "bad" };
    default:
      return iAttacked
        ? { text: `Your attack on ${to} was illegal: you forfeit.`, tone: "bad" }
        : { text: `Their attack on ${to} was illegal: they forfeit.`, tone: "good" };
  }
}

/** [good for me, bad for me] headline per outcome where one side wins. */
const HEADLINES: Record<number, [string, string]> = {
  [Outcome.AttackerWins]: ["Your attack broke through", "Your piece has fallen"],
  [Outcome.DefenderWins]: ["Your defender held", "Your attacker fell"],
  [Outcome.FlagCaptured]: ["Flag captured!", "Your flag is lost"],
};

/** The big line of the fight scene. `iAttacked` is null for a spectator. */
export function headline(outcome: number, iAttacked: boolean | null): { text: string; tone: Tone } {
  if (outcome === Outcome.BothDie) return { text: "Both pieces fell", tone: "neutral" };
  if (outcome === Outcome.IllegalMove) {
    if (iAttacked === null) return { text: "Illegal move", tone: "neutral" };
    return iAttacked
      ? { text: "Illegal move: you forfeit", tone: "bad" }
      : { text: "Their move was illegal", tone: "good" };
  }
  const attackerWon = outcome !== Outcome.DefenderWins;
  if (iAttacked === null) return { text: attackerWon ? "Attacker wins" : "Defender holds", tone: "neutral" };
  const good = attackerWon === iAttacked;
  return { text: HEADLINES[outcome][good ? 0 : 1], tone: good ? "good" : "bad" };
}

export interface Score {
  mine: number;
  theirs: number;
  won: number;
  lost: number;
  tied: number;
}

/** Pieces left on each side, and my fights won / lost / tied. */
export function score(game: GameView, me: 0 | 1): Score {
  const s: Score = {
    mine: game.owners.filter((o) => o === me + 1).length,
    theirs: game.owners.filter((o) => o === 2 - me).length,
    won: 0,
    lost: 0,
    tied: 0,
  };
  for (const e of game.log) {
    if (!e.attack || e.outcome === undefined) continue;
    const { tone } = narrate(e, me);
    if (tone === "good") s.won++;
    else if (tone === "bad") s.lost++;
    else s.tied++;
  }
  return s;
}
