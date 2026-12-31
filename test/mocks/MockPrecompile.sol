// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title MockMLDSAPrecompile — TESTS ONLY, never deploy to a live network.
/// @notice Stand-in for the X Layer ML-DSA-65 precompile, etched (in tests) at
///         the real precompile address 0x786c617965720000000000000000000000000100.
///         It mirrors the real input layout pk(1952)||sig(3309)||msg and the
///         32-byte word output (1 valid / 0 invalid, never reverts), but its
///         "signature" scheme is a toy: valid iff sig[0..32] == SHA256(pk||msg).
///         That is enough to test accept/reject, binding and replay logic —
///         real ML-DSA-65 verification is proved live by
///         scripts/verify-precompile.mjs against mainnet (Dec 2026 evidence).
contract MockMLDSAPrecompile {
    uint256 private constant PK_LEN = 1952;
    uint256 private constant SIG_LEN = 3309;

    fallback(bytes calldata input) external returns (bytes memory) {
        if (input.length < PK_LEN + SIG_LEN) return abi.encode(uint256(0));
        bytes calldata pk = input[:PK_LEN];
        bytes calldata sig = input[PK_LEN:PK_LEN + SIG_LEN];
        bytes calldata msg_ = input[PK_LEN + SIG_LEN:];
        bytes32 expected = sha256(abi.encodePacked(pk, msg_));
        bytes32 actual;
        assembly {
            actual := calldataload(sig.offset)
        }
        return abi.encode(actual == expected ? uint256(1) : uint256(0));
    }
}
