# Hidden Ranks: 3-minute video pitch

A script to read on camera. It must be a real person, not an AI voice. Speak in your own words where it feels more
natural; the timings are a guide. **Bold** lines are what to say. _Italic_ lines say what is on screen.

**Before recording:**

- Open two browser windows side by side (or two browser profiles), each with a different Sepolia wallet that has a
  little Sepolia ETH, both on https://hidden-ranks.vercel.app.
- Create the game in window A and join it in window B. Commit both armies, so the board is already live, but record the
  setup screen of a fresh game first (see part 3).
- Pick a 10-minute turn clock so the timer never runs out on camera.
- Have `contracts/HiddenRanks.sol` open in your editor at `_fight` (around line 270), and `docs/benchmarks.md` in a tab.
- Do one dry run: each Sepolia decryption takes a few seconds. If a wait feels long on camera, cut it in editing; the
  progress line ("Waiting for Zama to decrypt the result…") shows nothing is frozen.

---

## 1. Hook (0:00–0:10)

_On screen: your face, or the war-room board full screen with the red "?" tiles._

**"This is a war game where even the blockchain can't see your army. Every piece is on-chain, every fight is decided
on-chain, and nobody, not your opponent and not the chain, knows what any piece is."**

## 2. Why this game was impossible on a public chain (0:10–0:40)

_On screen: the board. Point at the red "?" tiles, then at your own gold tiles._

**"Hidden-rank war games are all about bluffing. You know where the enemy's pieces are, but not what they are. Is that a
Bomb or the Flag? Is that the Marshal or a Scout pretending?"**

**"Put that game on a normal blockchain and it's dead on arrival: every rank is public, so anyone can read the whole
army from the explorer. Keep the ranks off-chain and you need a trusted referee to decide fights."**

**"With Zama's FHE, the contract is the referee. Ranks are encrypted in my browser, the contract compares the
ciphertexts, and only the result comes out."**

## 3. Live demo on Sepolia (0:40–2:00)

_Setup (0:40–1:00). On screen: the setup screen of a new game._

**"Here I deploy my army on my two home rows. I can drag pieces, or hit Randomize."** _(click 🎲 Randomize once)_
**"When I click Encrypt and commit, my ten ranks are encrypted right here in the browser before anything is sent."**
_(click Encrypt & commit 🔒, show "Encrypting your army in the browser…", confirm in the wallet)_ **"The contract checks
that my army is legal, one Flag, two Bombs and so on, without ever decrypting it. Only one bit comes out: valid or
not."**

_Battle (1:00–1:15). Cut to the live game you prepared._

**"Both armies are in. Who moves first was decided by an encrypted on-chain coin flip, revealed only after both of us
committed."** _(point at the 🎲 line in the right panel)_ **"On the left is my army, which only I can see. My opponent's
pieces are just question marks."**

_A quiet move (1:15–1:25)._

**"A normal move: I pick a piece, and the dots show where it can go."** _(select a piece, click a dot, confirm in the
wallet)_ **"Positions are public, like on a real board."**

_A fight (1:25–1:45)._

**"Now the interesting part. I attack this piece."** _(select a piece next to an enemy "?", click the enemy, show the
dashed "⚔ ATTACK" outline, click Confirm attack ⚔)_ **"The contract compares two encrypted ranks. Zama's network
decrypts only the outcome and signs it, and the contract checks that signature."** _(show "Waiting for Zama to decrypt
the result…", then the crossed-swords overlay)_ **"Both pieces fell, and still neither of us knows what they were. Ranks
stay secret, even after the fight."**

_Game over (1:45–2:00). Cut to a finished game (play one beforehand, or speed this part up in editing)._

**"When a flag falls, the game doesn't end straight away. The contract first checks both players' encrypted cheat flags,
and only then declares the winner."** _(show the Victory screen and the "0 ranks revealed" stat)_

## 4. The code: `_fight` and the cheat flag (2:00–2:30)

_On screen: `_fight` in `contracts/HiddenRanks.sol`._

**"This is the whole fight. There's no `if` on secret data: every rule, the Spy killing the Marshal, the Miner defusing
a Bomb, a Flag capture, is a `select` on encrypted values. The contract computes all of them and keeps the one that
applies."**

_Scroll to `_checkLegality` and `settle`._

**"Some rules depend on the hidden rank, like 'Bombs can't move'. The contract can't reject that move without revealing
the piece, so it records it in an encrypted cheat flag. Before any game is final, settlement decrypts both flags. Move a
Bomb and capture the Flag, and you still lose. There's a test for exactly that."**

## 5. Benchmarks and roadmap (2:30–2:50)

_On screen: the table in `docs/benchmarks.md`._

**"An attack costs about 460 thousand gas and under five percent of Zama's per-transaction compute limit. Setting up a
whole army is the heaviest step, at about a fifth of the limit. Fifty-six contract tests, a browser test that plays a
full game, and everything is open source."**

**"Next: confidential cUSDT stakes paid out at settlement, and bitboards for a bigger board."**

## 6. Close (2:50–3:00)

_On screen: the landing page with the URL visible._

**"Hidden Ranks. A game that only works because its state stays encrypted. Play it at hidden-ranks.vercel.app."**

---

**Checklist after recording:**

- Under 3:00. Trim the decryption waits rather than talking faster.
- Upload it (YouTube unlisted or X video). Put the link in the README (`VIDEO_LINK`) and in the X thread.
