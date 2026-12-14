import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { useAutomation, useGame, useMyRanks, useTx } from "../game/hooks";
import { Status, squareName } from "../game/rules";
import type { Hex } from "viem";
import { FightScene, type Scene, type Side } from "../components/FightScene";
import { narrate } from "../game/story";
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

/** How long the fight scene stays up once the outcome is revealed. */
const SCENE_HOLD_MS = 3800;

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

  // The fight scene opens when an attack lands (Zama is decrypting) and shows the outcome once it is verified.
  const [scene, setScene] = useState<Scene | null>(null);
  const fightRanks = useRef(new Map<string, number>()); // "from-to" → my piece's rank in that fight
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!game || game.status !== Status.PendingFight) return;
    const key = `fight-${game.moveCount}`;
    if (scene?.key === key) return;
    const side = (sq: number): Side => {
      const mine = me !== null && game.owners[sq] === me + 1;
      return { mine, rank: mine ? ranks.rankAt(sq) : undefined, handle: game.rankHandles[sq] };
    };
    const attacker = side(game.pendingFrom);
    const defender = side(game.pendingTo);
    const myRank = attacker.mine ? attacker.rank : defender.rank;
    if (myRank !== undefined) fightRanks.current.set(`${game.pendingFrom}-${game.pendingTo}`, myRank);
    setScene({
      key,
      square: squareName(game.pendingTo),
      attacker,
      defender,
      iAttacked: me === null ? null : attacker.mine,
      since: Date.now(),
    });
  }, [game, me, ranks, scene?.key]);

  useEffect(() => {
    if (!game) return;
    if (seen.current === null) {
      seen.current = new Set(game.fights.map((f) => f.key)); // not the fights from before the page loaded
      return;
    }
    const fresh = game.fights.filter((f) => !seen.current!.has(f.key));
    for (const f of fresh) seen.current.add(f.key);
    const last = fresh[fresh.length - 1];
    if (!last) return;
    const iAttacked = me === null || last.attacker === null ? null : last.attacker === me;
    const entry = { key: last.key, player: last.attacker ?? 0, from: last.from, to: last.to, attack: true };
    const sentence = narrate(
      { ...entry, outcome: last.outcome },
      me,
      fightRanks.current.get(`${last.from}-${last.to}`),
    );
    setScene((s) => {
      // Normally the pending scene is already up; if we missed it (fast local node), open it now.
      const hidden = (mine: boolean): Side => ({ mine, handle: "0x" as Hex });
      const base: Scene =
        s && s.outcome === undefined
          ? s
          : {
              key: last.key,
              square: squareName(last.to),
              attacker: hidden(iAttacked === true),
              defender: hidden(iAttacked === false),
              iAttacked,
              since: Date.now(),
            };
      return { ...base, outcome: last.outcome, decryptMs: Date.now() - base.since, sentence: sentence.text };
    });
  }, [game, me]);

  useEffect(() => {
    if (scene?.outcome === undefined) return;
    const t = setTimeout(() => setScene(null), SCENE_HOLD_MS);
    return () => clearTimeout(t);
  }, [scene?.outcome, scene?.key]);

  const fightRank = (from: number, to: number) => fightRanks.current.get(`${from}-${to}`);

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
    body = <GameOver game={game} me={me} fightRank={fightRank} />;
  } else {
    body = (
      <Battle
        game={game}
        fightRank={fightRank}
        me={me}
        ranks={ranks}
        working={auto.working}
        now={now}
        marks={
          game.status === Status.PendingFight
            ? [game.pendingFrom, game.pendingTo]
            : lastFight && scene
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
      {scene && <FightScene key={scene.key} scene={scene} />}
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
