import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConfig, usePublicClient, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import type { Address, Hex } from "viem";
import { hiddenRanksAbi as abi } from "../contract/abi";
import { CHAIN, GAME_ADDRESS, IS_LOCAL, POLL_MS } from "../network";
import { useFhe } from "../fhe/FheProvider";
import { lower } from "../fhe/types";
import { CANCELLED, prettyError } from "./errors";
import { Status } from "./rules";

export interface FightEvent {
  key: string; // unique per event
  from: number;
  to: number;
  outcome: number;
  attacker: 0 | 1 | null;
}

/** One line of the battle log: a quiet move, or an attack and (once decrypted) its outcome. */
export interface LogEntry {
  key: string;
  player: 0 | 1;
  from: number;
  to: number;
  attack: boolean;
  outcome?: number;
}

export interface GameView {
  id: bigint;
  players: readonly [Address, Address];
  status: Status;
  turn: 0 | 1;
  committed: readonly [boolean, boolean];
  provisionalWinner: number;
  winner: number;
  draw: boolean;
  turnDuration: number;
  deadline: number;
  pendingFrom: number;
  pendingTo: number;
  moveCount: number;
  owners: number[];
  rankHandles: Hex[];
  cheat: readonly [Hex, Hex];
  armyValid: readonly [Hex, Hex];
  firstMove: Hex; // encrypted coin flip: true = player 0 moves first
  firstPlayer: 0 | 1 | null; // from GameStarted, once the coin is revealed
  pendingOutcome: Hex;
  fights: FightEvent[];
  log: LogEntry[]; // oldest first
}

/** How far back to look for this game's events on Sepolia (~1.5h of blocks); everything locally. */
const LOG_WINDOW = 500n;

export function useGame(id: bigint | null) {
  const client = usePublicClient();
  return useQuery({
    queryKey: ["game", GAME_ADDRESS, id?.toString()],
    enabled: !!client && id !== null && !!GAME_ADDRESS,
    refetchInterval: POLL_MS,
    queryFn: async (): Promise<GameView | null> => {
      const c = client!;
      const base = { address: GAME_ADDRESS, abi } as const;
      const [g, owners, rankHandles, cheat, armyValid, firstMove, pendingOutcome, head] = await Promise.all([
        c.readContract({ ...base, functionName: "getGame", args: [id!] }),
        c.readContract({ ...base, functionName: "getBoard", args: [id!] }),
        c.readContract({ ...base, functionName: "getRankHandles", args: [id!] }),
        c.readContract({ ...base, functionName: "getCheatHandles", args: [id!] }),
        c.readContract({ ...base, functionName: "getArmyValidHandles", args: [id!] }),
        c.readContract({ ...base, functionName: "getFirstMoveHandle", args: [id!] }),
        c.readContract({ ...base, functionName: "getPendingOutcomeHandle", args: [id!] }),
        c.getBlockNumber({ cacheTime: 0 }), // viem caches the head; a stale one would hide the newest events
      ]);
      if (Number(g.status) === Status.None) return null;
      const range = {
        args: { gameId: id! },
        fromBlock: IS_LOCAL || head < LOG_WINDOW ? 0n : head - LOG_WINDOW,
        toBlock: "latest" as const,
      };
      const [moved, started, resolved, gameStarted] = await Promise.all([
        c.getContractEvents({ ...base, ...range, eventName: "Moved" }),
        c.getContractEvents({ ...base, ...range, eventName: "FightStarted" }),
        c.getContractEvents({ ...base, ...range, eventName: "FightResolved" }),
        c.getContractEvents({ ...base, ...range, eventName: "GameStarted" }),
      ]);
      const order = (l: { blockNumber: bigint; logIndex: number }) => Number(l.blockNumber) * 1e5 + l.logIndex;
      const attackTxs = new Set(started.map((l) => l.transactionHash));
      const log: LogEntry[] = moved.map((l) => ({
        key: `${l.blockNumber}-${l.logIndex}`,
        player: Number(l.args.player) as 0 | 1,
        from: Number(l.args.from),
        to: Number(l.args.to),
        attack: attackTxs.has(l.transactionHash),
      }));
      const fights: FightEvent[] = [];
      for (const r of [...resolved].sort((x, y) => order(x) - order(y))) {
        const from = Number(r.args.from);
        const to = Number(r.args.to);
        const entry = log.find((e) => e.attack && e.outcome === undefined && e.from === from && e.to === to);
        if (entry) entry.outcome = Number(r.args.outcome);
        fights.push({
          key: `${r.blockNumber}-${r.logIndex}`,
          from,
          to,
          outcome: Number(r.args.outcome),
          attacker: entry ? entry.player : null,
        });
      }
      return {
        id: id!,
        players: g.players,
        status: Number(g.status) as Status,
        turn: Number(g.turn) as 0 | 1,
        committed: g.committed,
        provisionalWinner: Number(g.provisionalWinner),
        winner: Number(g.winner),
        draw: g.draw,
        turnDuration: Number(g.turnDuration),
        deadline: Number(g.deadline),
        pendingFrom: Number(g.pendingFrom),
        pendingTo: Number(g.pendingTo),
        moveCount: Number(g.moveCount),
        owners: owners.map(Number),
        rankHandles: [...rankHandles],
        cheat,
        armyValid,
        firstMove,
        firstPlayer: gameStarted.length ? (Number(gameStarted[0].args.firstPlayer) as 0 | 1) : null,
        pendingOutcome,
        fights,
        log,
      };
    },
  });
}

