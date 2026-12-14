import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/hardhat-plugin";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { HiddenRanks, HiddenRanksHarness } from "../types";

// Ranks
const FLAG = 0,
  SPY = 1,
  SCOUT = 2,
  MINER = 3,
  CAPTAIN = 6,
  GENERAL = 9,
  MARSHAL = 10,
  BOMB = 11;
// Outcomes
const ATTACKER_WINS = 0,
  DEFENDER_WINS = 1,
  BOTH_DIE = 2,
  FLAG_CAPTURED = 3,
  ILLEGAL_MOVE = 4;
// Status
const S = { Waiting: 1, Setup: 2, SetupCheck: 3, Active: 4, PendingFight: 5, PendingSettlement: 6, Finished: 7 };
const TURN = 600;

type Army = Map<number, number>; // square -> rank
type RankInputs = Parameters<HiddenRanks["commitSetup"]>[1];
type Squares = Parameters<HiddenRanks["commitSetup"]>[3];

/** Player 0's default army (rows 0-1). Row 1 front: Scout Marshal Miner Spy General Captain Scout Bomb. */
function armyA(): Army {
  return new Map([
    [8, SCOUT],
    [9, MARSHAL],
    [10, MINER],
    [11, SPY],
    [12, GENERAL],
    [13, CAPTAIN],
    [14, SCOUT],
    [15, BOMB],
    [0, FLAG],
    [1, BOMB],
  ]);
}
/** Player 1's default army: player 0's mirrored to rows 6-7 (same column per piece). */
function armyB(): Army {
  return new Map([...armyA()].map(([sq, r]) => [(7 - Math.floor(sq / 8)) * 8 + (sq % 8), r]));
}
function swap(army: Army, a: number, b: number): Army {
  const ra = army.get(a),
    rb = army.get(b);
  const out = new Map(army);
  out.delete(a);
  out.delete(b);
  if (ra !== undefined) out.set(b, ra);
  if (rb !== undefined) out.set(a, rb);
  return out;
}

