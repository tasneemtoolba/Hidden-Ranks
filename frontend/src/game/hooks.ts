import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConfig, usePublicClient, useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { BaseError, ContractFunctionRevertedError, type Address, type Hex } from "viem";
import { hiddenRanksAbi as abi } from "../contract/abi";
import { CHAIN, GAME_ADDRESS, IS_LOCAL, POLL_MS } from "../network";
import { useFhe } from "../fhe/FheProvider";
import { lower } from "../fhe/types";
import { Status } from "./rules";

export interface FightEvent {
  key: string; // unique per event
  from: number;
  to: number;
  outcome: number;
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
  pendingOutcome: Hex;
  fights: FightEvent[];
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
      const [g, owners, rankHandles, cheat, armyValid, pendingOutcome, head] = await Promise.all([
        c.readContract({ ...base, functionName: "getGame", args: [id!] }),
        c.readContract({ ...base, functionName: "getBoard", args: [id!] }),
        c.readContract({ ...base, functionName: "getRankHandles", args: [id!] }),
        c.readContract({ ...base, functionName: "getCheatHandles", args: [id!] }),
        c.readContract({ ...base, functionName: "getArmyValidHandles", args: [id!] }),
        c.readContract({ ...base, functionName: "getPendingOutcomeHandle", args: [id!] }),
        c.getBlockNumber(),
      ]);
      if (Number(g.status) === Status.None) return null;
      const logs = await c.getContractEvents({
        ...base,
        eventName: "FightResolved",
        args: { gameId: id! },
        fromBlock: IS_LOCAL || head < LOG_WINDOW ? 0n : head - LOG_WINDOW,
        toBlock: head,
      });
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
        pendingOutcome,
        fights: logs.map((l) => ({
          key: `${l.blockNumber}-${l.logIndex}`,
          from: Number(l.args.from),
          to: Number(l.args.to),
          outcome: Number(l.args.outcome),
        })),
      };
    },
  });
}

/** Turns viem/wagmi errors into one readable line (custom error name when the contract reverted). */
export function prettyError(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((err) => err instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) return revert.data.errorName;
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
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
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(
    async (functionName: WriteName, args: readonly unknown[], opts: { quiet?: boolean } = {}) => {
      if (!opts.quiet) {
        setPending(functionName);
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
        const receipt = await waitForTransactionReceipt(config, { hash, chainId: CHAIN.id });
        if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
        await queryClient.invalidateQueries({ queryKey: ["game"] });
        return receipt;
      } catch (e) {
        if (!opts.quiet) setError(prettyError(e));
        throw e;
      } finally {
        if (!opts.quiet) setPending(null);
      }
    },
    [config, queryClient, writeContractAsync],
  );

  return { send, pending, error, clearError: () => setError(null) };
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
      .catch((e) => setError(prettyError(e)))
      .finally(() => {
        busy.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, unlocked, missingKey]);

  const rankAt = (sq: number): number | undefined =>
    game && me !== null && game.owners[sq] === me + 1 ? ranks[lower(game.rankHandles[sq])] : undefined;

  return { rankAt, unlocked, unlock: () => setUnlocked(true), decrypting: unlocked && missing.length > 0, error };
}

export interface AutoLog {
  label: string;
  ms: number;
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
  const [log, setLog] = useState<AutoLog[]>([]);
  const [working, setWorking] = useState<string | null>(null);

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
        label: "Verifying both armies",
        handles: unique(game.armyValid),
        submit: (c, p) => send("resolveSetup", [game.id, c, p], { quiet: true }),
      };
    } else if (game.status === Status.PendingFight) {
      task = {
        key: `fight:${game.pendingOutcome}`,
        label: "Decrypting fight outcome",
        handles: [game.pendingOutcome],
        submit: (c, p) => send("resolve", [game.id, c, p], { quiet: true }),
      };
    } else if (game.status === Status.PendingSettlement) {
      task = {
        key: `settle:${game.cheat.join()}`,
        label: "Checking both cheat flags before settling",
        handles: unique(game.cheat),
        submit: (c, p) => send("settle", [game.id, c, p], { quiet: true }),
      };
    } else if (game.status === Status.Active && game.moveCount > 0) {
      const h = game.cheat[opp];
      task = {
        key: `cheat:${opp}:${h}`,
        label: "Checking opponent's move legality",
        handles: [h],
        submit: async () => undefined, // replaced below: only report when the flag is true
      };
    }
    if (!task || done.current.has(task.key)) return;
    const t = task;
    done.current.add(t.key);
    setWorking(t.label);
    const started = performance.now();

    (async () => {
      // Nodes and the coprocessor can lag behind a mined tx: retry for a while.
      for (let attempt = 0; attempt < (IS_LOCAL ? 5 : 30); attempt++) {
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
          if (msg === "BadStatus") return; // someone else already submitted it
          await new Promise((r) => setTimeout(r, IS_LOCAL ? 500 : 2000));
        }
      }
      done.current.delete(t.key); // give up for now; next poll retries
    })().finally(() => setWorking(null));
  }, [client, game, me, send]);

  return { working, log };
}
