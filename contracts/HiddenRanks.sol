// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint64, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Hidden Ranks
/// @notice A 2-player hidden-rank war game on an 8x8 board. Piece positions are public; ranks are
///         encrypted with FHE. Fights are computed on encrypted ranks and only the outcome is revealed.
/// @dev Squares are numbered `row * 8 + col`. Player 0 (creator) sets up on rows 0-1, player 1 on rows 6-7.
contract HiddenRanks is ZamaEthereumConfig {
    // ───────────────────────────── Ranks & outcomes ─────────────────────────────

    uint8 internal constant FLAG = 0;
    uint8 internal constant SPY = 1;
    uint8 internal constant SCOUT = 2;
    uint8 internal constant MINER = 3;
    uint8 internal constant MARSHAL = 10;
    uint8 internal constant BOMB = 11;

    uint8 internal constant ATTACKER_WINS = 0;
    uint8 internal constant DEFENDER_WINS = 1;
    uint8 internal constant BOTH_DIE = 2;
    uint8 internal constant FLAG_CAPTURED = 3;
    uint8 internal constant ILLEGAL_MOVE = 4;

    uint8 public constant PIECES = 10;

    /// @dev Valid army as a packed histogram: 4 bits per rank, nibble r = number of pieces of rank r.
    ///      Flag x1, Spy x1, Scout x2, Miner x1, Captain(6) x1, General(9) x1, Marshal(10) x1, Bomb(11) x2.
    uint64 internal constant ARMY_HISTOGRAM =
        (1 << (4 * 0)) |
            (1 << (4 * 1)) |
            (2 << (4 * 2)) |
            (1 << (4 * 3)) |
            (1 << (4 * 6)) |
            (1 << (4 * 9)) |
            (1 << (4 * 10)) |
            (2 << (4 * 11));

    // ───────────────────────────── Game state ─────────────────────────────

    enum Status {
        None,
        WaitingForOpponent,
        Setup, // both players commit encrypted armies
        SetupCheck, // army validity is being publicly decrypted
        Active,
        PendingFight, // a fight outcome is being publicly decrypted
        PendingSettlement, // cheat flags are being publicly decrypted before the result is final
        Finished
    }

    struct Game {
        address[2] players;
        Status status;
        uint8 turn; // index of the player to move
        bool[2] committed;
        uint8 provisionalWinner; // set when entering PendingSettlement
        uint8 winner; // 0 or 1; meaningful when Finished && !draw
        bool draw;
        uint32 turnDuration; // seconds
        uint64 deadline; // unix time by which `turn` (or setup) must act
        uint8 pendingFrom;
        uint8 pendingTo;
        uint16 moveCount;
    }

    uint256 public gameCount;
    mapping(uint256 => Game) internal _games;

    /// @dev owner per square: 0 = empty, 1 = player 0, 2 = player 1.
    mapping(uint256 => uint8[64]) internal _owner;
    /// @dev encrypted rank per occupied square. The handle travels with the piece and never changes.
    mapping(uint256 => mapping(uint8 => euint8)) internal _rank;
    /// @dev encrypted "army is valid" flag per player, publicly decrypted once before play.
    mapping(uint256 => ebool[2]) internal _armyValid;
    /// @dev encrypted running "has made an illegal move" flag per player; always publicly decryptable.
    mapping(uint256 => ebool[2]) internal _cheated;
    /// @dev encrypted outcome of the fight being resolved.
    mapping(uint256 => euint8) internal _pendingOutcome;
    /// @dev encrypted coin flip, drawn on-chain at join: true = the creator (player 0) moves first.
    ///      Revealed only after both armies are committed, so nobody can tailor a setup to it.
    mapping(uint256 => ebool) internal _creatorFirst;

    // ───────────────────────────── Events ─────────────────────────────

    event GameCreated(uint256 indexed gameId, address indexed creator, uint32 turnDuration);
    event GameJoined(uint256 indexed gameId, address indexed opponent);
    event SetupCommitted(uint256 indexed gameId, uint8 indexed player, uint8[10] squares);
    event SetupCheckRequested(uint256 indexed gameId, bytes32 valid0, bytes32 valid1, bytes32 creatorFirst);
    event GameStarted(uint256 indexed gameId, uint8 firstPlayer);
    event Moved(uint256 indexed gameId, uint8 indexed player, uint8 from, uint8 to, bytes32 cheatedHandle);
    event FightStarted(uint256 indexed gameId, uint8 indexed attacker, uint8 from, uint8 to, bytes32 outcomeHandle);
    event FightResolved(uint256 indexed gameId, uint8 from, uint8 to, uint8 outcome);
    event CheatReported(uint256 indexed gameId, uint8 indexed cheater);
    event Resigned(uint256 indexed gameId, uint8 indexed player);
    event TimeoutClaimed(uint256 indexed gameId, uint8 indexed claimant);
    event SettlementRequested(uint256 indexed gameId, uint8 provisionalWinner, bytes32 cheated0, bytes32 cheated1);
    event GameFinished(uint256 indexed gameId, bool draw, uint8 winner, address winnerAddress);

    // ───────────────────────────── Errors ─────────────────────────────

    error BadStatus();
    error NotPlayer();
    error NotYourTurn();
    error BadSquare();
    error BadMove();
    error TooEarly();
    error DeadlinePassed();
    error NotCheated();

    // ───────────────────────────── Lobby ─────────────────────────────

    function createGame(uint32 turnDuration) external returns (uint256 gameId) {
        require(turnDuration >= 60 && turnDuration <= 1 days, BadMove());
        gameId = ++gameCount;
        Game storage g = _games[gameId];
        g.players[0] = msg.sender;
        g.turnDuration = turnDuration;
        g.status = Status.WaitingForOpponent;
        emit GameCreated(gameId, msg.sender, turnDuration);
    }

    function joinGame(uint256 gameId) external {
        Game storage g = _games[gameId];
        require(g.status == Status.WaitingForOpponent, BadStatus());
        require(msg.sender != g.players[0], NotPlayer());
        g.players[1] = msg.sender;
        g.status = Status.Setup;
        g.deadline = uint64(block.timestamp) + g.turnDuration;

        // Cheat flags start false and stay publicly decryptable for the whole game.
        for (uint8 p = 0; p < 2; p++) {
            ebool clean = FHE.asEbool(false);
            FHE.allowThis(clean);
            FHE.makePubliclyDecryptable(clean);
            _cheated[gameId][p] = clean;
        }

        // Who moves first: encrypted on-chain randomness, kept secret until both armies are committed.
        ebool coin = FHE.randEbool();
        FHE.allowThis(coin);
        _creatorFirst[gameId] = coin;
        emit GameJoined(gameId, msg.sender);
    }

    // ───────────────────────────── Setup ─────────────────────────────

    /// @notice Place 10 pieces with encrypted ranks on your two home rows.
    /// @param ranks encrypted ranks (encrypted in the browser for this contract and msg.sender)
    /// @param squares public squares for each piece, in the same order
    function commitSetup(
        uint256 gameId,
        externalEuint8[10] calldata ranks,
        bytes calldata proof,
        uint8[10] calldata squares
    ) external {
        Game storage g = _games[gameId];
        require(g.status == Status.Setup, BadStatus());
        uint8 p = _playerIndex(g, msg.sender);
        require(!g.committed[p], BadStatus());

        euint64 histogram = FHE.asEuint64(0);
        euint8 allBits = FHE.asEuint8(0);
        for (uint256 i = 0; i < PIECES; i++) {
            euint8 r = _placePiece(gameId, p, squares[i], FHE.fromExternal(ranks[i], proof));
            // histogram += 1 << (4 * r): adds one to nibble r of a packed rank histogram.
            histogram = FHE.add(histogram, FHE.shl(FHE.asEuint64(1), FHE.shl(r, 2)));
            allBits = FHE.or(allBits, r);
        }

        // Valid iff every rank < 16 (no nibble overflow / shift wrap) and the histogram is exactly the army.
        ebool valid = FHE.and(FHE.lt(allBits, 16), FHE.eq(histogram, ARMY_HISTOGRAM));
        FHE.allowThis(valid);
        _armyValid[gameId][p] = valid;
        g.committed[p] = true;
        emit SetupCommitted(gameId, p, squares);

        if (g.committed[0] && g.committed[1]) _requestSetupCheck(gameId);
    }

    /// @dev Both armies are in: reveal the two validity bits and the first-move coin.
    function _requestSetupCheck(uint256 gameId) internal {
        FHE.makePubliclyDecryptable(_armyValid[gameId][0]);
        FHE.makePubliclyDecryptable(_armyValid[gameId][1]);
        FHE.makePubliclyDecryptable(_creatorFirst[gameId]);
        _games[gameId].status = Status.SetupCheck;
        emit SetupCheckRequested(
            gameId,
            FHE.toBytes32(_armyValid[gameId][0]),
            FHE.toBytes32(_armyValid[gameId][1]),
            FHE.toBytes32(_creatorFirst[gameId])
        );
    }

    /// @notice Anyone can submit the public decryption of both army-validity flags and the first-move coin,
    ///         in that order (`valid0, valid1, creatorFirst`; `valid1` omitted if it shares `valid0`'s handle).
    function resolveSetup(uint256 gameId, bytes calldata cleartexts, bytes calldata proof) external {
        Game storage g = _games[gameId];
        require(g.status == Status.SetupCheck, BadStatus());
        (bool valid0, bool valid1, bool creatorFirst) = _checkSetup(gameId, cleartexts, proof);

        if (valid0 && valid1) {
            g.status = Status.Active;
            g.turn = creatorFirst ? 0 : 1;
            g.deadline = uint64(block.timestamp) + g.turnDuration;
            emit GameStarted(gameId, g.turn);
        } else if (valid0 || valid1) {
            _requestSettlement(gameId, valid0 ? 0 : 1); // an invalid army forfeits
        } else {
            _finish(gameId, true, 0);
        }
    }

    // ───────────────────────────── Play ─────────────────────────────

    /// @notice Move one piece. Moving onto an enemy piece attacks it.
    /// @dev Geometry is checked in plaintext (positions are public). Whether *this piece* may make this move
    ///      depends on its hidden rank, so that check is encrypted and folded into the player's cheat flag.
    function move(uint256 gameId, uint8 from, uint8 to) external {
        Game storage g = _games[gameId];
        require(g.status == Status.Active, BadStatus());
        uint8 p = _playerIndex(g, msg.sender);
        require(p == g.turn, NotYourTurn());
        require(block.timestamp <= g.deadline, DeadlinePassed());

        require(from < 64 && to < 64, BadSquare());
        uint8[64] storage owner = _owner[gameId];
        require(owner[from] == p + 1 && owner[to] != p + 1, BadSquare());
        bool attack = owner[to] != 0;
        ebool illegal = _checkLegality(gameId, p, from, _checkPath(owner, from, to));
        g.moveCount++;
        emit Moved(gameId, p, from, to, FHE.toBytes32(_cheated[gameId][p]));

        if (!attack) {
            _relocate(gameId, from, to);
            _nextTurn(g);
        } else {
            _startFight(gameId, from, to, illegal);
            emit FightStarted(gameId, p, from, to, FHE.toBytes32(_pendingOutcome[gameId]));
        }
    }

    /// @dev Encrypted legality: Flag/Bomb never move; only a Scout may move more than one square.
    ///      The result is OR-ed into the player's public cheat flag. For an honest player it reveals nothing
    ///      the move itself didn't already show (that the piece can move this far).
    function _checkLegality(uint256 gameId, uint8 p, uint8 from, uint8 dist) internal returns (ebool illegal) {
        euint8 rank = _rank[gameId][from];
        illegal = dist == 1 ? FHE.or(FHE.eq(rank, FLAG), FHE.eq(rank, BOMB)) : FHE.ne(rank, SCOUT);
        ebool cheated = FHE.or(_cheated[gameId][p], illegal);
        FHE.allowThis(cheated);
        FHE.makePubliclyDecryptable(cheated);
        _cheated[gameId][p] = cheated;
    }

    function _startFight(uint256 gameId, uint8 from, uint8 to, ebool illegal) internal {
        Game storage g = _games[gameId];
        euint8 outcome = _fight(_rank[gameId][from], _rank[gameId][to]);
        outcome = FHE.select(illegal, FHE.asEuint8(ILLEGAL_MOVE), outcome);
        FHE.allowThis(outcome);
        FHE.makePubliclyDecryptable(outcome);
        _pendingOutcome[gameId] = outcome;
        g.pendingFrom = from;
        g.pendingTo = to;
        g.status = Status.PendingFight;
    }

    /// @notice The fight rules, computed entirely on encrypted ranks. Returns an encrypted outcome code.
    /// @dev No branching on secrets: every rule is evaluated and the result chosen with FHE.select.
    function _fight(euint8 atk, euint8 def) internal returns (euint8 outcome) {
        ebool defIsFlag = FHE.eq(def, FLAG);
        ebool defIsBomb = FHE.eq(def, BOMB);
        ebool atkIsMiner = FHE.eq(atk, MINER);
        ebool spyKillsMarshal = FHE.and(FHE.eq(atk, SPY), FHE.eq(def, MARSHAL));

        euint8 attackerWins = FHE.asEuint8(ATTACKER_WINS);
        euint8 defenderWins = FHE.asEuint8(DEFENDER_WINS);

        // Ordinary fight: higher rank wins, equal ranks both die.
        euint8 ordinary = FHE.select(
            FHE.eq(atk, def),
            FHE.asEuint8(BOTH_DIE),
            FHE.select(FHE.gt(atk, def), attackerWins, defenderWins)
        );
        // Special cases, from lowest to highest priority.
        outcome = FHE.select(spyKillsMarshal, attackerWins, ordinary);
        outcome = FHE.select(defIsBomb, FHE.select(atkIsMiner, attackerWins, defenderWins), outcome);
        outcome = FHE.select(defIsFlag, FHE.asEuint8(FLAG_CAPTURED), outcome);
    }

    /// @notice Anyone can submit the public decryption of the pending fight outcome.
    function resolve(uint256 gameId, bytes calldata cleartexts, bytes calldata proof) external {
        Game storage g = _games[gameId];
        require(g.status == Status.PendingFight, BadStatus());
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_pendingOutcome[gameId]);
        FHE.checkSignatures(handles, cleartexts, proof);
        uint8 outcome = uint8(abi.decode(cleartexts, (uint256)));

        uint8 from = g.pendingFrom;
        uint8 to = g.pendingTo;
        uint8 attacker = g.turn;
        g.status = Status.Active;
        emit FightResolved(gameId, from, to, outcome);

        if (outcome == ATTACKER_WINS) {
            _remove(gameId, to);
            _relocate(gameId, from, to); // the winner keeps its ciphertext handle: rank never leaks
        } else if (outcome == DEFENDER_WINS) {
            _remove(gameId, from);
        } else if (outcome == BOTH_DIE) {
            _remove(gameId, from);
            _remove(gameId, to);
        } else if (outcome == FLAG_CAPTURED) {
            _remove(gameId, to);
            _relocate(gameId, from, to);
            _requestSettlement(gameId, attacker);
            return;
        } else {
            // ILLEGAL_MOVE: the attacker's cheat flag is already true; settlement will confirm it.
            _requestSettlement(gameId, 1 - attacker);
            return;
        }
        _nextTurn(g);
    }

    /// @notice Prove that `cheater` has made an illegal move (their public cheat flag decrypts to true).
    function reportIllegal(uint256 gameId, uint8 cheater, bytes calldata cleartexts, bytes calldata proof) external {
        Game storage g = _games[gameId];
        require(g.status == Status.Active || g.status == Status.PendingFight, BadStatus());
        require(cheater < 2, NotPlayer());
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_cheated[gameId][cheater]);
        FHE.checkSignatures(handles, cleartexts, proof);
        require(abi.decode(cleartexts, (bool)), NotCheated());
        emit CheatReported(gameId, cheater);
        _requestSettlement(gameId, 1 - cheater);
    }

    function resign(uint256 gameId) external {
        Game storage g = _games[gameId];
        require(g.status == Status.Setup || g.status == Status.Active || g.status == Status.PendingFight, BadStatus());
        uint8 p = _playerIndex(g, msg.sender);
        emit Resigned(gameId, p);
        _requestSettlement(gameId, 1 - p);
    }

    /// @notice Win when the opponent misses their deadline (move, or setup).
    /// @dev A player left with only a Flag and Bombs cannot move legally, so they lose this way.
    function claimTimeoutWin(uint256 gameId) external {
        Game storage g = _games[gameId];
        uint8 p = _playerIndex(g, msg.sender);
        require(block.timestamp > g.deadline, TooEarly());
        if (g.status == Status.Active) {
            require(g.turn != p, NotYourTurn());
        } else if (g.status == Status.Setup) {
            require(g.committed[p] && !g.committed[1 - p], BadStatus());
        } else {
            revert BadStatus();
        }
        emit TimeoutClaimed(gameId, p);
        _requestSettlement(gameId, p);
    }

    /// @notice Cancel a game nobody joined, or a setup neither player committed in time.
    function cancel(uint256 gameId) external {
        Game storage g = _games[gameId];
        _playerIndex(g, msg.sender);
        if (g.status == Status.WaitingForOpponent) {
            _finish(gameId, true, 0);
        } else if (g.status == Status.Setup && block.timestamp > g.deadline && !g.committed[0] && !g.committed[1]) {
            _finish(gameId, true, 0);
        } else {
            revert BadStatus();
        }
    }

    // ───────────────────────────── Settlement ─────────────────────────────

    /// @notice Finalize a result. Both cheat flags are publicly decrypted and checked: a winner who ever
    ///         made an illegal move loses to a clean opponent; if both cheated, the game is a draw.
    function settle(uint256 gameId, bytes calldata cleartexts, bytes calldata proof) external {
        Game storage g = _games[gameId];
        require(g.status == Status.PendingSettlement, BadStatus());
        (bool cheated0, bool cheated1) = _checkBoolPair(_cheated[gameId][0], _cheated[gameId][1], cleartexts, proof);

        uint8 w = g.provisionalWinner;
        bool winnerCheated = w == 0 ? cheated0 : cheated1;
        bool loserCheated = w == 0 ? cheated1 : cheated0;
        if (!winnerCheated) {
            _finish(gameId, false, w);
        } else if (!loserCheated) {
            _finish(gameId, false, 1 - w);
        } else {
            _finish(gameId, true, 0);
        }
    }

    // ───────────────────────────── Views ─────────────────────────────

    function getGame(uint256 gameId) external view returns (Game memory) {
        return _games[gameId];
    }

    /// @return owners 0 = empty, 1 = player 0, 2 = player 1, per square
    function getBoard(uint256 gameId) external view returns (uint8[64] memory owners) {
        return _owner[gameId];
    }

    /// @notice Rank handles of every occupied square. Only a piece's owner can decrypt its handle.
    function getRankHandles(uint256 gameId) external view returns (bytes32[64] memory handles) {
        for (uint8 sq = 0; sq < 64; sq++) {
            handles[sq] = FHE.toBytes32(_rank[gameId][sq]);
        }
    }

    function getCheatHandles(uint256 gameId) external view returns (bytes32, bytes32) {
        return (FHE.toBytes32(_cheated[gameId][0]), FHE.toBytes32(_cheated[gameId][1]));
    }

    function getArmyValidHandles(uint256 gameId) external view returns (bytes32, bytes32) {
        return (FHE.toBytes32(_armyValid[gameId][0]), FHE.toBytes32(_armyValid[gameId][1]));
    }

    function getFirstMoveHandle(uint256 gameId) external view returns (bytes32) {
        return FHE.toBytes32(_creatorFirst[gameId]);
    }

    function getPendingOutcomeHandle(uint256 gameId) external view returns (bytes32) {
        return FHE.toBytes32(_pendingOutcome[gameId]);
    }

    function isLake(uint8 sq) public pure returns (bool) {
        return sq == 26 || sq == 29 || sq == 34 || sq == 37; // (3,2) (3,5) (4,2) (4,5)
    }

    // ───────────────────────────── Internals ─────────────────────────────

    function _playerIndex(Game storage g, address who) internal view returns (uint8) {
        if (who == g.players[0]) return 0;
        if (who == g.players[1] && who != address(0)) return 1;
        revert NotPlayer();
    }

    /// @dev Straight line, not into a lake, every square in between empty and not a lake. Returns distance.
    function _checkPath(uint8[64] storage owner, uint8 from, uint8 to) internal view returns (uint8 dist) {
        require(!isLake(to), BadMove());
        uint8 fr = from / 8;
        uint8 fc = from % 8;
        uint8 tr = to / 8;
        uint8 tc = to % 8;
        int8 step;
        if (fr == tr) {
            dist = fc > tc ? fc - tc : tc - fc;
            step = fc > tc ? int8(-1) : int8(1);
        } else if (fc == tc) {
            dist = fr > tr ? fr - tr : tr - fr;
            step = fr > tr ? int8(-8) : int8(8);
        } else {
            revert BadMove();
        }
        int8 sq = int8(from) + step;
        for (uint8 i = 1; i < dist; i++) {
            require(owner[uint8(sq)] == 0 && !isLake(uint8(sq)), BadMove());
            sq += step;
        }
    }

    /// @dev Checks the square is a free home square of player `p`, stores the rank and sets its ACL.
    function _placePiece(uint256 gameId, uint8 p, uint8 sq, euint8 r) internal returns (euint8) {
        uint8 lo = p == 0 ? 0 : 48;
        require(sq >= lo && sq < lo + 16 && _owner[gameId][sq] == 0, BadSquare());
        FHE.allowThis(r);
        FHE.allow(r, msg.sender); // only the owner can user-decrypt their own pieces
        _rank[gameId][sq] = r;
        _owner[gameId][sq] = p + 1;
        return r;
    }

    /// @dev Verifies a KMS public decryption of two stored flags. Identical handles (e.g. both players' untouched
    ///      cheat flags are the same trivial `false`) must be decrypted once, as a single value.
    function _checkBoolPair(
        ebool a,
        ebool b,
        bytes calldata cleartexts,
        bytes calldata proof
    ) internal returns (bool va, bool vb) {
        bytes32 ha = FHE.toBytes32(a);
        bytes32 hb = FHE.toBytes32(b);
        if (ha == hb) {
            bytes32[] memory one = new bytes32[](1);
            one[0] = ha;
            FHE.checkSignatures(one, cleartexts, proof);
            va = abi.decode(cleartexts, (bool));
            return (va, va);
        }
        bytes32[] memory handles = new bytes32[](2);
        handles[0] = ha;
        handles[1] = hb;
        FHE.checkSignatures(handles, cleartexts, proof);
        (va, vb) = abi.decode(cleartexts, (bool, bool));
    }

    /// @dev Verifies one KMS proof over [valid0, valid1, creatorFirst] (deduplicating equal army handles).
    function _checkSetup(
        uint256 gameId,
        bytes calldata cleartexts,
        bytes calldata proof
    ) internal returns (bool valid0, bool valid1, bool creatorFirst) {
        bytes32 h0 = FHE.toBytes32(_armyValid[gameId][0]);
        bytes32 h1 = FHE.toBytes32(_armyValid[gameId][1]);
        bytes32 hc = FHE.toBytes32(_creatorFirst[gameId]);
        if (h0 == h1) {
            bytes32[] memory two = new bytes32[](2);
            two[0] = h0;
            two[1] = hc;
            FHE.checkSignatures(two, cleartexts, proof);
            (valid0, creatorFirst) = abi.decode(cleartexts, (bool, bool));
            return (valid0, valid0, creatorFirst);
        }
        bytes32[] memory handles = new bytes32[](3);
        handles[0] = h0;
        handles[1] = h1;
        handles[2] = hc;
        FHE.checkSignatures(handles, cleartexts, proof);
        (valid0, valid1, creatorFirst) = abi.decode(cleartexts, (bool, bool, bool));
    }

    function _relocate(uint256 gameId, uint8 from, uint8 to) internal {
        _owner[gameId][to] = _owner[gameId][from];
        _rank[gameId][to] = _rank[gameId][from];
        _remove(gameId, from);
    }

    function _remove(uint256 gameId, uint8 sq) internal {
        _owner[gameId][sq] = 0;
        _rank[gameId][sq] = euint8.wrap(0);
    }

    function _nextTurn(Game storage g) internal {
        g.turn = 1 - g.turn;
        g.deadline = uint64(block.timestamp) + g.turnDuration;
    }

    function _requestSettlement(uint256 gameId, uint8 provisionalWinner) internal {
        Game storage g = _games[gameId];
        g.provisionalWinner = provisionalWinner;
        g.status = Status.PendingSettlement;
        emit SettlementRequested(
            gameId,
            provisionalWinner,
            FHE.toBytes32(_cheated[gameId][0]),
            FHE.toBytes32(_cheated[gameId][1])
        );
    }

    function _finish(uint256 gameId, bool draw, uint8 winner) internal {
        Game storage g = _games[gameId];
        g.status = Status.Finished;
        g.draw = draw;
        g.winner = winner;
        emit GameFinished(gameId, draw, winner, draw ? address(0) : g.players[winner]);
    }
}
