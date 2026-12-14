import { readFileSync, writeFileSync } from "node:fs";
import hre from "hardhat";
import type { ContractTransactionResponse, TransactionReceipt } from "ethers";

// Benchmark: `npm run bench`. One event per FHE operation is emitted by the FHEVM executor; we decode them to count operations.
const EXECUTOR_ARTIFACT = "node_modules/@fhevm/host-contracts/artifacts/contracts/FHEVMExecutor.sol/FHEVMExecutor.json";
// From @fhevm/host-contracts HCULimit.sol (same values on Sepolia and mainnet at the time of writing).
const MAX_HCU_PER_TX = 20_000_000;
const MAX_HCU_DEPTH_PER_TX = 5_000_000;

interface Row {
  action: string;
  gas: bigint;
  ops: number;
  breakdown: string;
  hcu: number;
  depth: number;
}

/** Mirrors test/HiddenRanks.ts: player 0's default army on rows 0-1; player 1's is mirrored. */
const ARMY: [number, number][] = [
  [8, 2],
  [9, 10],
  [10, 3],
  [11, 1],
  [12, 9],
  [13, 6],
  [14, 2],
  [15, 11],
  [0, 0],
  [1, 11],
];
const mirror = (sq: number) => (7 - Math.floor(sq / 8)) * 8 + (sq % 8);

async function run(): Promise<Row[]> {
  const { ethers, fhevm } = hre;
  if (!fhevm.isMock) throw new Error("Run on the in-process hardhat network (FHEVM mock): npx hardhat bench");
  const executorAbi = JSON.parse(readFileSync(EXECUTOR_ARTIFACT, "utf8")).abi;
  const executor = new ethers.Interface(executorAbi);

  const [, alice, bob, carol] = await ethers.getSigners();
  const game = await (await ethers.getContractFactory("HiddenRanks")).deploy();
  const harness = await (await ethers.getContractFactory("HiddenRanksHarness")).deploy();
  const addr = await game.getAddress();
  const rows: Row[] = [];

  const measure = async (action: string, p: Promise<ContractTransactionResponse>) => {
    const receipt = (await (await p).wait()) as TransactionReceipt;
    const counts = new Map<string, number>();
    for (const log of receipt.logs) {
      const parsed = (() => {
        try {
          return executor.parseLog(log);
        } catch {
          return null;
        }
      })();
      if (parsed) counts.set(parsed.name, (counts.get(parsed.name) ?? 0) + 1);
    }
    const ops = [...counts.values()].reduce((a, b) => a + b, 0);
    const breakdown = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k.replace(/^Fhe/, "")}×${v}`)
      .join(", ");
    const hcu = fhevm.computeTransactionHCU(receipt);
    rows.push({ action, gas: receipt.gasUsed, ops, breakdown, hcu: hcu.globalHCU, depth: hcu.maxHCUDepth });
    return receipt;
  };

  let id = 1n;
  const commit = async (who: typeof alice, squares: number[]) => {
    const input = fhevm.createEncryptedInput(addr, who.address);
    for (const [, rank] of ARMY) input.add8(rank);
    const enc = await input.encrypt();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return game.connect(who).commitSetup(id, enc.handles as any, enc.inputProof, squares as any);
  };
  const publicProof = async (handles: string[]) => {
    const r = await fhevm.publicDecrypt([...new Set(handles)]);
    return [r.abiEncodedClearValues, r.decryptionProof] as const;
  };

  await measure("createGame", game.connect(alice).createGame(600));
  await measure("joinGame (incl. encrypted coin flip)", game.connect(bob).joinGame(1));
  await measure(
    "commitSetup (10 encrypted ranks + army check)",
    commit(
      alice,
      ARMY.map(([sq]) => sq),
    ),
  );
  await commit(
    bob,
    ARMY.map(([sq]) => mirror(sq)),
  );
  const setupHandles = async () => [...(await game.getArmyValidHandles(id)), await game.getFirstMoveHandle(id)];
  await measure(
    "resolveSetup (verify KMS proof, 2 armies + coin)",
    game.resolveSetup(id, ...(await publicProof(await setupHandles()))),
  );
  // The script below assumes player 0 moves first: replay setup (unmeasured) until the coin says so.
  while (Number((await game.getGame(id)).turn) !== 0) {
    await game.connect(alice).createGame(600);
    id = await game.gameCount();
    await game.connect(bob).joinGame(id);
    await commit(
      alice,
      ARMY.map(([sq]) => sq),
    );
    await commit(
      bob,
      ARMY.map(([sq]) => mirror(sq)),
    );
    await game.resolveSetup(id, ...(await publicProof(await setupHandles())));
  }

  await measure("move: quiet, 1 square", game.connect(alice).move(id, 12, 20));
  await measure("move: quiet, Scout 4 squares", game.connect(bob).move(id, 48, 16));
  await game.connect(alice).move(id, 9, 17);
  await measure("move: attack (legality + _fight)", game.connect(bob).move(id, 16, 17));
  const outcome = await game.getPendingOutcomeHandle(id);
  await measure("resolve fight (verify KMS proof)", game.connect(carol).resolve(id, ...(await publicProof([outcome]))));

  await measure("resign", game.connect(alice).resign(id));
  const [c0, c1] = await game.getCheatHandles(id);
  await measure("settle (verify both cheat flags)", game.connect(carol).settle(id, ...(await publicProof([c0, c1]))));

  // _fight alone, through the test harness (includes importing the two encrypted inputs).
  const hAddr = await harness.getAddress();
  const enc = await fhevm.createEncryptedInput(hAddr, alice.address).add8(1).add8(10).encrypt();
  await measure(
    "_fight only (harness, incl. 2 input imports)",
    harness.connect(alice).fight(enc.handles[0], enc.handles[1], enc.inputProof),
  );
  return rows;
}

function toMarkdown(rows: Row[]): string {
  const pct = (v: number, max: number) => `${((100 * v) / max).toFixed(1)}%`;
  const lines = [
    "| Action | Gas | FHE ops | HCU | HCU depth | % of tx HCU limit | Operations |",
    "|---|---:|---:|---:|---:|---:|---|",
    ...rows.map(
      (r) =>
        `| ${r.action} | ${r.gas.toLocaleString("en-US")} | ${r.ops} | ${r.hcu.toLocaleString("en-US")} | ${r.depth.toLocaleString(
          "en-US",
        )} | ${r.hcu ? pct(r.hcu, MAX_HCU_PER_TX) : "–"} | ${r.breakdown || "–"} |`,
    ),
  ];
  return lines.join("\n");
}

// Runs only with BENCH=1 (npm run bench), so the normal test suite stays fast.
describe("benchmarks", function () {
  before(function () {
    if (!process.env.BENCH || !hre.fhevm.isMock) this.skip();
  });

  it("measures gas, FHE ops and HCU per action and updates docs/benchmarks.md", async function () {
    const out = "docs/benchmarks.md";
    const rows = await run();
    const table = toMarkdown(rows);
    console.log(table);
    const doc = readFileSync(out, "utf8");
    const start = "<!-- BENCH:START -->";
    const end = "<!-- BENCH:END -->";
    const limits = `Limits per transaction: ${MAX_HCU_PER_TX.toLocaleString("en-US")} HCU, ${MAX_HCU_DEPTH_PER_TX.toLocaleString("en-US")} HCU depth.`;
    writeFileSync(
      out,
      doc.replace(new RegExp(`${start}[\\s\\S]*${end}`), `${start}\n\n${table}\n\n${limits}\n\n${end}`),
    );
  });
});
