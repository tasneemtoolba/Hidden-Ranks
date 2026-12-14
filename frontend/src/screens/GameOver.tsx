import type { GameView } from "../game/hooks";
import { Outcome } from "../game/rules";
import { short } from "../components/Board";

export function GameOver({ game, me }: { game: GameView; me: 0 | 1 | null }) {
  const won = !game.draw && me === game.winner;
  const lost = !game.draw && me !== null && !won;
  const lastFight = game.fights[game.fights.length - 1];
  const flipped = !game.draw && game.provisionalWinner !== game.winner;
  const fights = game.log.filter((e) => e.attack).length;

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

  const text = `${won ? "I just won" : "Just played"} a game of Hidden Ranks ⚔ a hidden-rank war game where even the blockchain can't see your army. Every rank is encrypted with @zama FHE; fights reveal only who won. #ZamaDeveloperProgram`;
  const share = `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(window.location.origin)}`;

  return (
    <section className={`card gameover ${won ? "gameover--won" : lost ? "gameover--lost" : ""}`}>
      <div className="gameover__swords" aria-hidden>
        {won ? "🏆" : "⚔"}
      </div>
      <h2 className="gameover__title">{title}</h2>
      <p className="gameover__reason">{reason}</p>
      <div className="stats">
        <div>
          <b>{game.moveCount}</b>
          <span>moves</span>
        </div>
        <div>
          <b>{fights}</b>
          <span>battles</span>
        </div>
        <div>
          <b>0</b>
          <span>ranks revealed</span>
        </div>
      </div>
      {!game.draw && (
        <p className="muted small">
          Winner: <code>{short(game.players[game.winner])}</code> · settled after both cheat flags were checked with a
          KMS proof
        </p>
      )}
      <div className="btnrow center">
        <a className="btn btn--brass" href={share} target="_blank" rel="noreferrer">
          Share on X
        </a>
        <a className="btn" href="#/">
          Back to lobby
        </a>
      </div>
    </section>
  );
}
