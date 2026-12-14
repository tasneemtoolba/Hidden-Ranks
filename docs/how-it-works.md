# How Hidden Ranks works, under the hood

The README gives the 30-second version. This page has the details: the rules, the confidentiality and fairness design,
and a report on where time and gas go on Sepolia, with measured numbers.

**Where the numbers come from:**

- **Full game:** Sepolia game #7 (`npm run simulate:sepolia`, two browsers on the live site), recorded in
  [`deployments/sepolia/simulation-game-7.json`](../deployments/sepolia/simulation-game-7.json).
- **Scripted game:** game #5 (`npm run smoke:sepolia`), recorded in
  [`deployments/sepolia/smoke-test.json`](../deployments/sepolia/smoke-test.json).
- **SDK timings:** a read-only measurement with `@zama-fhe/sdk` 3.9.2 in Node. It wraps `fetch` to time and size every
  request, and sends no transactions.
- **HCU and FHE operation counts:** [`benchmarks.md`](benchmarks.md), from the FHEVM mock.

---

## 1. The game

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

The board is 8×8 with four lakes. Higher rank wins, and equal ranks both die.

How a game goes:

1. **Lobby.** `createGame` creates the game. `joinGame` joins it and draws the encrypted coin flip.
2. **Setup.** Each player encrypts 10 ranks in the browser and calls `commitSetup(encRanks, proof, squares)`.
3. **Army check.** The contract checks each army under encryption. One bit per player ("this army is valid") and the
   coin flip are publicly decrypted, then `resolveSetup` starts the game.
4. **Play.** `move(from, to)` makes a move. Moving onto an enemy piece starts a fight: the encrypted outcome is publicly
   decrypted and applied by `resolve`.
5. **Settlement.** Every ending goes through `settle`, which checks both encrypted cheat flags first.

## 2. Confidentiality design

| Data                                      | Who can read it                                    |
| ----------------------------------------- | -------------------------------------------------- |
| Piece positions, whose turn, move history | Everyone. The board is public, as in the real game |
| Each piece's rank (`euint8`)              | Only its owner (`FHE.allow(rank, owner)`)          |
| Army validity (1 bit per player)          | Public after setup                                 |
| Fight outcome (0–4)                       | Public: the only thing a fight reveals             |
| Each player's "has cheated" flag          | Public, so the opponent can prove a violation      |

**The fight is pure `select` logic, with no branching on secrets.** The contract computes every rule and keeps the one
that applies. The winning piece keeps its own ciphertext handle, so its rank is never exposed:

```solidity
euint8 ordinary = FHE.select(FHE.eq(atk, def), BOTH_DIE, FHE.select(FHE.gt(atk, def), ATTACKER_WINS, DEFENDER_WINS));
outcome = FHE.select(spyKillsMarshal, ATTACKER_WINS, ordinary);
outcome = FHE.select(defIsBomb, FHE.select(atkIsMiner, ATTACKER_WINS, DEFENDER_WINS), outcome);
outcome = FHE.select(defIsFlag, FLAG_CAPTURED, outcome);
```

**The army check uses a packed histogram.** It adds `1 << (4·rank)` into a single `euint64` and makes one `FHE.eq`
against the expected army. A `< 16` range check stops a rank from aliasing into another. This takes 75 FHE ops, where
per-rank counters would take about 240.

**Some rules depend on hidden ranks.** "Bombs and Flags can't move" and "only Scouts move more than one square" can't be
enforced openly without revealing the rank. Each move instead ORs into an encrypted per-player cheat flag.

## 3. Fairness

- **First move.** `FHE.randEbool()` is drawn at join. It stays encrypted, and not even publicly decryptable, until both
  armies are committed. It is revealed in the same KMS proof as the army check.
- **Every decryption the contract acts on is proven.** The contract only applies a decrypted value with a valid KMS
  signature (`FHE.checkSignatures`). Forged outcomes, coins and settlements revert, and tests cover each.
- **Cheat-proof settlement.** Flag capture, resignation, timeout and an invalid army only provisionally end the game.
  `settle` then decrypts both cheat flags: a winner who cheated loses to a clean opponent, and if both cheated it's a
  draw. The opponent can also call `reportIllegal` as soon as a flag turns true.
- **No stalling.** Every turn has a deadline (`claimTimeoutWin`). `resolve`, `resolveSetup` and `settle` are
  permissionless, so no player can hold the game hostage.

---

## 4. Under the hood: where the time and gas go (measured on Sepolia)

### 4.1 Setup, step by step ("Encrypt & commit" → "army committed")

