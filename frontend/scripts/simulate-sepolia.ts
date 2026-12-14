/**
 * A full Hidden Ranks game between two wallets, played through the real UI in two visible browser windows,
 * recorded as video. Run from the repo root: `npm run simulate:sepolia`.
 *
 * Wallets: PRIVATE_KEY (player 1, creates) and PRIVATE_KEY_2 (player 2, joins), from the root .env.
 * The keys never enter the page: each window gets a minimal EIP-1193 provider (`window.ethereum`, also
 * announced via EIP-6963) whose requests are forwarded to this Node process, which signs with ethers.
 * Nothing is added to the app itself, so the production build is exactly what users get.
 *
 * Env: SIM_URL (default https://hidden-ranks.vercel.app), PACE_MS (default 1500), HEADLESS=1,
 *      SIM_LOCAL=1 (dry run against `npm run dev:local` + the local node, with its built-in local wallets),
 *      SIM_CHECK=1 (only open both windows and connect the wallets: no transactions),
 *      SIM_SHOTS=<dir> (also save screenshots of the key moments).
 * Output: docs/demo/player1.webm, docs/demo/player2.webm and (Sepolia) docs/demo/sepolia-game.json: steps, txs, gas.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { Interface, JsonRpcProvider, NonceManager, Wallet, getBytes, type TransactionRequest } from "ethers";
import { hiddenRanksAbi } from "../src/contract/abi";

const LOCAL = process.env.SIM_LOCAL === "1";
const CHECK = process.env.SIM_CHECK === "1";
const SHOTS = process.env.SIM_SHOTS; // a folder: screenshots of key moments (for the README)
const URL = process.env.SIM_URL || (LOCAL ? "http://localhost:5173" : "https://hidden-ranks.vercel.app");
const RPC = LOCAL
  ? "http://127.0.0.1:8545"
  : process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const CHAIN_ID = LOCAL ? 31337 : 11155111;
const PACE = Number(process.env.PACE_MS ?? 1500);
const OUT = "../docs/demo";
const WAIT = LOCAL ? 60_000 : 6 * 60_000; // longest wait for one on-chain step (Zama decryption included)
const [W, H] = [756, 900]; // two windows side by side on a 1512-pt-wide screen

const abi = new Interface(hiddenRanksAbi);
const scan = (hash: string) => (LOCAL ? hash : `https://sepolia.etherscan.io/tx/${hash}`);
const since = (t0: number) => `${((Date.now() - t0) / 1000).toFixed(1)} s`;

interface Tx {
  player: string;
  step: string;
  fn: string;
  hash: string;
  gas?: string;
}
interface Step {
  player: string;
  step: string;
  seconds: number;
}
const txs: Tx[] = [];
const steps: Step[] = [];

class Player {
  page!: Page;
  browser!: Browser;
  step = "connect";

  constructor(
    readonly name: string,
    readonly index: 0 | 1,
    readonly key: string | undefined,
  ) {}

  log(msg: string) {
    console.log(`${new Date().toISOString().slice(11, 19)}  [${this.name}] ${msg}`);
  }

  /** JSON-RPC handler for the page's injected provider. Signs locally; everything else goes to the RPC. */
  private async rpc(signer: NonceManager, wallet: Wallet, method: string, params: unknown[]): Promise<unknown> {
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [wallet.address];
      case "eth_chainId":
        return `0x${CHAIN_ID.toString(16)}`;
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain":
        return null;
      case "wallet_requestPermissions":
      case "wallet_getPermissions":
        return [{ parentCapability: "eth_accounts" }];
      case "personal_sign":
        return wallet.signMessage(getBytes(params[0] as string));
      case "eth_signTypedData_v4": {
        const td = typeof params[1] === "string" ? JSON.parse(params[1]) : params[1];
        const { EIP712Domain: _, ...types } = td.types;
        this.log(`signs ${td.primaryType} (EIP-712)`);
        return wallet.signTypedData(td.domain, types, td.message);
      }
      case "eth_sendTransaction": {
        const t = params[0] as { to: string; data: string; value?: string; gas?: string };
        const req: TransactionRequest = { to: t.to, data: t.data, value: t.value, gasLimit: t.gas };
        const sent = await signer.sendTransaction(req).catch((e) => {
          signer.reset(); // the nonce was not used
          throw e;
        });
        const fn = abi.parseTransaction({ data: t.data })?.name ?? "?";
        txs.push({ player: this.name, step: this.step, fn, hash: sent.hash });
        this.log(`tx ${fn.padEnd(13)} ${scan(sent.hash)}`);
        return sent.hash;
      }
      default: {
        // Raw pass-through keeps JSON-RPC errors (and revert data) intact for viem in the page.
        const res = await fetch(RPC, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        }).then((r) => r.json());
        if (res.error) throw Object.assign(new Error(res.error.message), res.error);
        return res.result;
      }
    }
  }

  async open() {
    this.browser = await chromium.launch({
      headless: process.env.HEADLESS === "1",
      args: [`--window-position=${this.index * W},0`, `--window-size=${W},${H}`],
    });
    const context = await this.browser.newContext({
      viewport: { width: W, height: H - 90 },
      recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H - 90 } },
    });
    this.page = await context.newPage();
    if (!LOCAL) {
      const provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
      const wallet = new Wallet(this.key!.replace(/^(0x)?/, "0x"), provider);
      const signer = new NonceManager(wallet);
      await this.page.exposeFunction("__simRpc", async (method: string, params: unknown[]) => {
        try {
          return { result: await this.rpc(signer, wallet, method, params ?? []) };
        } catch (e) {
          // Shape errors like a wallet does: numeric codes, and a revert as code 3 with its data, so viem in the
          // page can decode the contract's custom error (e.g. BadStatus).
          const err = e as { code?: unknown; message?: string; data?: unknown; info?: { error?: { data?: unknown } } };
          const data = err.data ?? err.info?.error?.data;
          const code = typeof err.code === "number" ? err.code : data ? 3 : -32603;
          return { error: { code, message: data ? "execution reverted" : err.message, data } };
        }
      });
      await this.page.addInitScript(injectProvider, `Sim player ${this.index + 1}`);
    }
    await this.page.goto(URL);
    await this.pause();
  }

  pause(ms = PACE) {
    return this.page.waitForTimeout(ms);
  }

  async connect() {
    this.step = "connect wallet";
    const connectBtn = this.page.getByRole("button", { name: "Connect Wallet" }).first();
    const ready = this.page.getByRole("button", { name: "Create game" });
    await expect(connectBtn.or(ready).first()).toBeVisible({ timeout: 30_000 });
    // An injected wallet that already exposes its account is reconnected by wagmi without a click.
    if (await connectBtn.isVisible()) {
      await connectBtn.click();
      await this.pause(800);
      await this.page
        .getByText(LOCAL ? `Local player ${this.index + 1}` : `Sim player ${this.index + 1}`)
        .first()
        .click();
    }
    await expect(ready).toBeVisible({ timeout: 30_000 });
    this.log("connected");
    await this.pause();
  }

  /** Runs one named step, timing it until `until` holds, and records it. */
  async run(step: string, action: () => Promise<void>, until?: () => Promise<void>) {
    this.step = step;
    this.log(`▶ ${step}`);
    const t0 = Date.now();
    await action();
    if (until) await until();
    steps.push({ player: this.name, step, seconds: Math.round((Date.now() - t0) / 100) / 10 });
    this.log(`✓ ${step} (${since(t0)})`);
    await this.pause();
  }

  /** A narration banner at the bottom of the window (injected for the video; not part of the app). */
  caption(text: string) {
    return this.page.evaluate((t) => {
      let el = document.getElementById("sim-caption");
      if (!el) {
        el = document.createElement("div");
        el.id = "sim-caption";
        el.style.cssText =
          "position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:100;max-width:92%;" +
          "padding:10px 18px;border-radius:14px;background:rgba(7,10,18,.92);border:1px solid #ffd60a;" +
          "color:#e8ecf4;font:600 15px/1.4 Inter,system-ui,sans-serif;text-align:center;" +
          "box-shadow:0 0 30px -8px #ffd60a;pointer-events:none";
        document.body.append(el);
      }
      el.textContent = t;
    }, text);
  }

  async shot(name: string) {
    if (SHOTS) await this.page.screenshot({ path: `${SHOTS}/${name}-p${this.index + 1}.png` });
  }

  yourMove() {
    return this.page.getByText("Your move: pick one of your pieces.");
  }

  /** Keeps the whole board on screen for the video (clicks elsewhere scroll it away). */
  focusBoard() {
    return this.page
      .locator(".board")
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  }

  /** Click one of your pieces, then the target square (and confirm when it is an attack). */
  async move(from: string, to: string, attack = false) {
    await expect(this.yourMove()).toBeVisible({ timeout: WAIT });
    await this.focusBoard();
    await this.pause(600);
    await this.page.getByRole("button", { name: new RegExp(`^${from} your`) }).click();
    await this.pause(900);
    await this.page.getByRole("button", { name: new RegExp(`^${to}( enemy piece)?$`) }).click();
    if (attack) {
      await expect(this.page.getByText("⚔ ATTACK")).toBeVisible();
      await this.pause(900);
      await this.page.getByRole("button", { name: "Confirm attack ⚔" }).click();
    }
    await this.focusBoard();
  }

  async close() {
    const video = this.page.video();
    await this.page.context().close();
    await video?.saveAs(`${OUT}/player${this.index + 1}.webm`);
    await this.browser.close();
  }
}

