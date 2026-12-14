# X thread

Seven posts. Each one is in a text block so it can be copied as is, line breaks included. Post 1 carries the video.
Replace `CONTRACT_ADDRESS` in post 6 before posting.

**1/7** (attach the 3-minute video) · 262 characters

```text
I built a war game where even the blockchain can't see your army ⚔️

Hidden Ranks: every piece is on-chain, every fight is decided on-chain, and no one, not your opponent and not the chain, knows what a piece is.

Built with @zama FHE for #ZamaDeveloperProgram 🧵
```

**2/7** · 261 characters

```text
Hidden-rank war games live on bluffing: you see where enemy pieces are, never what they are.

On a normal chain, every rank would sit on the explorer. Off-chain, you'd need a trusted referee.

With FHE, the contract is the referee, and it never sees the pieces.
```

**3/7** (attach docs/screenshots/battle.png) · 244 characters

```text
Your ranks are encrypted in your browser. On the board you see your own pieces; the enemy's are just "?".

When pieces meet, the contract compares the two encrypted ranks. Only the outcome is decrypted, with a KMS signature the contract checks.
```

**4/7** (attach a screenshot of \_fight in contracts/HiddenRanks.sol) · 236 characters

```text
The whole fight is a chain of FHE.select calls with no branching on secrets: Spy beats Marshal, Miner defuses Bomb, Flag capture, higher rank wins.

The winner moves on with its own ciphertext, so ranks stay secret even after the fight.
```

**5/7** (attach docs/screenshots/fight.png) · 259 characters

```text
Fair play without seeing the pieces:

🎲 first move: an encrypted on-chain coin flip, revealed after both armies are in
🚩 moving a Bomb flips an encrypted cheat flag
⚖️ before a win is final, both flags are checked

Cheat, capture the flag, and you still lose.
```

**6/7** · 262 characters

```text
Under the hood:
• army checked without decryption (packed encrypted histogram)
• attack ≈ 460k gas, under 5% of the per-tx FHE compute limit
• 56 contract tests + a browser test that plays a full game
• live on Sepolia: CONTRACT_ADDRESS
```

**7/7** · 221 characters

```text
Play it with a friend (two wallets, Sepolia ETH):
https://hidden-ranks.vercel.app

Code, docs and benchmarks:
https://github.com/tasneemtoolba/Hidden-Ranks

A game that only works because its state stays encrypted. Thanks @zama 🔒 #ZamaDeveloperProgram
```