| Stage                                                 | Where                 |                                 Time | Notes                                                                        |
| ----------------------------------------------------- | --------------------- | -----------------------------------: | ---------------------------------------------------------------------------- |
| Load the TFHE WASM                                    | browser               |                in the bundle (below) | `tfhe_bg.wasm` is 4.7 MB, shipped base64 in JS; the encrypt worker is 4.9 MB |
| Fetch the key URLs (`GET /v2/keyurl`)                 | Zama relayer          |                          0.24–0.41 s | 578 B                                                                        |
| Fetch the FHE public key                              | Zama S3               |                          0.63–0.74 s | 33 KB                                                                        |
| Fetch the CRS (public parameters for the ZK proof)    | Zama S3               |                        **3.4–4.0 s** | **4.57 MB**: the biggest cold-start cost                                     |
| Encrypt 10 values and build the ZK proof of knowledge | our side (CPU / WASM) |                      **≈ 3.8–4.5 s** | warm runs take 4.2–4.9 s in total, of which ~0.4 s is the relayer            |
| Relayer input proof (`POST /v2/input-proof` + poll)   | Zama relayer          |                          0.41–0.59 s | sends 38 KB, gets back the handles and coprocessor signatures                |
| **Total encryption**                                  |                       | **10.4–11.2 s cold, 4.2–4.9 s warm** | SDK in Node; matches the browser                                             |
| Wallet signature, then the tx mined                   | wallet / Sepolia      |                                ≈ 9 s | one Sepolia block (5.1–17.6 s across runs)                                   |
| Click → committed, in the browser                     | end to end            |                          27.2–37.5 s | game #7: player 1 27.2 s, player 2 37.5 s                                    |
| Setup check: decrypt both validity bits and the coin  | Zama KMS              |                                5.4 s | one public decryption, first try                                             |
| `resolveSetup` mined                                  | Sepolia               |                                5–9 s |                                                                              |
| Each player decrypts their own 10 ranks               | Zama KMS              |                                5.9 s | one EIP-712 permit signature, then a single batched user decryption          |

