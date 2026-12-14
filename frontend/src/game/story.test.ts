import { describe, expect, it } from "vitest";
import type { GameView, LogEntry } from "./hooks";
import { Outcome, RANK } from "./rules";
import { headline, narrate, score } from "./story";

const attack = (player: 0 | 1, outcome?: number): LogEntry => ({
  key: `${player}-${outcome}`,
  player,
  from: 11, // d2
  to: 19, // d3
  attack: true,
  outcome,
});

describe("narrate", () => {
  it("describes quiet moves from my point of view", () => {
    const quiet = { ...attack(0), attack: false };
    expect(narrate(quiet, 0).text).toBe("You moved d2 → d3.");
    expect(narrate(quiet, 1).text).toBe("They moved d2 → d3.");
  });

  it("names my piece when its rank is known, never theirs", () => {
    const line = narrate(attack(0, Outcome.AttackerWins), 0, RANK.SPY);
    expect(line).toEqual({
      text: "Your Spy attacked d3 and won. Their piece is gone; its rank stays secret.",
      tone: "good",
    });
    expect(narrate(attack(1, Outcome.AttackerWins), 0, RANK.SCOUT)).toEqual({
      text: "A hidden piece attacked your Scout on d3 and won. Your Scout is lost.",
      tone: "bad",
    });
  });

  it("shows a pending fight while Zama decrypts", () => {
    expect(narrate(attack(0), 0).tone).toBe("pending");
  });

  it("tells a spectator who won without sides", () => {
    expect(narrate(attack(1, Outcome.DefenderWins), null)).toEqual({
      text: "Player 2 attacked d3: the defender held.",
      tone: "neutral",
    });
  });
});

describe("headline", () => {
  it("is good or bad from my side", () => {
    expect(headline(Outcome.AttackerWins, true)).toEqual({ text: "Your attack broke through", tone: "good" });
    expect(headline(Outcome.AttackerWins, false)).toEqual({ text: "Your piece has fallen", tone: "bad" });
    expect(headline(Outcome.DefenderWins, false)).toEqual({ text: "Your defender held", tone: "good" });
    expect(headline(Outcome.FlagCaptured, false)).toEqual({ text: "Your flag is lost", tone: "bad" });
    expect(headline(Outcome.BothDie, true).tone).toBe("neutral");
    expect(headline(Outcome.IllegalMove, false)).toEqual({ text: "Their move was illegal", tone: "good" });
  });
});

describe("score", () => {
  it("counts pieces and my fights", () => {
    const owners = Array(64).fill(0);
    owners[0] = owners[1] = owners[2] = 1;
    owners[60] = 2;
    const game = {
      owners,
      log: [
        attack(0, Outcome.AttackerWins), // won
        attack(1, Outcome.AttackerWins), // lost
        attack(1, Outcome.DefenderWins), // won (my defender held)
        attack(0, Outcome.BothDie), // tied
        attack(0), // still pending: not counted
      ],
    } as unknown as GameView;
    expect(score(game, 0)).toEqual({ mine: 3, theirs: 1, won: 2, lost: 1, tied: 1 });
  });
});
