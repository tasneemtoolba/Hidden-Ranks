// Local smoke check for the mock FheClient against `npm run node:local` (repo root).
// Run: npx tsx scripts/smoke-local.ts
import { createPublicClient, createWalletClient, http, type Address, type Hex } from "viem";
import { hardhat } from "viem/chains";
import { createMockClient } from "../src/fhe/mockClient";
import { hiddenRanksAbi as abi } from "../src/contract/abi";

const RPC = "http://127.0.0.1:8545";
const GAME = "0x5FbDB2315678afecb367f032d93F642f64180aa3" as Address;
const A = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const B = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;

const pub = createPublicClient({ chain: hardhat, transport: http(RPC) });
const wallet = (account: Address) => createWalletClient({ account, chain: hardhat, transport: http(RPC) });

async function send(account: Address, functionName: string, args: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hash = await wallet(account).writeContract({ address: GAME, abi, functionName, args } as any);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${functionName} reverted`);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (functionName: string, args: unknown[]) =>
  pub.readContract({ address: GAME, abi, functionName, args } as any) as Promise<any>;

const army = [2, 10, 3, 1, 9, 6, 2, 11, 0, 11];
const sqA = [8, 9, 10, 11, 12, 13, 14, 15, 0, 1];
const sqB = sqA.map((s) => (7 - Math.floor(s / 8)) * 8 + (s % 8));

async function main() {
  let user: Address = A;
  const fhe = await createMockClient(RPC, () => user);

  await send(A, "createGame", [600]);
  const id = (await read("gameCount", [])) as bigint;
  await send(B, "joinGame", [id]);

  for (const [who, squares] of [
    [A, sqA],
    [B, sqB],
  ] as const) {
    const enc = await fhe.encryptU8(GAME, who, army);
    await send(who, "commitSetup", [id, enc.handles, enc.inputProof, squares]);
  }
  const [v0, v1] = (await read("getArmyValidHandles", [id])) as [Hex, Hex];
  const coin = (await read("getFirstMoveHandle", [id])) as Hex;
  const t0 = Date.now();
  const pd = await fhe.publicDecrypt([...new Set([v0, v1]), coin]);
  console.log("army valid + coin flip:", pd.clearValues, `(${Date.now() - t0} ms)`);
  await send(A, "resolveSetup", [id, pd.abiEncodedClearValues, pd.decryptionProof]);
  const first = Number((await read("getGame", [id])).turn);
  console.log("first move (encrypted coin flip): player", first);

  const handles = (await read("getRankHandles", [id])) as Hex[];
  user = A;
  console.log("A decrypts own Marshal:", await fhe.userDecrypt(GAME, [handles[9]]));
  try {
    await fhe.userDecrypt(GAME, [handles[49]]);
    throw new Error("A could decrypt B's piece!");
  } catch (e) {
    console.log("A decrypting B's piece is refused:", (e as Error).message.slice(0, 60));
  }

  if (first === 1) await send(B, "move", [id, 52, 44]); // B won the flip: a quiet opening move
  await send(A, "move", [id, 12, 20]); // quiet
  await send(B, "move", [id, 48, 8 + 8]); // scout runs 4 squares to row 2
  await send(A, "move", [id, 9, 17]); // marshal steps
  await send(B, "move", [id, 16, 17]); // scout attacks marshal
  const oh = (await read("getPendingOutcomeHandle", [id])) as Hex;
  const out = await fhe.publicDecrypt([oh]);
  console.log("fight outcome:", out.clearValues);
  await send(A, "resolve", [id, out.abiEncodedClearValues, out.decryptionProof]);
  const g = await read("getGame", [id]);
  console.log("status after resolve:", g.status, "turn:", g.turn);
  console.log("LOCAL SMOKE OK");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