/** Runs in the page: an EIP-1193 provider that forwards every request to Node (`__simRpc`). */
function injectProvider(name: string) {
  type Rpc = { result?: unknown; error?: { code: number; message: string; data?: unknown } };
  const w = window as unknown as {
    __simRpc: (m: string, p: unknown) => Promise<Rpc>;
    ethereum?: unknown;
  };
  const listeners: Record<string, ((...a: unknown[]) => void)[]> = {};
  const provider = {
    async request({ method, params }: { method: string; params?: unknown[] }) {
      const res = await w.__simRpc(method, params ?? []);
      if (res.error) throw Object.assign(new Error(res.error.message), res.error);
      return res.result;
    },
    on(event: string, fn: (...a: unknown[]) => void) {
      (listeners[event] ??= []).push(fn);
      return provider;
    },
    removeListener(event: string, fn: (...a: unknown[]) => void) {
      listeners[event] = (listeners[event] ?? []).filter((f) => f !== fn);
      return provider;
    },
  };
  w.ethereum = provider;
  const icon =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' fill='%232b2116'/%3E%3Ctext x='20' y='27' font-size='20' text-anchor='middle' fill='%23c9a24a'%3E%E2%9A%94%3C/text%3E%3C/svg%3E";
  const detail = Object.freeze({
    info: { uuid: crypto.randomUUID(), name, icon, rdns: "app.hiddenranks.sim" },
    provider,
  });
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
}

