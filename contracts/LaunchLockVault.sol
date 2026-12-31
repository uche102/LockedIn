// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {PQCreatorRegistry} from "./PQCreatorRegistry.sol";

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title LaunchLockVault
/// @notice ERC20 timelock vault for LockedIn creator locks on X Layer.
/// @dev Hackathon-grade, UNAUDITED code. One active lock per (creator, token).
///      A deposit is only accepted against a matching seal in PQCreatorRegistry
///      (same token, amount and unlock time the creator PQ-signed), and each
///      seal can be consumed by at most one deposit. Release is permissionless
///      after unlockTs; funds always go to the creator. There is NO admin
///      withdraw and NO pause bypass.
///      Honest limits: this vault only ever holds tokens actually transferred
///      in. Only standard fixed-supply ERC20s are supported — fee-on-transfer
///      deposits are rejected (strict received == sealed check) and rebasing
///      tokens remain out of scope (see docs/TECH.md security notes).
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
    /// @notice token -> creator -> highest sealId already consumed by a deposit
    ///         (plus sentinel: stored value is sealId+1 internally via flag below)
    mapping(address => mapping(address => uint256)) public consumedSealIdPlusOne;

    uint256 private _reentrancyLock = 1;

    error ZeroAddress();
    error ReentrantCall();
    error NoSeal(address token, address creator);
    error SealAlreadyUsed(uint256 sealId);
    error AmountMismatch(uint256 wanted, uint256 sealAmount);
    error UnlockMismatch(uint256 wanted, uint256 sealUnlock);
    error UnlockInPast(uint256 unlockTs);
    error AlreadyLocked(address token, address creator);
    error NoLock(address token, address creator);
    error AlreadyReleased(address token, address creator);
    error StillLocked(uint256 unlockTs);
    error TransferFailed(address token);
    error InsufficientReceived(uint256 wanted, uint256 received);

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
    ///         latest PQ seal exactly (token, amount, unlockTs). Each seal can
    ///         fund at most one deposit; the unlock must still be in the future
    ///         at deposit time (a stale seal cannot create an instantly-
    ///         releasable lock that merely looks locked). The vault must
    ///         actually receive exactly `amount` (fee-on-transfer rejected).
    function deposit(address token, uint256 amount, uint256 unlockTs) external nonReentrant {
        if (token == address(0)) revert ZeroAddress();
        Lock storage l = locks[token][msg.sender];
        if (l.exists && !l.released) revert AlreadyLocked(token, msg.sender);

        (uint256 sealId, uint256 sealAmount, uint256 sealUnlock, , , bool exists) =
            registry.latestSeal(msg.sender, token);
        if (!exists) revert NoSeal(token, msg.sender);
        if (sealId + 1 <= consumedSealIdPlusOne[token][msg.sender]) revert SealAlreadyUsed(sealId);
        if (sealAmount != amount) revert AmountMismatch(amount, sealAmount);
        if (sealUnlock != unlockTs) revert UnlockMismatch(unlockTs, sealUnlock);
        if (unlockTs <= block.timestamp) revert UnlockInPast(unlockTs);

        // Effects before interaction (checks-effects-interactions).
        consumedSealIdPlusOne[token][msg.sender] = sealId + 1;
        l.amount = amount;
        l.unlockTs = unlockTs;
        l.released = false;
        l.exists = true;
        lockedBalance[token] += amount;

        uint256 beforeBal = IERC20Minimal(token).balanceOf(address(this));
        _safeTransferFrom(token, msg.sender, address(this), amount);
        uint256 received = IERC20Minimal(token).balanceOf(address(this)) - beforeBal;
        if (received != amount) revert InsufficientReceived(amount, received);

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

        _safeTransfer(token, creator, amt);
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

    /// @dev Tolerates USDT-style tokens that return no bool: success with empty
    ///      returndata is accepted; explicit false / call failure reverts.
    function _safeTransfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) =
            token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed(token);
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) =
            token.call(abi.encodeWithSignature("transferFrom(address,address,uint256)", from, to, amount));
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed(token);
    }
}
