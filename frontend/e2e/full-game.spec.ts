import { expect, test, type Page } from "@playwright/test";

// SHOTS=<dir> saves screenshots of each phase (used for docs and the PR).
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

async function connect(page: Page, wallet: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Wallet" }).click();
  await page.getByText(wallet, { exact: true }).click();
  await expect(page.getByRole("button", { name: "Create game" })).toBeVisible();
}

/** Click one of your pieces, then a target square (board aria-labels start with the square name). */
async function move(page: Page, from: string, to: string) {
  await expect(page.getByText("Your move.")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(`^${from} your`) }).click();
  await page.getByRole("button", { name: new RegExp(`^${to}( enemy piece)?$`) }).click();
}

test("two local accounts play a full game", async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();

  // Lobby
  await connect(a, "Local player 1");
  await connect(b, "Local player 2");
  await a.getByRole("button", { name: "Create game" }).click();
  await expect(a).toHaveURL(/#\/game\/\d+/);
  const id = a.url().match(/game\/(\d+)/)![1];
  await expect(a.getByText("Challenge issued")).toBeVisible();
  await b.getByPlaceholder("Game #").fill(id);
  await b.getByRole("button", { name: "Join", exact: true }).click();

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

  await shot(a, "2-board");
  await move(a, "e2", "e3"); // quiet move
  await move(b, "e7", "e6"); // quiet move
  await move(a, "g2", "g7"); // Scout charges B's Scout: both fall
  await expect(a.getByText(/Battle at g7: .*Both pieces fell/)).toBeVisible();
  await shot(a, "3-fight");
  await expect(b.getByRole("button", { name: /^g7$/ })).toBeVisible(); // g7 is now empty for B too

  await move(b, "e6", "e5"); // quiet move
  await move(a, "h2", "h7"); // Scout runs the h-file into the exposed Flag

  // Flag captured -> settlement checks both cheat flags -> final result.
  await expect(a.getByRole("heading", { name: "Victory" })).toBeVisible();
  await expect(b.getByRole("heading", { name: "Defeat" })).toBeVisible();
  await expect(a.getByText("The flag was captured.")).toBeVisible();
  await expect(a.getByRole("link", { name: "Share on X" })).toBeVisible();
  await shot(a, "4-victory");
  await shot(b, "5-defeat");
});