type WriteName =
  | "createGame"
  | "joinGame"
  | "commitSetup"
  | "resolveSetup"
  | "move"
  | "resolve"
  | "reportIllegal"
  | "resign"
  | "claimTimeoutWin"
  | "cancel"
  | "settle";

/** Sends a HiddenRanks transaction and waits for it, then refreshes game state. */
export function useTx() {
  const config = useConfig();
  const queryClient = useQueryClient();
  const { writeContractAsync } = useWriteContract();
  const [pending, setPending] = useState<string | null>(null);
  const [stage, setStage] = useState<"wallet" | "mining" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(
    async (functionName: WriteName, args: readonly unknown[], opts: { quiet?: boolean } = {}) => {
      if (!opts.quiet) {
        setPending(functionName);
        setStage("wallet");
        setError(null);
      }
      try {
        const hash = await writeContractAsync({
          address: GAME_ADDRESS,
          abi,
          functionName,
          args,
          chainId: CHAIN.id,
        } as Parameters<typeof writeContractAsync>[0]);
        if (!opts.quiet) setStage("mining");
        const receipt = await waitForTransactionReceipt(config, { hash, chainId: CHAIN.id });
        if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
        await queryClient.invalidateQueries({ queryKey: ["game"] });
        return receipt;
      } catch (e) {
        if (!opts.quiet) setError(prettyError(e));
        throw e;
      } finally {
        if (!opts.quiet) {
          setPending(null);
          setStage(null);
        }
      }
    },
    [config, queryClient, writeContractAsync],
  );

  const stageText =
    stage === "wallet"
      ? IS_LOCAL
        ? "Sending transaction…"
        : "Waiting for your wallet…"
      : stage === "mining"
        ? IS_LOCAL
          ? "Mining…"
          : "Waiting for the Sepolia block…"
        : null;
  return { send, pending, stage: stageText, error, clearError: () => setError(null) };
}

/**
 * Decrypts the connected player's own pieces (user decryption). On Sepolia this needs one wallet signature
 * for the decryption permit, so it only starts after `unlock()` (a click). Locally it runs automatically.
 */
