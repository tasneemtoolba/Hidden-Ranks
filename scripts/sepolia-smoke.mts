/**
 * Sepolia smoke test: one short game between two wallets, through @zama-fhe/sdk
 * (the same SDK the frontend uses), against the deployed HiddenRanks.
 *
 *   npx hardhat deploy --network sepolia          # writes deployments/sepolia/HiddenRanks.json
 *   npx tsx scripts/sepolia-smoke.mts              # plays: setup x2, setup check, quiet move, fight, resolve
 *
 * Players: PRIVATE_KEY and PRIVATE_KEY_2, or else accounts 0 and 1 of MNEMONIC (from .env, never printed).
 * Without a second player it exits without playing. Prints gas per tx and FHE latencies, and writes them
 * to deployments/sepolia/smoke-test.json.
 */
import { writeFileSync } from "node:fs";
import { Contract, HDNodeWallet, Mnemonic, type BaseWallet, type ContractTransactionResponse } from "ethers";
import type { ZamaSDK } from "@zama-fhe/sdk";
import { ADDRESS, deployment, provider, publicDecrypt, sdkFor, sendTx, wallet } from "./lib/sepolia.mts";

type Row = { step: string; gas?: bigint; ms?: number; note?: string };
const rows: Row[] = [];
const issues: string[] = [];
const t = () => performance.now();
const log = (r: Row) => {
  rows.push(r);
  console.log(
    `${r.step.padEnd(44)} ${r.gas !== undefined ? `gas ${r.gas.toString().padStart(9)}` : "".padEnd(13)} ${
      r.ms !== undefined ? `${(r.ms / 1000).toFixed(1).padStart(6)} s` : ""
    } ${r.note ?? ""}`,
  );
};

async function tx(step: string, send: () => Promise<ContractTransactionResponse>) {
  const start = t();
  const receipt = await sendTx(send, (attempt, why) => issues.push(`${step}: attempt ${attempt} ${why}, retrying`));
  log({ step, gas: receipt.gasUsed, ms: t() - start, note: receipt.hash });
  return receipt;
}

async function decrypt(sdk: ZamaSDK, step: string, handles: string[]) {
  const start = t();
  const res = await publicDecrypt(sdk, handles, (attempt, why) => {
    if (attempt === 1 || attempt % 10 === 0) issues.push(`${step}: attempt ${attempt}: ${why}`);
  });
  log({ step, ms: t() - start, note: `${res.attempts} attempt(s)` });
  return res;
}

/** The two players: PRIVATE_KEY + PRIVATE_KEY_2, or accounts 0 and 1 of MNEMONIC. */
function players(): [BaseWallet, BaseWallet] | null {
  const { PRIVATE_KEY, PRIVATE_KEY_2, MNEMONIC } = process.env;
  if (PRIVATE_KEY) {
    return PRIVATE_KEY_2 ? [wallet(PRIVATE_KEY), wallet(PRIVATE_KEY_2)] : null;
  }
  if (!MNEMONIC) return null;
  const mnemonic = Mnemonic.fromPhrase(MNEMONIC);
  const at = (i: number) => HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/0'/0/${i}`).connect(provider);
  return [at(0), at(1)];
}

