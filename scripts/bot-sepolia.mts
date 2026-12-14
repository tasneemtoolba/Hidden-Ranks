/**
 * A bot opponent on Sepolia, so a human can play a full game from the browser.
 *
 *   npm run bot:sepolia
 *
 * The bot (PRIVATE_KEY_2) creates a game and prints its join link. Once you join from the site, it deploys a
 * random encrypted army and plays: it attacks when it can (with its strongest piece), otherwise makes a
 * random legal move, preferring to advance. It also submits the decryption results (setup check, fights,
 * settlement), like the site does. It only prints squares, never its ranks.
 *
 * Env: BOT_TURN_SECONDS (turn clock, default 1800), BOT_GAME (resume an existing game instead of creating one).
 */
import { Contract, isError } from "ethers";
import { ADDRESS, deployment, publicDecrypt, sdkFor, sendTx, sleep, wallet } from "./lib/sepolia.mts";
import { OUTCOME_TEXT, Status, legalTargets, randomLayout, row, squareName } from "../frontend/src/game/rules.ts";

const SITE = "https://hidden-ranks.vercel.app";
const ME = 0; // the bot creates the game, so it is player 0 (rows 1-2)
const key = process.env.PRIVATE_KEY_2;
if (!key) throw new Error("Set PRIVATE_KEY_2 in .env (the bot's wallet)");

