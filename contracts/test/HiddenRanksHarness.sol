// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {HiddenRanks} from "../HiddenRanks.sol";

/// @dev Test-only: exposes the internal fight rules for direct unit testing.
contract HiddenRanksHarness is HiddenRanks {
    euint8 public lastOutcome;

    function fight(externalEuint8 atk, externalEuint8 def, bytes calldata proof) external {
        euint8 outcome = _fight(FHE.fromExternal(atk, proof), FHE.fromExternal(def, proof));
        FHE.allowThis(outcome);
        FHE.allow(outcome, msg.sender);
        lastOutcome = outcome;
    }
}
