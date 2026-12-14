import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useAutomation, useGame, useMyRanks, useTx } from "../game/hooks";
import { Status, squareName } from "../game/rules";
import { FightOverlay, type FightMoment } from "../components/FightOverlay";
import { Progress } from "../components/Progress";
import { Setup } from "./Setup";
import { Battle } from "./Battle";
import { GameOver } from "./GameOver";
import { ErrorNote } from "../components/ErrorNote";
import { short } from "../components/Board";

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** How long the fight overlay stays up. */
const OVERLAY_MS = 1600;

export function GameScreen({ id }: { id: bigint }) {
  const { address } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { data: game, isLoading, error: loadError } = useGame(id);
  const now = useNow();
  const { send, pending, stage, error } = useTx();

  const me: 0 | 1 | null =
    game && address
      ? game.players[0].toLowerCase() === address.toLowerCase()
        ? 0
        : game.players[1].toLowerCase() === address.toLowerCase()
          ? 1
          : null
      : null;

  const ranks = useMyRanks(game, me);
  const auto = useAutomation(game, me);

  // Fight overlay: show each newly resolved fight once (not the ones that happened before the page loaded).
  const seen = useRef<Set<string> | null>(null);
  const [moment, setMoment] = useState<FightMoment | null>(null);
  useEffect(() => {
    if (!game) return;
    if (seen.current === null) {
      seen.current = new Set(game.fights.map((f) => f.key));
      return;
    }
    const fresh = game.fights.filter((f) => !seen.current!.has(f.key));
    for (const f of fresh) seen.current.add(f.key);
    const last = fresh[fresh.length - 1];
    if (last) {
      setMoment({
        key: last.key,
        outcome: last.outcome,
        iAttacked: me === null || last.attacker === null ? null : last.attacker === me,
        square: squareName(last.to),
      });
    }
  }, [game, me]);
  useEffect(() => {
    if (!moment) return;
    const t = setTimeout(() => setMoment(null), OVERLAY_MS);
    return () => clearTimeout(t);
  }, [moment]);

  if (isLoading) return <Centered title="Loading the battlefield…" spinner />;
  if (loadError) return <Centered title="Could not load the game" text={String(loadError)} />;
  if (!game) return <Centered title={`Game #${id} does not exist`} text="Check the number, or create a new game." />;

  const left = game.deadline - now;
  const shareUrl = `${window.location.origin}${window.location.pathname}#/game/${id}`;
  const lastFight = game.log.filter((e) => e.attack).pop();

  let body;
  if (game.status === Status.WaitingForOpponent && me !== 0) {
    // Someone who opened the shared link: let them take the challenge.
    body = (
      <section className="card card--narrow center">
        <div className="eyebrow">Game #{id.toString()}</div>
        <h2 className="title">You've been challenged</h2>
        <p className="muted">
          {short(game.players[0])} is waiting for an opponent. Join to deploy your encrypted army.
        </p>
        {address ? (
          <button className="btn btn--brass" onClick={() => send("joinGame", [id])} disabled={!!pending}>
            {pending === "joinGame" ? (stage ?? "Joining…") : "Join game"}
          </button>
        ) : (
          <button className="btn btn--brass" onClick={openConnectModal}>
            Connect wallet to join
          </button>
        )}
      </section>
    );
  } else if (game.status === Status.WaitingForOpponent) {
    body = (
      <section className="card card--narrow center">
        <div className="eyebrow">Game #{id.toString()}</div>
        <h2 className="title">Challenge issued</h2>
        <p className="muted">Send this link to your opponent. The game starts when they join.</p>
        <div className="sharebox">
          <code>{shareUrl}</code>
          <button className="btn btn--small" onClick={() => navigator.clipboard.writeText(shareUrl)}>
            Copy
          </button>
        </div>
        <Progress label="Waiting for an opponent to join…" />
        <button className="btn btn--ghost-red" onClick={() => send("cancel", [id])} disabled={!!pending}>
          {pending === "cancel" ? (stage ?? "Cancelling…") : "Cancel game"}
        </button>
      </section>
    );
  } else if (game.status === Status.Setup) {
    body =
      me !== null ? (
        <Setup game={game} me={me} now={now} />
      ) : (
        <Centered title="Armies are deploying" text="Both players are placing their pieces." spinner />
      );
  } else if (game.status === Status.Finished) {
    body = <GameOver game={game} me={me} />;
  } else {
    body = (
      <Battle
        game={game}
        me={me}
        ranks={ranks}
        working={auto.working}
        now={now}
        marks={
          game.status === Status.PendingFight
            ? [game.pendingFrom, game.pendingTo]
            : lastFight && moment
              ? [lastFight.to]
              : []
        }
      />
    );
  }

  const canClaimSetup =
    me !== null && game.status === Status.Setup && left < 0 && game.committed[me] && !game.committed[1 - me];

  return (
    <div className="game">
      {body}
      {canClaimSetup && (
        <div className="center">
          <button className="btn btn--brass" onClick={() => send("claimTimeoutWin", [id])} disabled={!!pending}>
            Opponent never deployed: claim the win
          </button>
        </div>
      )}
      <ErrorNote message={error} />
      {moment && <FightOverlay key={moment.key} fight={moment} />}
    </div>
  );
}

function Centered({ title, text, spinner }: { title: string; text?: string; spinner?: boolean }) {
  return (
    <section className="card card--narrow center">
      <h2 className="title">{title}</h2>
      {text && <p className="muted">{text}</p>}
      {spinner && <span className="spinner spinner--big" aria-hidden />}
    </section>
  );
}
