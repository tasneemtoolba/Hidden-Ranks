<div align="center">

# ⚔ Hidden Ranks

### A hidden-rank war game where even the blockchain can't see your army.

[![Live on Sepolia](https://img.shields.io/badge/live-Sepolia-ffd60a?style=for-the-badge)](https://hidden-ranks.vercel.app)
[![Verified contract](<https://img.shields.io/badge/contract-verified%20(Sourcify)-4ade80?style=for-the-badge>)](https://repo.sourcify.dev/11155111/0x274A07D51f8fee6762e0D17f0bc04A19a83c1557)
[![Tests](https://img.shields.io/github/actions/workflow/status/tasneemtoolba/Hidden-Ranks/main.yml?branch=main&label=tests&style=for-the-badge)](https://github.com/tasneemtoolba/Hidden-Ranks/actions/workflows/main.yml)
[![Zama FHEVM](https://img.shields.io/badge/built%20with-Zama%20FHEVM-4cc9f0?style=for-the-badge)](https://docs.zama.ai/protocol)

**[▶ Play now: hidden-ranks.vercel.app](https://hidden-ranks.vercel.app)** · **[🎬 Demo video](VIDEO_LINK)** · Contract
[`0x274A…1557`](https://sepolia.etherscan.io/address/0x274A07D51f8fee6762e0D17f0bc04A19a83c1557)

![A fight: your Scout against a sealed enemy piece, Zama's FHE pipeline, and only the outcome revealed](docs/screenshots/fight-attacker.png)

</div>

---

## The problem

**Hidden-information games don't exist on public blockchains.** Everything on-chain can be read, so if your army is
on-chain, your opponent reads it on Etherscan. The usual workaround, commit-reveal, breaks in two ways:

- **A losing player can refuse to reveal**, and stall the game.
- **Cheating is only caught at the end**, if anyone checks.

That's why poker, war games with hidden ranks and fog of war barely exist on-chain.

## Why it matters

The same wall blocks a whole category: **card games, strategy games, sealed-bid auctions**, anything with secret
information. Hidden Ranks shows that FHE removes it. **No trusted server, no referee, no reveal phase.** The contract is
the referee, and it never sees the pieces.

## How it works

```
  1. ENCRYPT in your browser        2. FIGHT on ciphertexts              3. DECRYPT only the outcome
 ┌───────────────────────────┐    ┌────────────────────────────────┐   ┌───────────────────────────────┐
 │ 10 ranks → 10 euint8      │ →  │ HiddenRanks.sol compares the   │ → │ Zama's KMS threshold-decrypts │
 │ + one ZK proof (Zama SDK) │    │ two encrypted ranks with FHE   │   │ "attacker won"; the contract  │
 │ only you can decrypt them │    │ eq / gt / select. No branching │   │ checks the KMS proof. Ranks   │
 └───────────────────────────┘    └────────────────────────────────┘   │ stay secret forever.          │
                                                                        └───────────────────────────────┘
```

- **Cheat-proof settlement.** Some rules depend on hidden ranks ("Bombs can't move", "only Scouts run"), so the contract
  can't check them openly. Every move instead updates an **encrypted cheat flag**. Before any win is final, `settle`
  decrypts both flags with a KMS proof. A winner who cheated loses to a clean opponent.
- **Fair first move.** `FHE.randEbool()` is drawn at join, and stays sealed until both armies are committed. Then it is
  revealed with a KMS proof, so nobody can build an army around moving first.
- **Armies are checked without being seen.** A packed histogram in one `euint64` proves each army is exactly the 10
  legal pieces, revealing one bit: "valid".

Full details: **[docs/how-it-works.md](docs/how-it-works.md)**.

## What each side sees

The same fight on Sepolia, on both screens. Each player sees only their own piece's rank, and nobody sees the
opponent's, not even the chain.

| The attacker (knows their Scout)                        | The defender (sees a hidden attacker)                   |
| ------------------------------------------------------- | ------------------------------------------------------- |
| ![Attacker's view](docs/screenshots/fight-attacker.png) | ![Defender's view](docs/screenshots/fight-defender.png) |

| Data                    | You                           | Your opponent | The chain / Etherscan              |
| ----------------------- | ----------------------------- | ------------- | ---------------------------------- |
| Positions, turns, moves | ✅                            | ✅            | ✅ plaintext, as in the board game |
| Your ranks              | ✅ (user decryption, EIP-712) | ❌            | ❌ only ciphertext handles         |
| A fight's outcome       | ✅                            | ✅            | ✅ with a KMS proof                |
| The ranks in a fight    | only yours                    | only theirs   | ❌ never                           |

## Judging criteria

| Criterion                  | Answer and evidence                                                                                                                                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Gameplay & UX**          | A full game in the browser. Each fight shows Zama's pipeline live while the outcome is decrypted, then explains it in plain English. There's a scoreboard, a narrated battle log, a game-over summary, friendly wallet errors and a one-click "Switch to Sepolia". |
| **Confidentiality design** | Ranks are `euint8` that only their owner can decrypt. Fights are branch-free `select` logic. Only the outcome, one validity bit and the cheat flags are ever made public. [Details](docs/how-it-works.md#2-confidentiality-design)                                 |
| **Fairness**               | The first move is an on-chain encrypted coin flip (`FHE.randEbool`). Every decryption is KMS-proven, and forged ones revert in tests. Cheat-proof settlement, turn deadlines, permissionless `resolve` / `settle`. [Details](docs/how-it-works.md#3-fairness)      |
| **Works on Sepolia**       | Verified contract, live site, and a full two-browser game (#7) with every tx linked [below](#tested-on-sepolia).                                                                                                                                                   |
| **Demo**                   | [Video](VIDEO_LINK). `npm run simulate:sepolia` replays a narrated full game in two windows.                                                                                                                                                                       |
| **Code quality**           | 56 contract tests (98% statements, 97% branches), 31 frontend unit tests, a Playwright game in CI. Every decision is in [docs/decisions.md](docs/decisions.md).                                                                                                    |

| Setup                                | Battle, with the scoreboard            |
| ------------------------------------ | -------------------------------------- |
| ![Setup](docs/screenshots/setup.png) | ![Battle](docs/screenshots/battle.png) |

## Tested on Sepolia

Game #7: two browsers on the live site played a full game through the real UI (`npm run simulate:sepolia`). Player 1 won
by capturing the Flag; it took 7 min 41 s. The full record, 36 transactions, is in
[`deployments/sepolia/simulation-game-7.json`](deployments/sepolia/simulation-game-7.json).

| Step                                           |   Time | Gas       | Transaction                                                                                                       |
| ---------------------------------------------- | -----: | --------- | ----------------------------------------------------------------------------------------------------------------- |
| Create game                                    | 14.5 s | 360,359   | [0x6eca…34f8](https://sepolia.etherscan.io/tx/0x6eca025eda6bc4a71c8b2ac4e0626672ea15ced713f07ed80d450144157d34f8) |
| Join (draws the encrypted coin flip)           | 10.6 s | 931,383   | [0x0697…4cb9](https://sepolia.etherscan.io/tx/0x0697396d585fb66dbd85a226a4fcb0a47e0410bfbcb33fae4e0bd83b986c4cb9) |
| Encrypt & commit army (player 1)               | 27.2 s | 5,406,483 | [0x56c0…5274](https://sepolia.etherscan.io/tx/0x56c04b7f1556a8b34562cd270f2cd215c9024969075d50dbf208aab517515274) |
| Encrypt & commit army (player 2)               | 37.5 s | 5,679,948 | [0xe98e…23af](https://sepolia.etherscan.io/tx/0xe98ed0f33373a872a34af1b2ac0a947991476f71f8a14cff2b92ec52010523af) |
| Setup check + coin flip decrypted, game starts | 12.8 s | 393,063   | [0x4708…1250](https://sepolia.etherscan.io/tx/0x4708119212cffd3b91f87fb8d10c76abc702cb4a5314f36c5e044a62bec51250) |
| Reveal my army (user decryption, 10 ranks)     |  5.9 s | –         | off-chain (EIP-712 permit)                                                                                        |
| Quiet move (typical)                           |  9.4 s | 528,741   | [0x0b10…489c](https://sepolia.etherscan.io/tx/0x0b10c31ee00b0d4524f5e049c09b16e87f0890241ea7f83f1ba67f6857b7489c) |
| Fight: Scout hits a Bomb (attack)              | 23.5 s | 1,027,184 | [0xc8cc…d2bc](https://sepolia.etherscan.io/tx/0xc8ccce344a6ffd6b35616dda2a9910b24125b666a3d5aa6c36782fdc69e4d2bc) |
| ↳ outcome decrypted and applied                |        | 400,250   | [0x8522…bfd3](https://sepolia.etherscan.io/tx/0x8522d26de1c0f8d7762531d863caf574c9f13b9584b0a3f890ab30986bb9bfd3) |
| Fight: Spy kills the Marshal                   | 22.0 s | 955,227   | [0x5f3e…2327](https://sepolia.etherscan.io/tx/0x5f3ebba9889ad15809ec02ff96f40a3908a207eeccd34b9e92192d1613c92327) |
| ↳ outcome decrypted and applied                |        | 414,153   | [0x29f3…fa39](https://sepolia.etherscan.io/tx/0x29f31ad2992ab7481588f21d64f132bf7469d6b5fe8707e5f232197cf22ffa39) |
| Fight: Marshal takes a7                        | 20.4 s | 955,169   | [0xc69d…aa1a](https://sepolia.etherscan.io/tx/0xc69d2e14b1ab6a85b1170032f9df47aeab643ab55b504c75176b66b05823aa1a) |
| Flag captured on a8                            | 32.4 s | 955,227   | [0x500d…f6f3](https://sepolia.etherscan.io/tx/0x500da6c60ca992b77ddbf1640f8488a7e62d2497cdd16269a225b1d77dacf6f3) |
| ↳ outcome decrypted and applied                |        | 410,103   | [0xfbaf…413c](https://sepolia.etherscan.io/tx/0xfbafe67e9a992b0ccd27dd4a28ca32cfda952491fd5fc4d33e55d4249f5c413c) |
| ↳ settlement: both cheat flags decrypted       |        | 382,079   | [0xbcfd…4231](https://sepolia.etherscan.io/tx/0xbcfdc5e7a4d579055140f09577acb73a69211e21273901d82137e9631d004231) |

**Real Sepolia gas is about 2–3× the local mock benchmarks.** On the real chain, every FHE operation writes its handle
and ACL entries through the FHEVM executor. For example, `commitSetup` costs 5.4M on Sepolia against 1.96M on the mock.
Public decryptions take 2.3–3.3 s; most of a fight's ~22 s is two Sepolia blocks.

## Performance

| Action                    | FHE ops | HCU (mock) | Gas (Sepolia) |
| ------------------------- | ------: | ---------: | ------------: |
| `commitSetup` (10 pieces) |      75 |      4.48M |   5.41M–5.68M |
| `move`, quiet             |     2–4 |    79–158k |     528k–543k |
| `move`, attack (`_fight`) |      24 |       957k |    955k–1.03M |
| `resolve` / `settle`      |       0 |          0 |     382k–414k |

Per-tx limits: 20M HCU and 5M HCU depth. Setup uses 22% of the depth budget. Full table:
[docs/benchmarks.md](docs/benchmarks.md).

**Measured on Sepolia**
([full report](docs/how-it-works.md#4-under-the-hood-where-the-time-and-gas-go-measured-on-sepolia)):

- **Encryption.** 10.4 s cold, 4.2–4.9 s warm. On a cold start, 4.6 MB of CRS download plus local ZK proving; the
  relayer itself takes about 0.4 s.
- **Decryption.** 2.3–3.3 s per public decryption, whether it's 1 handle or 5, so we batch everywhere we can.
- **Packing the 10 ranks into one `euint64`.** It wouldn't make encryption faster (the proof has a fixed minimum size),
  and the contract would need about 20 extra ops to unpack. We kept 10 inputs in one proof.
- **Next optimisations:**
  - immutable caching for the 9 MB bundle
  - a single submitter for `resolve` (about 60k gas wasted per duplicate today)
  - hoisting constants in `commitSetup` (about −25% gas)
  - preloading the CRS when setup opens

## Run it locally

```bash
npm install && npm run node:local                  # terminal 1: FHEVM mock node + contract
cd frontend && npm install && npm run dev:local    # terminal 2: http://localhost:5173, two tabs = two players
```

```bash
npm test                    # 56 contract tests        ·  cd frontend && npm test   # 31 unit tests
npm run deploy:sepolia      # needs PRIVATE_KEY in .env (see .env.example); then verify:sepolia
npm run smoke:sepolia       # scripted 2-wallet game    ·  npm run simulate:sepolia  # narrated 2-window game
npm run bot:sepolia         # a bot opponent: prints a join link, then plays against you
```

## Roadmap

- **Confidential stakes:** escrow cUSDT (ERC-7984) at join and pay the winner in `settle`. The settlement gate is
  already there.
- **Encrypted bitboards and fog of war:** hide positions too, not just ranks, using packed 64-bit boards.
- **Ranked tournaments:** on-chain ELO, rematches and brackets.
- **Cheaper setup:** hoist constants and merge shifts (about −25% gas), and preload the CRS.
- **Zama tooling:** persistent CRS caching, typed "ACL not synced yet" errors, a Sepolia gas profile in the Hardhat
  plugin (see below).

## Feedback to Zama

Building this was a pleasure: the Solidity API is clean, and `select`-based logic made the game rules straightforward.
What would have saved us time:

1. **ACL sync delay.** Right after `FHE.allow`, user decryption fails for a few blocks with "not entitled to decrypt". A
   typed, retryable error, or a documented delay, would help.
2. **The CRS is re-downloaded on every page load** (4.6 MB, about 4 s). Opt-in persistent caching in the SDK would make
   the first encryption much faster.
3. **The mock understates gas 2–3×.** A Sepolia gas profile in `@fhevm/hardhat-plugin` would make benchmarks realistic.
4. **No progress events for proving.** The 4–5 s local ZK proof is a black box; an `onProgress` hook would allow real
   progress bars.
5. **The Sourcify path in `hardhat-verify` still calls the removed v1 API.** We wrote a v2 client
   ([scripts/verify-sourcify.mts](scripts/verify-sourcify.mts)).
6. **Duplicate resolvers.** Docs could recommend a submitter pattern for permissionless decryption callbacks, so that
   two clients don't both pay for the same `resolve`.
7. **The Node SDK doesn't release its handles**, so scripts need `process.exit()`.

## More

- [docs/how-it-works.md](docs/how-it-works.md): rules, confidentiality, fairness, and the measured under-the-hood
  report.
- [docs/decisions.md](docs/decisions.md): every design decision, and why.
- [docs/benchmarks.md](docs/benchmarks.md): gas, FHE ops and HCU per action.
- [docs/zama-notes.md](docs/zama-notes.md): the Zama APIs and versions used.

BSD-3-Clause-Clear (inherited from the Zama FHEVM Hardhat template). Inspired by classic hidden-rank war games.
