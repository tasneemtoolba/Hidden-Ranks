import { expect, test, type Page } from "@playwright/test";

// SHOTS=<dir> saves screenshots of each phase (used for docs and the PR).
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

async function connect(page: Page, wallet: string) {
  await page.goto("/");
  await shot(page, `0-landing-${wallet.replace(/ /g, "")}`);
  await page.getByRole("button", { name: "Connect Wallet" }).first().click();
  await page.getByText(wallet, { exact: true }).click();
  await expect(page.getByRole("button", { name: "Create game" })).toBeVisible();
}

/** Click one of your pieces, then a target square (board aria-labels start with the square name). */
async function move(page: Page, from: string, to: string, attack = false, shotName?: string) {
  await expect(page.getByText("Your move: pick one of your pieces.")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`^${from} your`) }).click();
  await page.getByRole("button", { name: new RegExp(`^${to}( enemy piece)?$`) }).click();
  if (attack) {
    await expect(page.getByText("⚔ ATTACK")).toBeVisible();
    if (shotName) await shot(page, shotName);
    await page.getByRole("button", { name: "Confirm attack ⚔" }).click();
  }
}

test("two local accounts play a full game", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();

  // Lobby
  await connect(a, "Local player 1");
  await connect(b, "Local player 2");
  await shot(b, "0-lobby");
  await a.getByRole("button", { name: "Create game" }).click();
  await expect(a).toHaveURL(/#\/game\/\d+/);
  const id = a.url().match(/game\/(\d+)/)![1];
  await expect(a.getByText("Challenge issued")).toBeVisible();
  await shot(a, "1-waiting");
  await b.getByPlaceholder("Game #").fill(id);
  await b.getByRole("button", { name: "Join", exact: true }).first().click(); // the join-by-ID form

  // Setup: A keeps the default layout. B swaps its Flag (a8) with the Scout on h7: an exposed flag.
  await expect(b.getByText("Deploy your army")).toBeVisible();
  await b.getByRole("button", { name: /^a8 Flag/ }).click();
  await b.getByRole("button", { name: /^h7 Scout/ }).click();
  await expect(b.getByRole("button", { name: /^h7 Flag/ })).toBeVisible();
  await shot(b, "1-setup");
  await a.getByRole("button", { name: "Encrypt & commit" }).click();
  await b.getByRole("button", { name: "Encrypt & commit" }).click();

  // Both armies are verified on encrypted data, then A (player 1) moves first.
  // A sees its own ranks (user decryption) and only "?" for the enemy.
  await expect(a.getByRole("button", { name: /^e2 your General/ })).toBeVisible();
  await expect(a.getByRole("button", { name: /^e7 enemy piece/ })).toBeVisible();

  // Who moves first is an encrypted on-chain coin flip. If B won it, B opens with a quiet move.
  await expect(a.getByText(/First move decided by on-chain encrypted randomness/)).toBeVisible();
  const yourMove = "Your move: pick one of your pieces.";
  const myTurn = (p: Page) => p.getByText(yourMove).isVisible();
  await expect.poll(async () => (await myTurn(a)) || (await myTurn(b))).toBe(true);
  if (await myTurn(b)) await move(b, "d7", "d6");

  await move(a, "e2", "e3"); // quiet move
  await move(b, "e7", "e6"); // quiet move
  await expect(a.getByText("e7 → e6 · quiet move")).toBeVisible(); // the battle log shows quiet moves
  await move(a, "g2", "g7", true, "2-board-attack"); // Scout charges B's Scout: both fall
  await expect(a.getByText("Both pieces fell")).toBeVisible(); // the fight overlay
  if (process.env.SHOTS) await a.waitForTimeout(500); // the overlay at full opacity
  await shot(a, "3-fight-overlay");
  await expect(a.getByText("Both fell · equal ranks")).toBeVisible(); // the battle log
  await expect(b.getByRole("button", { name: /^g7$/ })).toBeVisible(); // g7 is now empty for B too

  await move(b, "e6", "e5"); // quiet move
  await move(a, "h2", "h7", true); // Scout runs the h-file into the exposed Flag

  // Flag captured -> settlement checks both cheat flags -> final result.
  await expect(a.getByRole("heading", { name: "Victory" })).toBeVisible();
  await expect(b.getByRole("heading", { name: "Defeat" })).toBeVisible();
  await expect(a.getByText("The flag was captured.")).toBeVisible();
  await expect(a.getByRole("link", { name: "Share on X" })).toBeVisible();
  await expect(a.locator(".overlay")).toHaveCount(0); // let the last fight overlay finish
  await shot(a, "4-victory");
  await shot(b, "5-defeat");
});