async function main() {
  const wallets = players();
  if (!wallets) {
    console.log("No second player (PRIVATE_KEY_2 or MNEMONIC) in .env: smoke game skipped.");
    return;
  }
  const [walletA, walletB] = wallets;
  console.log(`HiddenRanks ${ADDRESS}\nplayer A ${walletA.address}\nplayer B ${walletB.address}\n`);

  const sdkA = sdkFor(walletA);
  const sdkB = sdkFor(walletB);
  const A = new Contract(ADDRESS, deployment.abi, walletA);
  const B = new Contract(ADDRESS, deployment.abi, walletB);

  // Lobby
  await tx("createGame (A)", () => A.createGame(600));
  const id: bigint = await A.gameCount();
  await tx("joinGame (B)", () => B.joinGame(id));
  console.log(`game #${id}`);

  // Setup: same army for both, mirrored.
  const ranks = [2, 10, 3, 1, 9, 6, 2, 11, 0, 11];
  const sqA = [8, 9, 10, 11, 12, 13, 14, 15, 0, 1];
  const sqB = sqA.map((s) => (7 - Math.floor(s / 8)) * 8 + (s % 8));
  for (const [name, sdk, wallet, contract, squares] of [
    ["A", sdkA, walletA, A, sqA],
    ["B", sdkB, walletB, B, sqB],
  ] as const) {
    const start = t();
    const enc = await sdk.encrypt({
      values: ranks.map((r) => ({ type: "euint8" as const, value: BigInt(r) })),
      contractAddress: ADDRESS as `0x${string}`,
      userAddress: wallet.address as `0x${string}`,
    });
    log({ step: `encrypt 10 ranks (${name}, SDK node relayer)`, ms: t() - start });
    await tx(`commitSetup (${name})`, () => contract.commitSetup(id, enc.encryptedValues, enc.inputProof, squares));
  }

  // Setup check: one public decryption of both army-validity flags and the first-move coin flip.
  const [v0, v1] = await A.getArmyValidHandles(id);
  const coin: string = await A.getFirstMoveHandle(id);
  const valid = await decrypt(sdkA, "publicDecrypt army flags + coin flip", [v0, v1, coin]);
  await tx("resolveSetup", () => A.resolveSetup(id, valid.abiEncodedClearValues, valid.decryptionProof));
  const first = Number((await A.getGame(id)).turn);
  console.log(`first move (encrypted coin flip): player ${first === 0 ? "A" : "B"}`);

  // User decryption of one of A's own pieces (EIP-712 permit signed by A's wallet).
  const handles: string[] = await A.getRankHandles(id);
  {
    const start = t();
    const res = await sdkA.decryption.decryptValues([
      { encryptedValue: handles[9] as `0x${string}`, contractAddress: ADDRESS as `0x${string}` },
    ]);
    const v = Object.values(res)[0];
    log({ step: "userDecrypt own Marshal (A)", ms: t() - start, note: `= ${String(v)} (expect 10)` });
  }

  // One quiet move by whoever won the coin flip, then the other side's Scout charges down the a-file
  // into the enemy Scout (both die).
  if (first === 0) {
    await tx("move quiet: A General e2-e3", () => A.move(id, 12, 20));
    const [c0] = await A.getCheatHandles(id);
    await decrypt(sdkB, "publicDecrypt A's cheat flag", [c0]);
    await tx("move attack: B Scout a7xa2", () => B.move(id, 48, 8));
  } else {
    await tx("move quiet: B General e7-e6", () => B.move(id, 52, 44));
    const [, c1] = await A.getCheatHandles(id);
    await decrypt(sdkA, "publicDecrypt B's cheat flag", [c1]);
    await tx("move attack: A Scout a2xa7", () => A.move(id, 8, 48));
  }
  const outcomeHandle: string = await A.getPendingOutcomeHandle(id);
  const out = await decrypt(sdkA, "publicDecrypt fight outcome", [outcomeHandle]);
  const outcome = Object.values(out.clearValues)[0];
  await tx("resolve fight", () => A.resolve(id, out.abiEncodedClearValues, out.decryptionProof));
  const g = await A.getGame(id);
  console.log(
    `\nfight outcome = ${String(outcome)} (2 = both die); status = ${g.status} (4 = Active), turn = ${g.turn}`,
  );

  writeFileSync(
    "deployments/sepolia/smoke-test.json",
    JSON.stringify(
      {
        date: new Date().toISOString(),
        address: ADDRESS,
        gameId: id.toString(),
        sdk: "@zama-fhe/sdk 3.9.2 (node relayer)",
        rows: rows.map((r) => ({ ...r, gas: r.gas?.toString(), ms: r.ms && Math.round(r.ms) })),
        issues,
      },
      null,
      2,
    ),
  );
  if (issues.length) console.log("\nretried errors:\n" + issues.join("\n"));
  console.log("\nSEPOLIA SMOKE OK");
  sdkA.dispose?.();
  sdkB.dispose?.();
}

// The relayer SDK keeps handles open, so exit explicitly either way.
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    if (issues.length) console.error("\nretried errors:\n" + issues.join("\n"));
    process.exit(1);
  },
);
