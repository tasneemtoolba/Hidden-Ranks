# Benchmarks

Gas, FHE operation counts and HCU (homomorphic complexity units) per action of `HiddenRanks.sol`.

**How it's measured:** `npx hardhat bench` plays a short game on the in-process Hardhat network in FHEVM mock mode.

- **FHE ops:** counted from the events the FHEVM executor emits, one per operation.
- **HCU and depth:** from the plugin's `fhevm.computeTransactionHCU`, which applies the protocol's HCU price table. The
  protocol caps every transaction at a total HCU budget and at a maximum depth (the longest chain of dependent
  operations).
- **Gas:** host-chain gas on Hardhat. Sepolia gas for the same calls is in the Sepolia section below once measured.

Regenerate: `npx hardhat bench` rewrites the table between the markers.

<!-- BENCH:START -->

| Action                                           |       Gas | FHE ops |       HCU | HCU depth | % of tx HCU limit | Operations                                                                                 |
| ------------------------------------------------ | --------: | ------: | --------: | --------: | ----------------: | ------------------------------------------------------------------------------------------ |
| createGame                                       |   112,199 |       0 |         0 |         0 |                 – | –                                                                                          |
| joinGame (incl. encrypted coin flip)             |   273,230 |       3 |    19,064 |    19,000 |              0.1% | TrivialEncrypt×2, Rand×1                                                                   |
| commitSetup (10 encrypted ranks + army check)    | 1,964,195 |      75 | 4,480,704 | 1,968,032 |             22.4% | Shl×20, TrivialEncrypt×12, VerifyInput×10, Cast×10, Add×10, BitOr×10, Lt×1, Eq×1, BitAnd×1 |
| resolveSetup (verify KMS proof, 2 armies + coin) |   106,166 |       0 |         0 |         0 |                 – | –                                                                                          |
| move: quiet, 1 square                            |   190,767 |       4 |   158,000 |   103,000 |              0.8% | Eq×2, BitOr×2                                                                              |
| move: quiet, Scout 4 squares                     |   178,053 |       2 |    79,000 |    79,000 |              0.4% | Ne×1, BitOr×1                                                                              |
| move: attack (legality + \_fight)                |   461,376 |      24 |   957,160 |   389,000 |              4.8% | Eq×8, IfThenElse×7, TrivialEncrypt×5, BitOr×2, BitAnd×1, Gt×1                              |
| resolve fight (verify KMS proof)                 |   105,883 |       0 |         0 |         0 |                 – | –                                                                                          |
| resign                                           |    42,222 |       0 |         0 |         0 |                 – | –                                                                                          |
| settle (verify both cheat flags)                 |   105,214 |       0 |         0 |         0 |                 – | –                                                                                          |
| \_fight only (harness, incl. 2 input imports)    |   413,191 |      20 |   744,128 |   334,000 |              3.7% | Eq×6, IfThenElse×6, TrivialEncrypt×4, VerifyInput×2, BitAnd×1, Gt×1                        |

Limits per transaction: 20,000,000 HCU, 5,000,000 HCU depth.

<!-- BENCH:END -->

## Reading the numbers

- **Setup is the heaviest action, and it happens once per player.** It imports 10 encrypted inputs and checks the whole
  army with a packed histogram (`hist += 1 << (4·rank)` in one `euint64`, plus a single `< 16` range check). This
  replaces 8 per-rank counters × 10 pieces, about 240 operations of eq/select/add.
- **A quiet move costs at most 4 FHE ops:** a 1-square move checks `rank == Flag` and `rank == Bomb` (2 `eq` + 1 `or`);
  a long move uses a single `ne(rank, Scout)`. Either way, one more `or` folds the result into the public cheat flag.
- **An attack adds `_fight`:** 6 `eq`, 1 `gt`, 1 `and`, 6 `select`s and 4 trivial constants (the harness row). Its cost
  doesn't depend on board size or army size.
- **Resolving a fight, a setup or a settlement costs no FHE ops.** Those calls only verify a KMS signature over an
  already-decrypted value.