**Where the time goes.** On a cold start, about 40% is downloading the 4.6 MB CRS (Zama's side, on S3) and about 40% is
local proving (our side, in WASM). After that, about 90% of each encryption is local proving. The relayer is fast (about
0.4 s). Most of the 27–37 s wall time in the browser is two Sepolia blocks plus the proving.

### 4.2 Encryption size, and whether packing would help

We send **10 encrypted `euint8` inputs in one bundle with one input proof**: 10 handles and a 518-byte `inputProof`. The
request to the relayer is 38 KB.

| Bundle                                | Encryption time (warm) | `inputProof` | Relayer request |
| ------------------------------------- | ---------------------: | -----------: | --------------: |
| 10 × `euint8` (today)                 |              4.2–4.9 s |        518 B |           38 KB |
| 1 × `euint64` packing ten 4-bit ranks |              4.5–4.9 s |        230 B |           38 KB |
| 1 × `euint8` (for comparison)         |                  6.2 s |            – |           38 KB |

**Packing doesn't speed encryption up.** The ZK proof has a fixed minimum size, so one value costs as much to prove as
ten. Packing would save 288 bytes of calldata (about 4.6k gas) and 9 `VerifyInput`s. But every piece needs its own
handle (pieces move and fight separately), so the contract would have to unpack with about 20 extra FHE ops (shift and
mask ×10). Net: **not worth it.** The current bundle is already the efficient shape.

### 4.3 On-chain FHE work

| Action                              | FHE ops | HCU (mock) | Gas on Sepolia | Main operations                                                                                              |
| ----------------------------------- | ------: | ---------: | -------------: | ------------------------------------------------------------------------------------------------------------ |
| `joinGame` (incl. coin flip)        |       3 |     19,064 |        931,383 | `Rand`, `TrivialEncrypt` ×2                                                                                  |
| `commitSetup` (10 pieces)           |      75 |  4,480,704 |    5.41M–5.68M | `Shl` ×20, `TrivialEncrypt` ×12, `VerifyInput` ×10, `Cast` ×10, `Add` ×10, `BitOr` ×10, `Lt`, `Eq`, `BitAnd` |
| `move`, quiet                       |     2–4 |    79–158k |      528k–543k | `Eq` ×2, `BitOr` ×2 (Flag/Bomb check), or `Ne`+`BitOr` for a Scout run                                       |
| `move`, attack                      |      24 |    957,160 |     955k–1.03M | `Eq` ×8, `IfThenElse` ×7, `TrivialEncrypt` ×5, `BitOr` ×2, `BitAnd`, `Gt`                                    |
| `resolve`, `resolveSetup`, `settle` |       0 |          0 |      382k–414k | KMS signature check (`FHE.checkSignatures`) plus state updates                                               |

**Why `commitSetup` costs about 5.4M gas on Sepolia** (1.96M on the mock): on the real chain, every FHE operation is a
call into the FHEVM executor, which writes the result handle and its ACL entries to storage and emits an event for the
coprocessor. With 75 ops plus 20 `allow` / `allowThis` grants for the 10 pieces, that's about 70k gas per op. The 10
`VerifyInput`s also check the coprocessor signatures on the input proof. The biggest costs:

1. The 20 `Shl` and 10 `Add` of the histogram.
2. The 12 `TrivialEncrypt`s of constants.
3. The 10 ACL grant pairs.

**How to reduce it:**

- Hoist `FHE.asEuint64(1)` and the other constants out of the loop. That saves about 10 `TrivialEncrypt`s, about 0.7M
  gas.
- Replace `shl(1, shl(r, 2))` with one shift by a precomputed `4·r`. The input could even be the nibble offset directly,
  saving 10 `Shl`s (about 0.7M gas).
- Grant `allow` per player once over a packed board (roadmap: bitboards).

### 4.4 Decryption

| Decryption                                        | Measured time | Notes                                                                      |
| ------------------------------------------------- | ------------: | -------------------------------------------------------------------------- |
| Public decryption, 1 handle                       |     2.3–3.3 s | relayer HTTP is about 0.2 s; the rest is KMS threshold signing and polling |
| Public decryption, 3 handles batched              |        2.55 s | setup check: both validity bits and the coin                               |
| Public decryption, 5 handles batched              |        2.76 s | **batching is almost free**                                                |
| User decryption, 1 handle (incl. permit)          |        2.71 s | generates a keypair and signs the EIP-712 permit                           |
| User decryption, 9 handles batched                |        4.28 s | response is 214 KB (about 23 KB of KMS shares per handle)                  |
| A fight in the browser, attack → result on screen |   20.4–23.5 s | ≈ 9 s attack block + ≈ 3 s decryption + ≈ 9 s `resolve` block              |

We already batch everything that can be batched: the setup check (3 values), settlement (2 cheat flags) and user
decryption (the whole army). A fight needs its own decryption, because the next move depends on its outcome.

### 4.5 Caching

- **App bundle.** Vite emits content-hashed files, but Vercel serves `/assets/*` with
  `cache-control: max-age=0, must-revalidate`. Every visit revalidates about 9 MB of JS and WASM. A
  `Cache-Control: immutable` header for `/assets/*` would fix it (see the optimisations).
- **FHE public key and CRS.** The relayer SDK keeps the key URLs and keys in an in-memory cache (`keyurlCache`). Across
  page loads it **downloads the 4.6 MB CRS and the 33 KB public key again**, so every new tab pays about 4 s before its
  first encryption.
- **Decryption permit.** Stored in IndexedDB (`permitStorage`). One signature per session, and decrypted values are
  cached (a repeated user decryption took 0.1 s).

### 4.6 Friction with Zama's tooling (feedback)

1. **Gateway ACL lag after a grant.** Right after `commitSetup` (which calls `FHE.allow`), a user decryption fails with
   "account … is not entitled to decrypt" for a few blocks. No error code says "retry later", so we pattern-match the
   message and retry. A typed, retryable error, or a documented settle delay, would help.
2. **The CRS isn't persisted.** 4.6 MB is downloaded on every page load. An opt-in IndexedDB / Cache API store in the
   SDK would make warm starts instant.
3. **Sourcify verification.** `hardhat-verify`'s Sourcify path calls the removed v1 API (404). We wrote a small v2
   client (`scripts/verify-sourcify.mts`).
4. **Mock vs real gas.** The Hardhat mock reports about 2–3× less gas than Sepolia (`commitSetup`: 1.96M vs 5.4M).
   Benchmarks from the mock understate real costs; a "Sepolia gas profile" in the plugin would help.
5. **The Node SDK keeps the process alive.** Scripts have to `process.exit()`, because `dispose()` doesn't close every
   handle.
6. **Proving time is opaque.** There's no progress callback for the 4–5 s local proof, so apps can't show a real
   progress bar. A `onProgress` hook, or stage timings, would help UX.
7. **Concurrent resolvers waste gas.** Both clients race to submit the same public decryption. The loser's tx reverts
   (about 60k gas each; 6 times in game #7). A recommended submitter pattern in the docs would avoid it.

### 4.7 Top 5 optimisations, ranked by impact versus effort

| #   | Optimisation                                                                              | Impact                                      | Effort | When                      |
| --- | ----------------------------------------------------------------------------------------- | ------------------------------------------- | ------ | ------------------------- |
| 1   | `Cache-Control: immutable` for `/assets/*` on Vercel                                      | about 9 MB saved per repeat visit           | tiny   | can ship now (config)     |
| 2   | One designated submitter for `resolve` / `settle`, the other client as fallback after N s | about 60k gas × 3–6 per game, fewer reverts | small  | can ship now (frontend)   |
| 3   | Hoist constants and merge shifts in `commitSetup`                                         | about 1.4M gas per setup (about 25%)        | small  | needs a redeploy: roadmap |
| 4   | Preload the CRS and key when the setup screen opens                                       | about 4 s off the first "Encrypt & commit"  | small  | roadmap                   |
| 5   | Bitboards: pack ownership and ACL per player                                              | large cuts per move                         | large  | roadmap                   |
