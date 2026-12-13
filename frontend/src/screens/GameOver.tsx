import type { GameView } from "../game/hooks";
import { Outcome } from "../game/rules";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function GameOver({ game, me }: { game: GameView; me: 0 | 1 | null }) {
  const won = !game.draw && me === game.winner;
  const lastFight = game.fights[game.fights.length - 1];
  const flipped = !game.draw && game.provisionalWinner !== game.winner;

  const title = game.draw ? "Draw" : me === null ? `Player ${game.winner + 1} wins` : won ? "Victory" : "Defeat";
  const reason = game.draw
    ? "Both sides were judged together."
    : flipped
      ? "The provisional winner had made an illegal move earlier. Settlement checked both public cheat flags and handed the win to the clean player."
      : lastFight?.outcome === Outcome.FlagCaptured
        ? "The flag was captured."
        : lastFight?.outcome === Outcome.IllegalMove
          ? "An illegal attack forfeited the game."
          : "Resignation, timeout or forfeit.";

  const text = won
    ? "I just won a game of Hidden Ranks: a hidden-rank war game where even the blockchain can't see your army. Fights run on encrypted ranks with @zama_fhe FHEVM."
    : "Just played Hidden Ranks: a hidden-rank war game where even the blockchain can't see your army. Fights run on encrypted ranks with @zama_fhe FHEVM.";
  const share = `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(window.location.origin)}`;

  return (
    <section className="panel center gameover">
      <h2 className={won ? "gold" : ""}>{title}</h2>
      {!game.draw && (
        <p>
          Winner: <code>{short(game.players[game.winner])}</code>
        </p>
      )}
      <p className="muted">{reason}</p>
      <p className="muted">No rank was ever revealed, not even now.</p>
      <div className="row center">
        <a className="btn btn--primary" href={share} target="_blank" rel="noreferrer">
          Share on X
        </a>
        <a className="btn" href="#/">
          Back to lobby
        </a>
      </div>
    </section>
  );
}