export function useMyRanks(game: GameView | null | undefined, me: 0 | 1 | null) {
  const { client } = useFhe();
  const [ranks, setRanks] = useState<Record<string, number>>({});
  const [unlocked, setUnlocked] = useState(IS_LOCAL);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);

  const mine = game && me !== null ? game.rankHandles.filter((h, sq) => game.owners[sq] === me + 1) : [];
  const missing = mine.filter((h) => ranks[lower(h)] === undefined);
  const missingKey = missing.join(",");

  useEffect(() => {
    if (!client || !unlocked || missing.length === 0 || busy.current) return;
    busy.current = true;
    client
      .userDecrypt(GAME_ADDRESS, missing)
      .then((res) => {
        setRanks((prev) => {
          const next = { ...prev };
          for (const [h, v] of Object.entries(res)) next[lower(h)] = Number(v);
          return next;
        });
        setError(null);
      })
      .catch((e) => {
        const msg = prettyError(e);
        setError(msg);
        // A declined permit asks again on the next click. Anything else (typically Zama's copy of the ACL lagging
        // a few blocks behind the commit: "not entitled to decrypt") is retried.
        if (msg === CANCELLED) setUnlocked(false);
        else setTimeout(() => setAttempt((n) => n + 1), IS_LOCAL ? 1000 : 4000);
      })
      .finally(() => {
        busy.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, unlocked, missingKey, attempt]);

  const rankAt = (sq: number): number | undefined =>
    game && me !== null && game.owners[sq] === me + 1 ? ranks[lower(game.rankHandles[sq])] : undefined;

  return { rankAt, unlocked, unlock: () => setUnlocked(true), decrypting: unlocked && missing.length > 0, error };
}

export interface AutoLog {
  label: string;
  ms: number;
}

/** What the automation is doing right now, for progress UI. */
export interface AutoWork {
  label: string;
  attempt: number; // 1-based
  since: number; // Date.now() when it started
}

/**
 * Keeps the game moving without either player having to click: publicly decrypts and submits
 * setup checks, fight outcomes and settlements, and reports the opponent if their public cheat flag turns true.
 * Whichever client gets there first wins the race; the others see the state change and stop.
 */
export function useAutomation(game: GameView | null | undefined, me: 0 | 1 | null) {
  const { client } = useFhe();
  const { send } = useTx();
  const done = useRef(new Set<string>());
  const current = useRef<string | null>(null); // the task the latest game state calls for
  const [log, setLog] = useState<AutoLog[]>([]);
  const [working, setWorking] = useState<AutoWork | null>(null);

  useEffect(() => {
    if (!client || !game || me === null) return;
    const opp = (1 - me) as 0 | 1;

    let task: {
      key: string;
      label: string;
      handles: Hex[];
      submit: (cleartexts: Hex, proof: Hex) => Promise<unknown>;
    } | null = null;
    const unique = (hs: readonly Hex[]) => [...new Set(hs.map(lower))] as Hex[];

    if (game.status === Status.SetupCheck) {
      task = {
        key: `setup:${game.armyValid.join()}`,
        label: "Waiting for Zama to decrypt the army check and the coin flip…",
        handles: [...unique(game.armyValid), lower(game.firstMove) as Hex], // the order resolveSetup expects
        submit: (c, p) => send("resolveSetup", [game.id, c, p], { quiet: true }),
      };
    } else if (game.status === Status.PendingFight) {
      task = {
        key: `fight:${game.pendingOutcome}`,
        label: "Waiting for Zama to decrypt the result…",
        handles: [game.pendingOutcome],
        submit: (c, p) => send("resolve", [game.id, c, p], { quiet: true }),
      };
    } else if (game.status === Status.PendingSettlement) {
      task = {
        key: `settle:${game.cheat.join()}`,
        label: "Waiting for Zama to decrypt both cheat flags…",
        handles: unique(game.cheat),
        submit: (c, p) => send("settle", [game.id, c, p], { quiet: true }),
      };
    } else if (game.status === Status.Active && game.moveCount > 0) {
      const h = game.cheat[opp];
      task = {
        key: `cheat:${opp}:${h}`,
        label: "Checking your opponent's last move…",
        handles: [h],
        submit: async () => undefined, // replaced below: only report when the flag is true
      };
    }
    current.current = task?.key ?? null;
    if (!task || done.current.has(task.key)) return;
    const t = task;
    done.current.add(t.key);
    const since = Date.now();
    setWorking({ label: t.label, attempt: 1, since });
    const started = performance.now();

    (async () => {
      // Nodes and the coprocessor can lag behind a mined tx: retry for a while.
      for (let attempt = 0; attempt < (IS_LOCAL ? 5 : 30); attempt++) {
        if (current.current !== t.key) return; // the game moved on (someone else submitted it)
        if (attempt > 0) setWorking({ label: t.label, attempt: attempt + 1, since });
        try {
          const res = await client.publicDecrypt(t.handles);
          const ms = Math.round(performance.now() - started);
          setLog((l) => [{ label: t.label, ms }, ...l].slice(0, 6));
          if (t.key.startsWith("cheat:")) {
            const v = res.clearValues[lower(t.handles[0])];
            if (v === true || v === 1n)
              await send("reportIllegal", [game.id, opp, res.abiEncodedClearValues, res.decryptionProof], {
                quiet: true,
              });
          } else {
            await t.submit(res.abiEncodedClearValues, res.decryptionProof);
          }
          return;
        } catch (e) {
          const msg = prettyError(e);
          // Someone else already submitted it, or our node lags (or Sepolia reorged): let the next poll decide.
          if (msg === "BadStatus") return void done.current.delete(t.key);
          await new Promise((r) => setTimeout(r, IS_LOCAL ? 500 : 2000));
        }
      }
      done.current.delete(t.key); // give up for now; next poll retries
    })().finally(() => setWorking(null));
  }, [client, game, me, send]);

  return { working, log };
}