describe("HiddenRanks", function () {
  let alice: HardhatEthersSigner, bob: HardhatEthersSigner, carol: HardhatEthersSigner;
  let game: HiddenRanks;
  let addr: string;

  before(async function () {
    [, alice, bob, carol] = await ethers.getSigners();
  });

  beforeEach(async function () {
    if (!fhevm.isMock) this.skip();
    game = (await (await ethers.getContractFactory("HiddenRanks")).deploy()) as unknown as HiddenRanks;
    addr = await game.getAddress();
  });

  // ───────────── helpers ─────────────

  async function createAndJoin(): Promise<bigint> {
    await game.connect(alice).createGame(TURN);
    const id = await game.gameCount();
    await game.connect(bob).joinGame(id);
    return id;
  }

  async function commit(id: bigint, who: HardhatEthersSigner, army: Army) {
    const input = fhevm.createEncryptedInput(addr, who.address);
    const squares: number[] = [];
    for (const [sq, rank] of army) {
      input.add8(rank);
      squares.push(sq);
    }
    const enc = await input.encrypt();
    return game.connect(who).commitSetup(id, enc.handles as unknown as RankInputs, enc.inputProof, squares as Squares);
  }

  /** Public decryption; identical handles are requested once, as the contract expects. */
  async function publicProof(handles: string[]) {
    const r = await fhevm.publicDecrypt([...new Set(handles)]);
    return { values: r.clearValues, cleartexts: r.abiEncodedClearValues, proof: r.decryptionProof };
  }

  /** Both army flags and the first-move coin, in the order resolveSetup expects. */
  async function setupHandles(id: bigint) {
    const [v0, v1] = await game.getArmyValidHandles(id);
    return [v0, v1, await game.getFirstMoveHandle(id)];
  }

  async function resolveSetup(id: bigint) {
    const { cleartexts, proof } = await publicProof(await setupHandles(id));
    await game.resolveSetup(id, cleartexts, proof);
  }

  /**
   * A started game where player 0 (alice) won the coin flip, so scripted tests can open with her move.
   * The first mover is random, so this replays setup until the encrypted coin says so.
   */
  async function startGame(a: Army = armyA(), b: Army = armyB()): Promise<bigint> {
    for (let attempt = 0; attempt < 40; attempt++) {
      const id = await createAndJoin();
      await commit(id, alice, a);
      await commit(id, bob, b);
      await resolveSetup(id);
      if (Number((await game.getGame(id)).turn) === 0) return id;
    }
    throw new Error("player 0 never won the coin flip");
  }

  /** Plays a move; if it starts a fight, publicly decrypts and resolves it. Returns the outcome or null. */
  async function play(id: bigint, who: HardhatEthersSigner, from: number, to: number): Promise<number | null> {
    await game.connect(who).move(id, from, to);
    if (Number((await game.getGame(id)).status) !== S.PendingFight) return null;
    const handle = await game.getPendingOutcomeHandle(id);
    const { cleartexts, proof } = await publicProof([handle]);
    await game.connect(carol).resolve(id, cleartexts, proof); // anyone can resolve
    return Number(BigInt(ethers.AbiCoder.defaultAbiCoder().decode(["uint256"], cleartexts)[0]));
  }

  async function cheatFlags(id: bigint): Promise<[boolean, boolean]> {
    const [c0, c1] = await game.getCheatHandles(id);
    const { values } = await publicProof([c0, c1]);
    return [Boolean(values[c0 as `0x${string}`]), Boolean(values[c1 as `0x${string}`])];
  }

  async function settle(id: bigint) {
    const [c0, c1] = await game.getCheatHandles(id);
    const { cleartexts, proof } = await publicProof([c0, c1]);
    await game.connect(carol).settle(id, cleartexts, proof);
    return game.getGame(id);
  }

  async function status(id: bigint) {
    return Number((await game.getGame(id)).status);
  }

  // ───────────── _fight (unit, via harness) ─────────────

  describe("_fight rules", function () {
    let harness: HiddenRanksHarness;
    let hAddr: string;

    beforeEach(async function () {
      harness = (await (
        await ethers.getContractFactory("HiddenRanksHarness")
      ).deploy()) as unknown as HiddenRanksHarness;
      hAddr = await harness.getAddress();
    });

    const cases: [string, number, number, number][] = [
      ["Spy attacks Marshal: Spy wins", SPY, MARSHAL, ATTACKER_WINS],
      ["Marshal attacks Spy: Marshal wins", MARSHAL, SPY, ATTACKER_WINS],
      ["Spy attacks General: General wins", SPY, GENERAL, DEFENDER_WINS],
      ["General attacks Spy: General wins", GENERAL, SPY, ATTACKER_WINS],
      ["Miner attacks Bomb: Miner defuses it", MINER, BOMB, ATTACKER_WINS],
      ["Marshal attacks Bomb: Marshal dies", MARSHAL, BOMB, DEFENDER_WINS],
      ["Scout attacks Bomb: Scout dies", SCOUT, BOMB, DEFENDER_WINS],
      ["Spy attacks Bomb: Spy dies", SPY, BOMB, DEFENDER_WINS],
      ["Scout attacks Scout: both die", SCOUT, SCOUT, BOTH_DIE],
      ["Marshal attacks Marshal: both die", MARSHAL, MARSHAL, BOTH_DIE],
      ["Captain attacks General: General wins", CAPTAIN, GENERAL, DEFENDER_WINS],
      ["General attacks Captain: General wins", GENERAL, CAPTAIN, ATTACKER_WINS],
      ["Miner attacks Scout: Miner wins", MINER, SCOUT, ATTACKER_WINS],
      ["Scout attacks Flag: flag captured", SCOUT, FLAG, FLAG_CAPTURED],
      ["Spy attacks Flag: flag captured", SPY, FLAG, FLAG_CAPTURED],
      ["Marshal attacks Flag: flag captured", MARSHAL, FLAG, FLAG_CAPTURED],
    ];

    for (const [name, atk, def, expected] of cases) {
      it(name, async function () {
        const enc = await fhevm.createEncryptedInput(hAddr, alice.address).add8(atk).add8(def).encrypt();
        await harness.connect(alice).fight(enc.handles[0], enc.handles[1], enc.inputProof);
        const out = await fhevm.userDecryptEuint(FhevmType.euint8, await harness.lastOutcome(), hAddr, alice);
        expect(Number(out)).to.eq(expected);
      });
    }
  });

  // ───────────── lobby & setup ─────────────

  describe("lobby and setup", function () {
    it("starts when both armies are valid", async function () {
      const id = await startGame();
      const g = await game.getGame(id);
      expect(Number(g.status)).to.eq(S.Active);
      expect(Number(g.turn)).to.eq(0);
      const board = await game.getBoard(id);
      expect(board.filter((o) => Number(o) === 1).length).to.eq(10);
      expect(board.filter((o) => Number(o) === 2).length).to.eq(10);
    });

    it("lets each player decrypt only their own pieces", async function () {
      const id = await startGame();
      const handles = await game.getRankHandles(id);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, handles[9], addr, alice)).to.eq(BigInt(MARSHAL));
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, handles[49], addr, bob)).to.eq(BigInt(MARSHAL));
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, handles[49], addr, alice)).to.be.rejected;
      await expect(fhevm.userDecryptEuint(FhevmType.euint8, handles[9], addr, bob)).to.be.rejected;
    });

    it("an invalid army (3 Scouts, no Miner) forfeits", async function () {
      const bad = armyB();
      bad.set(50, SCOUT); // Miner -> Scout
      const id = await startGame(armyA(), bad);
      const g = await game.getGame(id);
      expect(Number(g.status)).to.eq(S.PendingSettlement);
      expect(Number(g.provisionalWinner)).to.eq(0);
      const done = await settle(id);
      expect(Number(done.status)).to.eq(S.Finished);
      expect(done.draw).to.eq(false);
      expect(Number(done.winner)).to.eq(0);
    });

    it("rejects an out-of-range rank that would alias a valid one (16 in place of the Flag)", async function () {
      const bad = armyA();
      bad.set(0, 16); // 16 << 2 wraps to a 0 shift in the packed histogram; the < 16 check must catch it
      const id = await startGame(bad, armyB());
      const g = await game.getGame(id);
      expect(Number(g.status)).to.eq(S.PendingSettlement);
      expect(Number(g.provisionalWinner)).to.eq(1);
    });

    it("both armies invalid is a draw", async function () {
      const a = armyA();
      a.set(0, MARSHAL);
      const b = armyB();
      b.set(56, MARSHAL);
      const id = await startGame(a, b);
      const g = await game.getGame(id);
      expect(Number(g.status)).to.eq(S.Finished);
      expect(g.draw).to.eq(true);
    });

    it("rejects squares outside your home rows and duplicate squares", async function () {
      const id = await createAndJoin();
      const outside = swap(armyA(), 0, 16); // flag on row 2
      await expect(commit(id, alice, outside)).to.be.revertedWithCustomError(game, "BadSquare");
      const enemyRows = armyB(); // player 0 placing on player 1's rows
      await expect(commit(id, alice, enemyRows)).to.be.revertedWithCustomError(game, "BadSquare");

      const input = fhevm.createEncryptedInput(addr, alice.address);
      for (let i = 0; i < 10; i++) input.add8(SCOUT);
      const enc = await input.encrypt();
      await expect(
        game
          .connect(alice)
          .commitSetup(id, enc.handles as unknown as RankInputs, enc.inputProof, [0, 0, 1, 2, 3, 4, 5, 6, 7, 8]),
      ).to.be.revertedWithCustomError(game, "BadSquare");
    });

    it("only the two players can commit, once each", async function () {
      const id = await createAndJoin();
      await expect(commit(id, carol, armyA())).to.be.revertedWithCustomError(game, "NotPlayer");
      await commit(id, alice, armyA());
      await expect(commit(id, alice, armyA())).to.be.revertedWithCustomError(game, "BadStatus");
    });

    it("creator cannot join their own game", async function () {
      await game.connect(alice).createGame(TURN);
      await expect(game.connect(alice).joinGame(1)).to.be.revertedWithCustomError(game, "NotPlayer");
    });
  });

  // ───────────── moves ─────────────

  describe("moves", function () {
    it("legal quiet moves keep both cheat flags false", async function () {
      const id = await startGame();
      await play(id, alice, 12, 20); // General one step
      await play(id, bob, 48, 16); // Scout runs 4 squares down column 0
      await play(id, alice, 9, 17); // Marshal one step
      expect(await cheatFlags(id)).to.deep.eq([false, false]);
      const board = await game.getBoard(id);
      expect(Number(board[20])).to.eq(1);
      expect(Number(board[16])).to.eq(2);
      expect(Number(board[48])).to.eq(0);
    });

    it("the moving piece keeps its ciphertext handle", async function () {
      const id = await startGame();
      const before = (await game.getRankHandles(id))[12];
      await play(id, alice, 12, 20);
      expect((await game.getRankHandles(id))[20]).to.eq(before);
    });

    it("enforces turn order and players", async function () {
      const id = await startGame();
      await expect(game.connect(bob).move(id, 52, 44)).to.be.revertedWithCustomError(game, "NotYourTurn");
      await expect(game.connect(carol).move(id, 12, 20)).to.be.revertedWithCustomError(game, "NotPlayer");
      await expect(game.connect(alice).move(id, 52, 44)).to.be.revertedWithCustomError(game, "BadSquare");
    });

    it("rejects diagonal moves, lakes and jumping over pieces", async function () {
      const id = await startGame();
      await expect(game.connect(alice).move(id, 8, 17)).to.be.revertedWithCustomError(game, "BadMove");
      await expect(game.connect(alice).move(id, 8, 56)).to.be.revertedWithCustomError(game, "BadMove"); // over 48
      await play(id, alice, 10, 18); // Miner toward the lake column
      await play(id, bob, 52, 44);
      await expect(game.connect(alice).move(id, 18, 26)).to.be.revertedWithCustomError(game, "BadMove"); // lake
    });

    it("a non-Scout moving two squares is flagged, and the opponent can report it", async function () {
      const id = await startGame();
      await play(id, alice, 12, 28); // General moves 2 squares: illegal, but nothing reverts
      expect(await cheatFlags(id)).to.deep.eq([true, false]);

      const [c0] = await game.getCheatHandles(id);
      const { cleartexts, proof } = await publicProof([c0]);
      await expect(game.connect(bob).reportIllegal(id, 1, cleartexts, proof)).to.be.reverted; // wrong handle
      await game.connect(bob).reportIllegal(id, 0, cleartexts, proof);
      expect(await status(id)).to.eq(S.PendingSettlement);
      const done = await settle(id);
      expect(Number(done.winner)).to.eq(1);
    });

    it("reporting a clean player fails", async function () {
      const id = await startGame();
      await play(id, alice, 12, 20);
      const [c0] = await game.getCheatHandles(id);
      const { cleartexts, proof } = await publicProof([c0]);
      await expect(game.connect(bob).reportIllegal(id, 0, cleartexts, proof)).to.be.revertedWithCustomError(
        game,
        "NotCheated",
      );
    });
  });

  // ───────────── first move: encrypted on-chain randomness ─────────────

  describe("first move", function () {
    it("is drawn with FHE.randEbool and revealed with the army check; both players can win it", async function () {
      const seen = new Set<number>();
      for (let i = 0; i < 12 && seen.size < 2; i++) {
        const id = await createAndJoin();
        await commit(id, alice, armyA());
        await commit(id, bob, armyB());
        const coinHandle = await game.getFirstMoveHandle(id);
        await resolveSetup(id);
        const { values } = await publicProof([coinHandle]);
        const creatorFirst = Boolean(values[coinHandle as `0x${string}`]);
        const g = await game.getGame(id);
        expect(Number(g.turn)).to.eq(creatorFirst ? 0 : 1);
        seen.add(Number(g.turn));
      }
      expect([...seen].sort()).to.deep.eq([0, 1]);
    });

    it("stays secret until both armies are committed", async function () {
      const id = await createAndJoin();
      const coinHandle = await game.getFirstMoveHandle(id);
      await expect(fhevm.publicDecrypt([coinHandle])).to.be.rejected;
      await commit(id, alice, armyA());
      await expect(fhevm.publicDecrypt([coinHandle])).to.be.rejected;
      await commit(id, bob, armyB());
      expect((await fhevm.publicDecrypt([coinHandle])).clearValues).to.have.property(coinHandle);
    });

    it("the GameStarted event names the first player", async function () {
      const id = await createAndJoin();
      await commit(id, alice, armyA());
      await commit(id, bob, armyB());
      const { cleartexts, proof } = await publicProof(await setupHandles(id));
      const tx = game.resolveSetup(id, cleartexts, proof);
      const creatorFirst = ethers.AbiCoder.defaultAbiCoder().decode(["bool", "bool", "bool"], cleartexts)[2];
      await expect(tx)
        .to.emit(game, "GameStarted")
        .withArgs(id, creatorFirst ? 0 : 1);
    });

    it("a forged coin is rejected", async function () {
      const id = await createAndJoin();
      await commit(id, alice, armyA());
      await commit(id, bob, armyB());
      const { cleartexts, proof } = await publicProof(await setupHandles(id));
      const [v0, v1, coin] = ethers.AbiCoder.defaultAbiCoder().decode(["bool", "bool", "bool"], cleartexts);
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool", "bool", "bool"], [v0, v1, !coin]);
      await expect(game.resolveSetup(id, forged, proof)).to.be.reverted;
      await game.resolveSetup(id, cleartexts, proof);
      expect(await status(id)).to.eq(S.Active);
    });
  });

  // ───────────── board geometry ─────────────

  describe("board geometry", function () {
    it("pieces move sideways along a row, both ways", async function () {
      const id = await startGame();
      await play(id, alice, 12, 20); // General up into row 2
      await play(id, bob, 52, 44);
      await play(id, alice, 20, 21); // right
      await play(id, bob, 44, 36);
      await play(id, alice, 21, 20); // left
      expect(await cheatFlags(id)).to.deep.eq([false, false]);
      expect(Number((await game.getBoard(id))[20])).to.eq(1);
    });

    it("a Scout runs sideways across empty squares, but not over a piece or a lake", async function () {
      const id = await startGame();
      await play(id, alice, 14, 22); // Scout up into row 2
      await play(id, bob, 52, 44);
      await play(id, alice, 22, 16); // six squares left along row 2
      await play(id, bob, 44, 36);
      expect(await cheatFlags(id)).to.deep.eq([false, false]);

      await play(id, alice, 16, 24); // up into row 3, next to the c4 lake
      await play(id, bob, 36, 28);
      await expect(game.connect(alice).move(id, 24, 31)).to.be.revertedWithCustomError(game, "BadMove"); // over c4
      await expect(game.connect(alice).move(id, 24, 29)).to.be.revertedWithCustomError(game, "BadMove"); // into f4
      await play(id, alice, 24, 25); // one step right is fine
      expect(await cheatFlags(id)).to.deep.eq([false, false]);
    });

    it("rejects squares off the board and moving onto your own piece", async function () {
      const id = await startGame();
      await expect(game.connect(alice).move(id, 64, 56)).to.be.revertedWithCustomError(game, "BadSquare");
      await expect(game.connect(alice).move(id, 8, 64)).to.be.revertedWithCustomError(game, "BadSquare");
      await expect(game.connect(alice).move(id, 8, 9)).to.be.reverted; // own Marshal on b2
      await expect(game.connect(alice).move(id, 8, 8)).to.be.reverted; // no move at all
    });

    it("all four lakes are blocked", async function () {
      for (const sq of [26, 29, 34, 37]) expect(await game.isLake(sq)).to.eq(true);
      for (const sq of [25, 27, 28, 30, 33, 35, 36, 38]) expect(await game.isLake(sq)).to.eq(false);
    });
  });

  // ───────────── guards ─────────────

  describe("guards", function () {
    it("turn duration must be between one minute and one day", async function () {
      await expect(game.connect(alice).createGame(59)).to.be.revertedWithCustomError(game, "BadMove");
      await expect(game.connect(alice).createGame(86401)).to.be.revertedWithCustomError(game, "BadMove");
      await game.connect(alice).createGame(60);
      await game.connect(alice).createGame(86400);
      expect(await game.gameCount()).to.eq(2n);
    });

    it("every action checks the game status", async function () {
      await game.connect(alice).createGame(TURN);
      const waiting = await game.gameCount();
      await expect(commit(waiting, alice, armyA())).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.connect(alice).resign(waiting)).to.be.revertedWithCustomError(game, "BadStatus");

      const setup = await createAndJoin();
      await expect(game.connect(carol).joinGame(setup)).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.resolveSetup(setup, "0x", "0x")).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.connect(alice).move(setup, 8, 16)).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.reportIllegal(setup, 0, "0x", "0x")).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.connect(alice).cancel(setup)).to.be.revertedWithCustomError(game, "BadStatus");

      const active = await startGame();
      await expect(commit(active, alice, armyA())).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.resolve(active, "0x", "0x")).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.settle(active, "0x", "0x")).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.reportIllegal(active, 2, "0x", "0x")).to.be.revertedWithCustomError(game, "NotPlayer");

      await game.connect(alice).resign(active);
      await expect(game.connect(alice).move(active, 8, 16)).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.connect(bob).resign(active)).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.connect(bob).claimTimeoutWin(active)).to.be.reverted;
      await settle(active);
      await expect(game.settle(active, "0x", "0x")).to.be.revertedWithCustomError(game, "BadStatus");
    });

    it("a player can resign during setup", async function () {
      const id = await createAndJoin();
      await game.connect(bob).resign(id);
      expect(Number((await settle(id)).winner)).to.eq(0);
    });

    it("a setup nobody committed to can be cancelled after the deadline, as a draw", async function () {
      const id = await createAndJoin();
      await expect(game.connect(alice).cancel(id)).to.be.revertedWithCustomError(game, "BadStatus"); // too early
      await time.increase(TURN + 1);
      await expect(game.connect(alice).claimTimeoutWin(id)).to.be.revertedWithCustomError(game, "BadStatus");
      await expect(game.connect(carol).cancel(id)).to.be.revertedWithCustomError(game, "NotPlayer");
      await game.connect(bob).cancel(id);
      const g = await game.getGame(id);
      expect(Number(g.status)).to.eq(S.Finished);
      expect(g.draw).to.eq(true);
    });
  });

  // ───────────── fights on the board ─────────────

  describe("fights", function () {
    it("Scout vs Scout at range: both removed", async function () {
      const id = await startGame();
      expect(await play(id, alice, 8, 48)).to.eq(BOTH_DIE);
      const board = await game.getBoard(id);
      expect(Number(board[8])).to.eq(0);
      expect(Number(board[48])).to.eq(0);
      expect(Number((await game.getGame(id)).turn)).to.eq(1);
    });

    it("Miner defuses a Bomb and moves in with its own handle", async function () {
      const a = swap(armyA(), 10, 14); // Miner to column 6
      const b = swap(armyB(), 54, 55); // Bomb to column 6
      const id = await startGame(a, b);
      const minerHandle = (await game.getRankHandles(id))[14];
      await play(id, alice, 14, 22);
      await play(id, bob, 51, 43);
      await play(id, alice, 22, 30);
      await play(id, bob, 43, 51);
      await play(id, alice, 30, 38);
      await play(id, bob, 51, 43);
      await play(id, alice, 38, 46);
      await play(id, bob, 43, 51);
      expect(await play(id, alice, 46, 54)).to.eq(ATTACKER_WINS);
      const handles = await game.getRankHandles(id);
      expect(handles[54]).to.eq(minerHandle);
      expect(Number((await game.getBoard(id))[54])).to.eq(1);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, handles[54], addr, alice)).to.eq(BigInt(MINER));
    });

    it("a Bomb destroys a General and stays put", async function () {
      const b = swap(armyB(), 52, 55); // Bomb to column 4
      const id = await startGame(armyA(), b);
      const bombHandle = (await game.getRankHandles(id))[52];
      await play(id, alice, 12, 20);
      await play(id, bob, 51, 43);
      await play(id, alice, 20, 28);
      await play(id, bob, 43, 51);
      await play(id, alice, 28, 36);
      await play(id, bob, 51, 43);
      await play(id, alice, 36, 44);
      await play(id, bob, 43, 51);
      expect(await play(id, alice, 44, 52)).to.eq(DEFENDER_WINS);
      const board = await game.getBoard(id);
      expect(Number(board[44])).to.eq(0);
      expect(Number(board[52])).to.eq(2);
      expect((await game.getRankHandles(id))[52]).to.eq(bombHandle);
    });

    it("Spy attacks Marshal on the board: Spy wins", async function () {
      const a = swap(armyA(), 11, 14); // Spy to column 6
      const b = swap(armyB(), 49, 54); // Marshal to column 6
      const id = await startGame(a, b);
      await play(id, alice, 14, 22);
      await play(id, bob, 51, 43);
      await play(id, alice, 22, 30);
      await play(id, bob, 43, 51);
      await play(id, alice, 30, 38);
      await play(id, bob, 51, 43);
      await play(id, alice, 38, 46);
      await play(id, bob, 43, 51);
      expect(await play(id, alice, 46, 54)).to.eq(ATTACKER_WINS);
    });

    it("an illegal attack (General charging 5 squares) loses the game", async function () {
      const id = await startGame();
      expect(await play(id, alice, 12, 52)).to.eq(ILLEGAL_MOVE);
      const g = await game.getGame(id);
      expect(Number(g.status)).to.eq(S.PendingSettlement);
      expect(Number(g.provisionalWinner)).to.eq(1);
      expect(Number((await settle(id)).winner)).to.eq(1);
    });

    it("rejects a forged fight outcome", async function () {
      const id = await startGame();
      await game.connect(alice).move(id, 8, 48);
      const { proof } = await publicProof([await game.getPendingOutcomeHandle(id)]);
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [ATTACKER_WINS]);
      await expect(game.resolve(id, forged, proof)).to.be.reverted;
    });
  });

  // ───────────── endings & settlement ─────────────

  describe("endings", function () {
    // Player 1's Flag sits on the front row in column 6, so player 0's Scout can reach it in one move.
    const exposedFlag = () => swap(armyB(), 54, 56);

    it("capturing the Flag wins after settlement", async function () {
      const id = await startGame(armyA(), exposedFlag());
      expect(await play(id, alice, 14, 54)).to.eq(FLAG_CAPTURED);
      expect(await status(id)).to.eq(S.PendingSettlement);
      const done = await settle(id);
      expect(Number(done.status)).to.eq(S.Finished);
      expect(done.draw).to.eq(false);
      expect(Number(done.winner)).to.eq(0);
    });

    it("moves a Bomb, then captures the Flag, and still loses at settlement", async function () {
      const id = await startGame(armyA(), exposedFlag());
      await play(id, alice, 15, 23); // Bomb moves: illegal, nobody reports it
      await play(id, bob, 52, 44);
      expect(await play(id, alice, 14, 54)).to.eq(FLAG_CAPTURED); // legal Scout captures the Flag
      const g = await game.getGame(id);
      expect(Number(g.status)).to.eq(S.PendingSettlement); // not finished until the cheat flags are checked
      expect(Number(g.provisionalWinner)).to.eq(0);
      const done = await settle(id);
      expect(Number(done.status)).to.eq(S.Finished);
      expect(done.draw).to.eq(false);
      expect(Number(done.winner)).to.eq(1); // the win goes to the opponent
    });

    it("both players cheated: draw", async function () {
      const id = await startGame(armyA(), exposedFlag());
      await play(id, alice, 15, 23); // player 0's Bomb moves
      await play(id, bob, 55, 47); // player 1's Bomb moves too
      expect(await play(id, alice, 14, 54)).to.eq(FLAG_CAPTURED);
      const done = await settle(id);
      expect(Number(done.status)).to.eq(S.Finished);
      expect(done.draw).to.eq(true);
    });

    it("settlement cannot be submitted with a forged cheat flag", async function () {
      const id = await startGame(armyA(), exposedFlag());
      await play(id, alice, 15, 23);
      await play(id, bob, 52, 44);
      await play(id, alice, 14, 54);
      const [c0, c1] = await game.getCheatHandles(id);
      const { proof } = await publicProof([c0, c1]);
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(["bool", "bool"], [false, false]);
      await expect(game.settle(id, forged, proof)).to.be.reverted;
    });

    it("resign hands the win to the opponent", async function () {
      const id = await startGame();
      await game.connect(alice).resign(id);
      expect(Number((await settle(id)).winner)).to.eq(1);
    });

    it("timeout: the player who missed the deadline loses", async function () {
      const id = await startGame();
      await play(id, alice, 12, 20);
      await expect(game.connect(alice).claimTimeoutWin(id)).to.be.revertedWithCustomError(game, "TooEarly");
      await time.increase(TURN + 1);
      await expect(game.connect(bob).move(id, 52, 44)).to.be.revertedWithCustomError(game, "DeadlinePassed");
      await expect(game.connect(bob).claimTimeoutWin(id)).to.be.revertedWithCustomError(game, "NotYourTurn");
      await game.connect(alice).claimTimeoutWin(id);
      expect(Number((await settle(id)).winner)).to.eq(0);
    });

    it("setup timeout: the player who committed wins", async function () {
      const id = await createAndJoin();
      await commit(id, alice, armyA());
      await time.increase(TURN + 1);
      await expect(game.connect(bob).claimTimeoutWin(id)).to.be.revertedWithCustomError(game, "BadStatus");
      await game.connect(alice).claimTimeoutWin(id);
      expect(Number((await settle(id)).winner)).to.eq(0);
    });

    it("an unjoined game can be cancelled", async function () {
      await game.connect(alice).createGame(TURN);
      await game.connect(alice).cancel(1);
      expect(await status(1n)).to.eq(S.Finished);
    });
  });
});
