// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {PQCreatorRegistry} from "./PQCreatorRegistry.sol";

interface IERC20Minimal {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title LaunchLockVault
/// @notice ERC20 timelock vault for LockedIn creator locks on X Layer.
/// @dev Hackathon-grade, UNAUDITED code. One active lock per (creator, token).
///      A deposit is only accepted against a matching unexpired-bytes seal in
///      PQCreatorRegistry (same token, amount and unlock time the creator
///      PQ-signed). Release is permissionless after unlockTs; funds always go
///      to the creator. There is NO admin withdraw and NO pause bypass.
///      Honest limit: this vault only ever holds tokens actually transferred
///      in — it cannot lock tokens sitting in any other wallet.
contract LaunchLockVault {
    PQCreatorRegistry public immutable registry;

    struct Lock {
        uint256 amount;
        uint256 unlockTs;
        bool released;
        bool exists;
    }

    /// @notice token -> creator -> lock
    mapping(address => mapping(address => Lock)) public locks;
    /// @notice token -> total currently locked (unreleased) balance
    mapping(address => uint256) public lockedBalance;

    uint256 private _reentrancyLock = 1;

    error ZeroAddress();
    error ReentrantCall();
    error NoSeal(address token, address creator);
    error AmountMismatch(uint256 wanted, uint256 sealValue);
    error UnlockMismatch(uint256 wanted, uint256 sealValue);
    error AlreadyLocked(address token, address creator);
    error NoLock(address token, address creator);
    error AlreadyReleased(address token, address creator);
    error StillLocked(uint256 unlockTs);
    error TransferFailed(address token);

    event Deposited(address indexed creator, address indexed token, uint256 amount, uint256 unlockTs);
    event Released(address indexed creator, address indexed token, uint256 amount);

    modifier nonReentrant() {
        if (_reentrancyLock == 2) revert ReentrantCall();
        _reentrancyLock = 2;
        _;
        _reentrancyLock = 1;
    }

    constructor(address registry_) {
        if (registry_ == address(0)) revert ZeroAddress();
        registry = PQCreatorRegistry(registry_);
    }

    /// @notice Lock `amount` of `token` until `unlockTs`, matching the caller's
    ///         latest PQ seal exactly (token, amount, unlockTs).
    function deposit(address token, uint256 amount, uint256 unlockTs) external nonReentrant {
        if (token == address(0)) revert ZeroAddress();
        Lock storage l = locks[token][msg.sender];
        if (l.exists && !l.released) revert AlreadyLocked(token, msg.sender);

        (uint256 sealAmount, uint256 sealUnlock, , , bool exists) =
            registry.latestSeal(msg.sender, token);
        if (!exists) revert NoSeal(token, msg.sender);
        if (sealAmount != amount) revert AmountMismatch(amount, sealAmount);
        if (sealUnlock != unlockTs) revert UnlockMismatch(unlockTs, sealUnlock);

        // Effects before interaction (checks-effects-interactions).
        l.amount = amount;
        l.unlockTs = unlockTs;
        l.released = false;
        l.exists = true;
        lockedBalance[token] += amount;

        if (!IERC20Minimal(token).transferFrom(msg.sender, address(this), amount)) {
            revert TransferFailed(token);
        }
        emit Deposited(msg.sender, token, amount, unlockTs);
    }

    /// @notice Release a matured lock to its creator. Anyone may call after
    ///         unlockTs; funds can only ever go to the creator.
    function release(address token, address creator) external nonReentrant {
        Lock storage l = locks[token][creator];
        if (!l.exists) revert NoLock(token, creator);
        if (l.released) revert AlreadyReleased(token, creator);
        if (block.timestamp < l.unlockTs) revert StillLocked(l.unlockTs);

        uint256 amt = l.amount;
        l.released = true;
        lockedBalance[token] -= amt;

        if (!IERC20Minimal(token).transfer(creator, amt)) revert TransferFailed(token);
        emit Released(creator, token, amt);
    }

    function lockOf(address token, address creator)
        external
        view
        returns (uint256 amount, uint256 unlockTs, bool released, bool exists)
    {
        Lock storage l = locks[token][creator];
        return (l.amount, l.unlockTs, l.released, l.exists);
    }
}