async function main() {
  const { PRIVATE_KEY, PRIVATE_KEY_2 } = process.env;
  if (!LOCAL && !(PRIVATE_KEY && PRIVATE_KEY_2)) throw new Error("Set PRIVATE_KEY and PRIVATE_KEY_2 in .env");
  rmSync(`${OUT}/raw`, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const p1 = new Player("Player 1", 0, PRIVATE_KEY);
  const p2 = new Player("Player 2", 1, PRIVATE_KEY_2);
  const started = Date.now();
  console.log(`Hidden Ranks simulation on ${URL} (pace ${PACE} ms)\n`);

  try {
    await Promise.all([p1.open(), p2.open()]);
    await p1.connect();
    await p2.connect();
    if (CHECK) return console.log("\nBoth wallets connected. Check only: no transactions sent.");

    const say = (text: string) => Promise.all([p1.caption(text), p2.caption(text)]);

    // ── Lobby ──
    await say("Two players, two wallets, one game on Sepolia. Player 1 creates it.");
    await p1.shot("1-landing");
    let id = "";
    await p1.run(
      "create game",
      () => p1.page.getByRole("button", { name: "Create game" }).click(),
      async () => {
        await expect(p1.page).toHaveURL(/#\/game\/\d+/, { timeout: WAIT });
        id = p1.page.url().match(/game\/(\d+)/)![1];
        await expect(p1.page.getByText("Challenge issued")).toBeVisible({ timeout: WAIT });
      },
    );
    p1.log(`game #${id}`);
    await p2.run(
      `join game #${id}`,
      async () => {
        await p2.page.getByPlaceholder("Game #").fill(id);
        await p2.pause(700);
        await p2.page.getByRole("button", { name: "Join", exact: true }).first().click();
      },
      () => expect(p2.page.getByText("Deploy your army")).toBeVisible({ timeout: WAIT }),
    );

    // ── Setup: player 1 keeps the default layout; player 2 moves a Bomb onto the h-file ──
    await expect(p1.page.getByText("Deploy your army")).toBeVisible({ timeout: WAIT });
    await say("Setup: each player arranges 10 pieces. Player 2 hides a Bomb on h7. Only Player 2 knows.");
    await p2.run("swap the a7 Bomb with the h7 Scout", async () => {
      await p2.page.getByRole("button", { name: /^a7 Bomb/ }).click();
      await p2.pause(900);
      await p2.page.getByRole("button", { name: /^h7 Scout/ }).click();
      await expect(p2.page.getByRole("button", { name: /^h7 Bomb/ })).toBeVisible();
    });
    // Done when the commit is mined: "Committed" or, after the second commit, already the battle screen.
    const committed = (p: Player) => () =>
      expect(
        p.page
          .getByText("Committed. Your ranks are on-chain as ciphertexts.")
          .or(p.page.getByText("Your army (only you see this)")),
      ).toBeVisible({ timeout: WAIT });
    await p2.shot("2-setup");
    await say("Each army is encrypted in the browser with Zama FHE and committed on-chain: 10 ciphertexts.");
    await p1.run(
      "encrypt & commit army",
      () => p1.page.getByRole("button", { name: "Encrypt & commit" }).click(),
      committed(p1),
    );
    await p2.run(
      "encrypt & commit army",
      () => p2.page.getByRole("button", { name: "Encrypt & commit" }).click(),
      committed(p2),
    );

    // ── Zama decrypts both armies' validity + the encrypted coin flip; then each player reveals its own ranks ──
    const reveal = (p: Player) =>
      p.run(
        "reveal my army (user decryption)",
        async () => {
          const btn = p.page.getByRole("button", { name: "Reveal my army" });
          await expect(btn).toBeVisible({ timeout: WAIT });
          if (!LOCAL) await btn.click();
        },
        () =>
          expect(
            p.page.getByRole("button", { name: /your (General|Marshal|Miner|Spy|Scout|Captain)/ }).first(),
          ).toBeVisible({ timeout: WAIT }),
      );
    await say("Zama decrypts only two facts: are both armies legal, and who moves first (an encrypted coin flip).");
    const t0 = Date.now();
    if (!LOCAL) await Promise.all([reveal(p1), reveal(p2)]);
    await expect(p1.page.getByText(/First move decided by on-chain encrypted randomness/)).toBeVisible({
      timeout: WAIT,
    });
    steps.push({
      player: "both",
      step: "setup check + coin flip decrypted",
      seconds: Math.round((Date.now() - t0) / 100) / 10,
    });

    const turn = async () => {
      await expect
        .poll(async () => (await p1.yourMove().isVisible()) || (await p2.yourMove().isVisible()), { timeout: WAIT })
        .toBe(true);
      return (await p1.yourMove().isVisible()) ? p1 : p2;
    };
    const first = await turn();
    console.log(`\nCoin flip: ${first.name} moves first.\n`);

    // ── The game ──
    // An attack is done once the attacker's fight scene shows the expected headline (after Zama's decryption).
    const play = async (p: Player, label: string, from: string, to: string, headline?: string, shot?: string) => {
      const other = p === p1 ? p2 : p1;
      await p.run(
        label,
        async () => {
          await p.move(from, to, !!headline);
          if (headline && shot) await p.pause(2500).then(() => p.shot(`${shot}-decrypting`));
        },
        async () => {
          if (headline) {
            await expect(p.page.locator(".scene__headline")).toHaveText(headline, { timeout: WAIT });
            if (shot) await Promise.all([p.shot(`${shot}-result`), other.shot(`${shot}-result`)]);
          }
          const next = () => other.yourMove().isVisible();
          const over = () => p.page.getByRole("heading", { name: "Victory" }).isVisible();
          await expect.poll(async () => (await next()) || (await over()), { timeout: WAIT }).toBe(true);
        },
      );
    };

    await say("The battle. Each player sees their own ranks; every enemy piece is a '?'.");
    await p1.shot("3-battle");
    if (first === p2) await play(p2, "quiet: Captain f7-f6", "f7", "f6");
    await say("Player 1's Scout charges h7 blind. The contract compares two ciphertexts; Zama reveals only who won.");
    await play(p1, "fight: Scout h2 charges h7 (a Bomb)", "h2", "h7", "Your attacker fell", "4-fight-bomb");
    await say("Player 2's Marshal, their strongest piece, marches out. Player 1 only sees a '?' moving.");
    await play(p2, "quiet: Marshal b7-b6", "b7", "b6");
    await play(p1, "quiet: General e2-e3", "e2", "e3");
    await play(p2, "quiet: Marshal b6-c6", "b6", "c6");
    await play(p1, "quiet: Marshal b2-b3", "b2", "b3");
    await play(p2, "quiet: Marshal c6-d6", "c6", "d6");
    await play(p1, "quiet: Marshal b3-b4", "b3", "b4");
    await play(p2, "quiet: Marshal d6-d5", "d6", "d5");
    await play(p1, "quiet: Marshal b4-b5", "b4", "b5");
    await play(p2, "quiet: Marshal d5-d4", "d5", "d4");
    await play(p1, "quiet: Marshal b5-b6", "b5", "b6");
    await play(p2, "quiet: Marshal d4-d3 (next to the Spy)", "d4", "d3");
    await say("The Marshal stops next to Player 1's Spy: the one piece that can kill it, but only by attacking first.");
    await play(p1, "fight: Spy d2 attacks the Marshal on d3", "d2", "d3", "Your attack broke through", "5-fight-spy");
    await say("Player 2's Marshal is gone, and Player 2 still doesn't know what killed it.");
    await play(p2, "quiet: Scout g7-g6", "g7", "g6");
    await play(p1, "quiet: Marshal b6-b7", "b6", "b7");
    await play(p2, "quiet: Scout g6-g5", "g6", "g5");
    await say("Player 1's Marshal breaks into the back row and takes the piece guarding a8.");
    await play(p1, "fight: Marshal b7 attacks a7", "b7", "a7", "Your attack broke through");
    await play(p2, "quiet: Scout g5-g4", "g5", "g4");
    await say("The Marshal strikes a8: the Flag. Settlement decrypts both cheat flags before the win is final.");
    await p1.run(
      "capture the Flag on a8 + settlement",
      () => p1.move("a7", "a8", true),
      async () => {
        await expect(p1.page.getByRole("heading", { name: "Victory" })).toBeVisible({ timeout: WAIT });
        await expect(p2.page.getByRole("heading", { name: "Defeat" })).toBeVisible({ timeout: WAIT });
      },
    );
    await say("Player 1 wins. No rank was ever revealed: not to the opponent, not to the chain.");
    await Promise.all([p1.shot("6-victory"), p2.shot("6-defeat")]);
    console.log(`\nGame #${id} finished in ${since(started)}: Player 1 Victory, Player 2 Defeat.`);
    await p1.pause(4000); // let the videos hold on the final screens

    // The record for the README: steps with timings, every tx with its gas.
    if (!LOCAL) {
      const provider = new JsonRpcProvider(RPC, CHAIN_ID, { staticNetwork: true });
      for (const t of txs) t.gas = (await provider.getTransactionReceipt(t.hash))?.gasUsed.toString();
      const totalSeconds = Math.round((Date.now() - started) / 1000);
      const record = { date: new Date().toISOString(), url: URL, gameId: id, totalSeconds, steps, txs };
      writeFileSync(`${OUT}/sepolia-game.json`, JSON.stringify(record, null, 2));
    }
  } catch (e) {
    for (const p of [p1, p2]) await p.page?.screenshot({ path: `${OUT}/failure-${p.index + 1}.png` }).catch(() => {});
    console.error(
      `\n✗ Failed during "${p1.step}" / "${p2.step}" after ${since(started)}. Screenshots: docs/demo/failure-*.png\n`,
    );
    throw e;
  } finally {
    await Promise.all([p1, p2].map((p) => p.page && p.close()));
    rmSync(`${OUT}/raw`, { recursive: true, force: true });
  }
  console.log("Videos: docs/demo/player1.webm, docs/demo/player2.webm");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