const bot = wallet(key);
const sdk = sdkFor(bot);
const game = new Contract(ADDRESS, deployment.abi, bot);
const say = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${msg}`);
const retrying = (attempt: number, why: string) => attempt % 10 === 1 && say(`  …retrying (${why})`);

/** Submits a decryption result; someone else (the site) may have been faster, which is fine. */
async function submit(what: string, send: Parameters<typeof sendTx>[0]) {
  try {
    const r = await sendTx(send, retrying);
    say(`  ${what}: tx ${r.hash}`);
  } catch (e) {
    if (isError(e, "CALL_EXCEPTION") && e.revert?.name === "BadStatus")
      return say(`  ${what}: already done by the site`);
    throw e;
  }
}

/** The bot's own ranks, by handle (a handle travels with its piece). Decrypted once, with an EIP-712 permit. */
const ranks = new Map<string, number>();
async function knowRanks(handles: string[]) {
  const missing = handles.filter((h) => !ranks.has(h.toLowerCase()));
  if (!missing.length) return;
  const res = await sdk.decryption.decryptValues(
    missing.map((h) => ({ encryptedValue: h as `0x${string}`, contractAddress: ADDRESS })),
  );
  for (const [h, v] of Object.entries(res)) ranks.set(h.toLowerCase(), Number(v));
}

const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

async function play(id: bigint) {
  const owners: number[] = (await game.getBoard(id)).map(Number);
  const handles: string[] = await game.getRankHandles(id);
  const mine = owners.flatMap((o, sq) => (o === ME + 1 ? [sq] : []));
  await knowRanks(mine.map((sq) => handles[sq]));
  const rankAt = (sq: number) => ranks.get(handles[sq].toLowerCase());

  const moves = mine.flatMap((from) => legalTargets(owners, from, ME, rankAt(from)).map((to) => ({ from, to })));
  const attacks = moves.filter((m) => owners[m.to] !== 0);
  let choice;
  if (attacks.length) {
    const best = Math.max(...attacks.map((m) => rankAt(m.from)!));
    choice = pick(attacks.filter((m) => rankAt(m.from) === best));
  } else {
    const forward = moves.filter((m) => row(m.to) > row(m.from));
    choice = pick(forward.length && Math.random() < 0.75 ? forward : moves);
  }
  if (!choice) return say("No legal move left: waiting for the clock to run out.");

  const attack = owners[choice.to] !== 0;
  say(`Bot ${attack ? "attacks" : "moves"} ${squareName(choice.from)} → ${squareName(choice.to)}`);
  const r = await sendTx(() => game.move(id, choice.from, choice.to), retrying);
  say(`  tx ${r.hash}`);
}

async function main() {
  let id: bigint;
  if (process.env.BOT_GAME) {
    id = BigInt(process.env.BOT_GAME);
  } else {
    const turn = Number(process.env.BOT_TURN_SECONDS ?? 1800);
    const r = await sendTx(() => game.createGame(turn));
    id = game.interface.parseLog(r.logs.find((l) => l.address.toLowerCase() === ADDRESS.toLowerCase())!)!.args.gameId;
  }
  console.log(`\nBot ${bot.address} · game #${id}\n\n  Join: ${SITE}/#/game/${id}\n  (or Join by ID: ${id})\n`);

  // Each on-chain step runs once per state; a failure (RPC hiccup, …) is logged and retried on the next poll.
  const done = new Set<string>();
  const once = async (key: string, action: () => Promise<unknown>) => {
    if (done.has(key)) return;
    done.add(key);
    await action().catch((e) => {
      done.delete(key);
      say(`  error: ${e instanceof Error ? e.message.slice(0, 160) : String(e)} (will retry)`);
    });
  };

  let lastStatus = -1;
  for (;;) {
    const g = await game.getGame(id);
    const status = Number(g.status);
    if (status !== lastStatus) say(`— ${Status[status]}`);
    lastStatus = status;
    const n = Number(g.moveCount);

    if (status === Status.Setup && !g.committed[ME]) {
      await once("commit", async () => {
        say(`${g.players[1]} joined. Deploying a random army…`);
        const layout = [...randomLayout(ME).entries()];
        const enc = await sdk.encrypt({
          values: layout.map(([, r]) => ({ type: "euint8" as const, value: BigInt(r) })),
          contractAddress: ADDRESS,
          userAddress: bot.address as `0x${string}`,
        });
        const squares = layout.map(([sq]) => sq);
        const r = await sendTx(() => game.commitSetup(id, enc.encryptedValues, enc.inputProof, squares), retrying);
        say(`  army encrypted and committed: tx ${r.hash}`);
      });
    } else if (status === Status.SetupCheck) {
      await once("setup", async () => {
        say("Zama decrypts both armies' validity and the first-move coin flip…");
        const [v0, v1] = await game.getArmyValidHandles(id);
        const res = await publicDecrypt(sdk, [v0, v1, await game.getFirstMoveHandle(id)], retrying);
        await submit("setup check", () => game.resolveSetup(id, res.abiEncodedClearValues, res.decryptionProof));
      });
    } else if (status === Status.Active) {
      if (Number(g.turn) === ME) await once(`move:${n}`, () => play(id));
      else await once(`wait:${n}`, async () => say("Your move (in the browser)."));
    } else if (status === Status.PendingFight) {
      await once(`fight:${n}`, async () => {
        say(`Fight at ${squareName(Number(g.pendingTo))}: Zama decrypts only the outcome…`);
        const res = await publicDecrypt(sdk, [await game.getPendingOutcomeHandle(id)], retrying);
        say(`  ${OUTCOME_TEXT[Number(Object.values(res.clearValues)[0])]}`);
        await submit("fight result", () => game.resolve(id, res.abiEncodedClearValues, res.decryptionProof));
      });
    } else if (status === Status.PendingSettlement) {
      await once("settle", async () => {
        say("Game decided: Zama decrypts both cheat flags for settlement…");
        const [c0, c1] = await game.getCheatHandles(id);
        const res = await publicDecrypt(sdk, [c0, c1], retrying);
        await submit("settlement", () => game.settle(id, res.abiEncodedClearValues, res.decryptionProof));
      });
    } else if (status === Status.Finished) {
      const result = g.draw ? "Draw." : Number(g.winner) === ME ? "The bot wins." : "You win!";
      return console.log(`\n${result}  ${SITE}/#/game/${id}`);
    }
    await sleep(4000);
  }
}

main().then(
  () => process.exit(0), // the relayer SDK keeps handles open
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
