# Hidden Ranks

**A hidden-rank war game where even the blockchain can't see your army.** Two players, an 8×8 board, ranks encrypted
with Zama FHEVM, fights computed on ciphertexts, played fully on-chain on Sepolia.

**▶ Play: [hidden-ranks.vercel.app](https://hidden-ranks.vercel.app)** · Contract on Sepolia:
[`0x274A07D51f8fee6762e0D17f0bc04A19a83c1557`](https://sepolia.etherscan.io/address/0x274A07D51f8fee6762e0D17f0bc04A19a83c1557)
· Video: _VIDEO_LINK_

![The war room: your pieces show their rank, the enemy's are "?", and a Scout is about to attack](docs/screenshots/battle.png)

Everyone can see where the pieces are; nobody, not even the contract, can see what they are. When two pieces meet, the
contract compares their encrypted ranks and reveals only who won. Who moves first is an encrypted on-chain coin flip.
Capture the enemy Flag to win.

Inspired by classic hidden-rank war games. These games could never run on a public chain before: put the ranks on-chain
and anyone can read them; keep them off-chain and you need a trusted referee. With FHE, the contract _is_ the referee,
and it never sees the pieces.

**Run it locally in two minutes** (no wallet extension, no testnet ETH):

```bash
npm install && npm run node:local                     # terminal 1: FHEVM mock node + HiddenRanks
cd frontend && npm install && npm run dev:local       # terminal 2: open http://localhost:5173 in two tabs
```

|                   |                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Network           | Sepolia (chain id 11155111), [verified on Sourcify](https://repo.sourcify.dev/11155111/0x274A07D51f8fee6762e0D17f0bc04A19a83c1557) |
| Contract source   | [`contracts/HiddenRanks.sol`](contracts/HiddenRanks.sol)                                                                           |
| Tests             | 56 contract tests (98% statements, 97% branches) + 19 frontend unit tests + a Playwright game in the browser                       |
| Gas and HCU table | [`docs/benchmarks.md`](docs/benchmarks.md)                                                                                         |
| Deployment record | [`deployments/sepolia/`](deployments/sepolia/)                                                                                     |

| Setup                                                             | Fight                                                                          | Game over                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| ![Deploying an army on the home rows](docs/screenshots/setup.png) | ![The fight overlay: only the outcome is revealed](docs/screenshots/fight.png) | ![Victory screen](docs/screenshots/victory.png) |

---

## How a game goes

1. **Lobby.** Player A calls `createGame(turnDuration)`. Player B calls `joinGame`.
2. **Setup.** Each player encrypts their 10 ranks in the browser and sends them with the squares they go on:
   `commitSetup(id, encRanks[10], proof, squares[10])`. Squares must be on the player's two home rows.
3. **Army check.** The contract checks _under encryption_ that each army is exactly Flag, Spy, 2× Scout, Miner, Captain,
   General, Marshal, 2× Bomb. Only one encrypted bit per player is made public: "this army is valid". An invalid army
   forfeits.
4. **Moves.** One square up, down, left or right. Scouts run any distance in a straight line. Flags and Bombs never
   move. Four lake squares block the middle of the board.
5. **Fights.** Moving onto an enemy piece computes the outcome under encryption. Only the outcome is decrypted: attacker
   wins, defender wins, both die, or flag captured. The ranks stay secret, even the winner's.
6. **Settlement.** Every ending goes through `settle`, which checks both players' encrypted "has cheated" flags before
   the result is final (see [Fairness](#fairness)).

| Piece        | Count | Rule                                               |
| ------------ | ----- | -------------------------------------------------- |
| Marshal (10) | 1     | Highest rank. Loses only to the Spy and Bombs.     |
| General (9)  | 1     |                                                    |
| Captain (6)  | 1     |                                                    |
| Miner (3)    | 1     | The only piece that defuses a Bomb.                |
| Scout (2)    | 2     | Moves any number of empty squares in a line.       |
| Spy (1)      | 1     | Kills the Marshal, but only when the Spy attacks.  |
| Bomb (B)     | 2     | Never moves. Destroys any attacker except a Miner. |
| Flag (F)     | 1     | Never moves. Lose it and you lose.                 |

Higher rank wins, and equal ranks both die.

---

## Confidentiality design

**What is encrypted, and why it matters.** Every piece's rank is a `euint8` that only its owner can decrypt. If ranks
were public, the game would be over before it started. You would walk your Miner straight to the Bombs, your Spy
straight to the Marshal, and your Scout straight to the Flag. Bluffing, the whole point of the game, would be gone.

| Data                                      | Who can read it                                                  |
| ----------------------------------------- | ---------------------------------------------------------------- |
| Piece positions, whose turn, move history | Everyone (plaintext). The board is public, as in the board game. |
| Each piece's rank                         | Only its owner (`FHE.allow(rank, player)`), plus the contract    |
| Army validity (one bit per player)        | Public after setup                                               |
| Fight outcome (0–4)                       | Public: the only thing a fight reveals                           |
| Each player's running "has cheated" flag  | Public, so the opponent can prove a violation (see below)        |

**What leaks, by design.** It's the same as the physical game:

- Which pieces have moved shows they aren't the Flag or a Bomb.
- A piece that moved more than one square is a Scout.
- A fight shows which piece survived, but not the ranks involved.

**The fight, under encryption** ([`_fight`](contracts/HiddenRanks.sol)):

```solidity
ebool defIsFlag = FHE.eq(def, FLAG);
ebool defIsBomb = FHE.eq(def, BOMB);
ebool atkIsMiner = FHE.eq(atk, MINER);
ebool spyKillsMarshal = FHE.and(FHE.eq(atk, SPY), FHE.eq(def, MARSHAL));

// Ordinary fight: higher rank wins, equal ranks both die.
euint8 ordinary = FHE.select(FHE.eq(atk, def), BOTH_DIE, FHE.select(FHE.gt(atk, def), ATTACKER_WINS, DEFENDER_WINS));
// Special cases, from lowest to highest priority.
outcome = FHE.select(spyKillsMarshal, ATTACKER_WINS, ordinary);
outcome = FHE.select(defIsBomb, FHE.select(atkIsMiner, ATTACKER_WINS, DEFENDER_WINS), outcome);
outcome = FHE.select(defIsFlag, FLAG_CAPTURED, outcome);
```

There is no branching on secret data. Every rule is a `select`, so the contract computes all of them and keeps only the
one that applies. The winning piece moves with its **own ciphertext handle**, so its rank is never re-encrypted or
exposed.

**Checking the army without seeing it.** Instead of 8 counters × 10 pieces (~240 FHE ops), the contract builds a packed
histogram in one `euint64`, with 4 bits per rank: `hist += 1 << (rank * 4)`. It then compares that with the expected
army in a single `FHE.eq`. A `< 16` check on the OR of all ranks stops an out-of-range rank from aliasing into a valid
one; a test covers this. The whole setup costs 75 FHE ops, at 22% of the per-transaction HCU depth limit.

**Hidden rules that depend on hidden ranks.** "Bombs and Flags can't move" and "only Scouts move more than one square"
depend on the rank, so the contract can't reject such a move without revealing the rank. Instead each move updates an
encrypted per-player flag: `cheated = cheated OR illegal`. How that flag is used is described under
[Fairness](#fairness).

---

## Fairness

Every result can be verified, and the one element of chance is drawn on-chain:

- **Who moves first is an encrypted on-chain coin flip.** `joinGame` draws `FHE.randEbool()`. The coin stays encrypted,
  and not even publicly decryptable, until both armies are committed, so nobody can tailor an army to moving first or
  second. It is then revealed together with the army check in one KMS-signed decryption, and `resolveSetup` checks the
  proof before setting the turn. Tests cover a forged coin, the coin staying secret during setup, and both players
  winning the flip.

- **Every decryption the contract acts on is proven.** Army validity, fight outcomes and cheat flags are decrypted by
  Zama's KMS. Anyone can submit them to the contract, which accepts them only with a valid KMS signature
  (`FHE.checkSignatures`). A forged outcome reverts; tests cover forged fights and forged settlements.
- **No one can cheat by moving a Bomb.** An illegal move is recorded in the encrypted cheat flag. The opponent's client
  can publicly decrypt the flag and call `reportIllegal` to win at once.
- **Nobody can win by cheating.** Flag capture, resignation, timeout, a report or an invalid army only _provisionally_
  ends the game. `settle` then checks both players' cheat flags with a KMS proof:

  | Winner cheated? | Loser cheated? | Result         |
  | --------------- | -------------- | -------------- |
  | no              | either         | Winner wins    |
  | yes             | no             | **Loser wins** |
  | yes             | yes            | Draw           |

  A test covers this: a player moves a Bomb, later captures the Flag, and still loses at settlement.

- **Illegal attacks lose on the spot.** If the attacking piece couldn't legally make that move, the fight's outcome
  becomes "illegal move" (4) and the attacker forfeits.
- **No stalling.** Each turn has a deadline. Missing it lets the opponent call `claimTimeoutWin`.
- **Any client can push the game forward.** `resolve`, `resolveSetup` and `settle` are permissionless. The frontend
  calls them for you, so the game never waits for one particular player.

---

## Architecture

```mermaid
sequenceDiagram
    actor A as Player A (browser)
    actor B as Player B (browser)
    participant C as HiddenRanks.sol
    participant Z as Zama FHEVM<br/>(coprocessor + KMS)

    A->>A: encrypt 10 ranks (Zama SDK)
    A->>C: commitSetup(encRanks, proof, squares)
    B->>C: commitSetup(encRanks, proof, squares)
    C->>Z: histogram check → ebool valid (public)
    Note over C,Z: coin flip FHE.randEbool() drawn at join,<br/>revealed only now
    A->>Z: publicDecrypt(valid0, valid1, coin)
    Z-->>A: cleartexts + KMS proof
    A->>C: resolveSetup(cleartexts, proof)
    Note over A,C: game is Active, coin winner moves first
    A->>Z: userDecrypt(own ranks) → shown only to A
    A->>C: move(from, to) onto an enemy piece
    C->>Z: _fight(atk, def) → euint8 outcome (public)
    B->>Z: publicDecrypt(outcome)
    B->>C: resolve(cleartexts, proof): pieces removed/moved
    Note over A,C: …flag captured, timeout or resign…
    A->>C: settle(cheat flags, proof): winner final
```

```
contracts/HiddenRanks.sol           the game: lobby, setup check, moves, _fight, settlement
contracts/test/HiddenRanksHarness   exposes _fight to unit tests
test/HiddenRanks.ts                 56 tests on the FHEVM mock
test/Benchmark.ts                   gas / FHE ops / HCU per action (BENCH=1)
frontend/src/fhe/                   3-method FHE adapter: Zama SDK (Sepolia) or mock-utils (local)
frontend/src/game/                  rules mirrored from the contract, hooks, automation
frontend/src/screens/               Lobby → Setup → Battle → Game over
frontend/e2e/                       Playwright: two players play a whole game in the browser
docs/                               decisions, Zama API notes, benchmarks
```

The frontend talks to FHE through one small interface ([`frontend/src/fhe/types.ts`](frontend/src/fhe/types.ts)):
`encryptU8`, `userDecrypt` and `publicDecrypt`. On Sepolia it uses `@zama-fhe/sdk`; on a local Hardhat node it uses
`@fhevm/mock-utils`. The screens are the same in both cases.

**Making encrypted state feel simple.**

- Your own pieces show their ranks, decrypted in the browser. Enemy pieces show a "?".
- After a fight a banner shows the revealed outcome.
- Setup has a one-click valid layout and a random layout.
- The UI only offers legal moves, so you never trip your own cheat flag by accident.
- Decryption, fight resolution and settlement happen automatically; you never call `resolve` yourself.

---

## Run it

Requires Node 20+ and npm 11 (the frontend lock file is written by npm 11).

```bash
npm install
npm run compile
npm test                 # 56 contract tests on the FHEVM mock
npm run coverage
npm run bench            # regenerates docs/benchmarks.md
```

**Play locally in the browser** (no wallet extension needed):

```bash
npm run node:local                       # terminal 1: Hardhat FHEVM mock node, deploys HiddenRanks
cd frontend && npm install && npm run dev:local   # terminal 2: http://localhost:5173
```

Open two browser tabs and connect "Local player 1" and "Local player 2". Other checks:

```bash
cd frontend
npm test                 # unit tests (rules mirror the contract)
npm run e2e:local        # Playwright: full game, two players
```

**Sepolia:**

```bash
cp .env.example .env     # PRIVATE_KEY with Sepolia ETH (+ optional PRIVATE_KEY_2); never commit it
npm run deploy:sepolia   # writes deployments/sepolia/
npm run verify:sepolia   # Sourcify
npm run smoke:sepolia    # optional: one scripted game between the two keys
cd frontend && npm run dev   # the frontend defaults to the deployed address
```

---

## Tests

| Suite                      | What it covers                                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_fight rules` (16)        | Every special case through a harness: Spy vs Marshal both ways, Miner vs Bomb, Bombs vs everything else, equal ranks, flag capture                            |
| `first move`               | The coin decides the turn and both players win it across games, it can't be decrypted before both commits, a forged coin is rejected                          |
| `lobby and setup`          | Valid and invalid armies, the rank-16 aliasing attack, both armies invalid, squares outside home rows, duplicates, each player decrypts only their own pieces |
| `moves` / `board geometry` | Turn order, diagonals, lakes, jumping, sideways moves, Scout runs, board edges, illegal moves flagged and reported                                            |
| `fights`                   | Scout vs Scout, Miner defuses a Bomb, a Bomb survives, Spy kills the Marshal, illegal attacks, forged outcomes                                                |
| `endings` / `guards`       | Flag capture, the cheat-then-win case, both cheated, forged settlement, resign, timeouts, cancel, every wrong-status call                                     |
| Frontend unit (vitest)     | Move rules and layouts; reads `HiddenRanks.sol` to check that ranks, outcomes, army and lakes match the contract                                              |
| Frontend E2E (Playwright)  | Two browser sessions play lobby → setup → moves → fights → game over against a local node                                                                     |

CI runs lint, formatting, contract tests, coverage, frontend type check, unit tests and build on every PR.

---

## Cost

From [`docs/benchmarks.md`](docs/benchmarks.md):

| Action                  | Gas   | HCU   | HCU depth (limit 5M) |
| ----------------------- | ----- | ----- | -------------------- |
| commitSetup (10 pieces) | 1.96M | 4.48M | 1.97M                |
| quiet move              | 191k  | 158k  | 103k                 |
| attack (fight)          | 461k  | 957k  | 389k                 |
| resolve / settle        | ~105k | none  | none                 |

---

## Roadmap

- **Confidential stakes:** escrow cUSDT (ERC-7984) at `joinGame` and pay the winner in `settle`. The settlement gate
  already exists for this.
- **Bitboards:** pack board state into 64-bit masks to cut gas and FHE ops per move. That makes a bigger board with a
  full-size army affordable.
- **Fog of war:** hide positions too, not just ranks.
- **Rematches and ELO,** recorded on-chain.

## Further reading

- [`docs/decisions.md`](docs/decisions.md): every design decision and why it was made.
- [`docs/zama-notes.md`](docs/zama-notes.md): the exact Zama APIs and versions used.
- [`docs/benchmarks.md`](docs/benchmarks.md): gas, FHE ops and HCU per action.

## License

BSD-3-Clause-Clear (inherited from the Zama FHEVM Hardhat template).
