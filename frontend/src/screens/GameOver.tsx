import type { GameView } from "../game/hooks";
import { Outcome, PIECES, squareName } from "../game/rules";
import { narrate, score } from "../game/story";
import { short } from "../components/Board";
import { GAME_ADDRESS, IS_LOCAL } from "../network";

interface Props {
  game: GameView;
  me: 0 | 1 | null;
  fightRank: (from: number, to: number) => number | undefined;
}

/** How the game ended, in one sentence, from my side. */
function howItEnded(game: GameView, me: 0 | 1 | null, fightRank: Props["fightRank"]): string {
  if (game.draw) return "Both sides were judged together: a draw.";
  if (game.provisionalWinner !== game.winner)
    return "The provisional winner had made an illegal move earlier. Settlement decrypted both cheat flags and gave the win to the clean player.";
  const last = game.fights[game.fights.length - 1];
  const won = me === game.winner;
  if (last?.outcome === Outcome.FlagCaptured) {
    const rank = fightRank(last.from, last.to);
    const where = squareName(last.to);
    if (me === null) return `Player ${game.winner + 1} captured the enemy Flag on ${where}.`;
    return won
      ? `Your ${rank !== undefined ? PIECES[rank].name : "piece"} captured the enemy Flag on ${where}.`
      : `A hidden enemy piece captured your Flag on ${where}.`;
  }
  if (last?.outcome === Outcome.IllegalMove) return "An illegal attack forfeited the game.";
  return won ? "Your opponent resigned or ran out of time." : "You resigned or ran out of time.";
}

export function GameOver({ game, me, fightRank }: Props) {
  const won = !game.draw && me === game.winner;
  const lost = !game.draw && me !== null && !won;
  const title = game.draw ? "Draw" : me === null ? `Player ${game.winner + 1} wins` : won ? "Victory" : "Defeat";
  const s = me === null ? null : score(game, me);
  const fights = game.log.filter((e) => e.attack && e.outcome !== undefined);

  const text = `${won ? "I just won" : "Just played"} a game of Hidden Ranks ⚔ a hidden-rank war game where even the blockchain can't see your army. Every rank is encrypted with @zama FHE; fights reveal only who won. #ZamaDeveloperProgram`;
  const share = `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(window.location.origin)}`;

  return (
    <section className={`card gameover ${won ? "gameover--won" : lost ? "gameover--lost" : ""}`}>
      <div className="gameover__swords" aria-hidden>
        {won ? "🏆" : "⚔"}
      </div>
      <h2 className="gameover__title">{title}</h2>
      <p className="gameover__reason">{howItEnded(game, me, fightRank)}</p>
      <div className="stats">
        <div>
          <b>{game.moveCount}</b>
          <span>moves</span>
        </div>
        {s ? (
          <>
            <div>
              <b>
                {s.won}–{s.lost}
              </b>
              <span>fights won–lost</span>
            </div>
            <div>
              <b>
                {s.mine}–{s.theirs}
              </b>
              <span>pieces left</span>
            </div>
          </>
        ) : (
          <div>
            <b>{fights.length}</b>
            <span>fights</span>
          </div>
        )}
        <div>
          <b>0</b>
          <span>ranks revealed</span>
        </div>
      </div>
      {fights.length > 0 && (
        <ol className="timeline">
          {fights.map((e) => {
            const line = narrate(e, me, fightRank(e.from, e.to));
            return (
              <li key={e.key} className={`log--${line.tone}`}>
                {line.text}
              </li>
            );
          })}
        </ol>
      )}
      {!game.draw && (
        <p className="muted small">
          Winner <code>{short(game.players[game.winner])}</code>. Settled on-chain after Zama decrypted both players'
          cheat flags, with a KMS proof the contract verified.
          {!IS_LOCAL && (
            <>
              {" "}
              <a href={`https://sepolia.etherscan.io/address/${GAME_ADDRESS}`} target="_blank" rel="noreferrer">
                See every move on Etherscan ↗
              </a>
            </>
          )}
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
