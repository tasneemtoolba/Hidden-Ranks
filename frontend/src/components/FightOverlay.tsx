import { Outcome } from "../game/rules";

export interface FightMoment {
  key: string;
  outcome: number;
  iAttacked: boolean | null; // null when spectating
  square: string;
}

const HEADLINE: Record<number, [string, string, string]> = {
  // [you attacked, you defended, spectator]
  [Outcome.AttackerWins]: ["Your attack broke through", "Your piece has fallen", "Attacker won"],
  [Outcome.DefenderWins]: ["Your attacker fell", "Your defender held", "Defender won"],
  [Outcome.BothDie]: ["Both pieces fell", "Both pieces fell", "Both fell"],
  [Outcome.FlagCaptured]: ["Flag captured!", "Your flag is lost", "Flag captured"],
  [Outcome.IllegalMove]: ["Illegal move: you forfeit", "Their move was illegal", "Illegal move"],
};

/** The fight moment: crossed swords, the outcome in large type, ranks stay secret. About 1.5 s. */
export function FightOverlay({ fight }: { fight: FightMoment }) {
  const [atk, def, spec] = HEADLINE[fight.outcome] ?? HEADLINE[Outcome.BothDie];
  const text = fight.iAttacked === null ? spec : fight.iAttacked ? atk : def;
  const tone =
    fight.outcome === Outcome.BothDie || fight.iAttacked === null
      ? "neutral"
      : (fight.outcome === Outcome.AttackerWins || fight.outcome === Outcome.FlagCaptured) === fight.iAttacked
        ? "good"
        : "bad";
  return (
    <div className={`overlay overlay--${tone}`} role="status" aria-live="assertive">
      <div className="overlay__swords" aria-hidden>
        ⚔
      </div>
      <div className="overlay__where">Battle at {fight.square}</div>
      <div className="overlay__text">{text}</div>
      <div className="overlay__secret">🔒 Ranks stay secret</div>
    </div>
  );
}
