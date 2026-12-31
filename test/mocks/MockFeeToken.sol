// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title MockFeeToken — TESTS ONLY. 10% fee on every transferFrom (to a sink).
/// @notice Fixture proving the vault rejects fee-on-transfer deposits
///         (received != sealed amount) instead of crediting phantom balance.
contract MockFeeToken {
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    address public constant SINK = 0x000000000000000000000000000000000000dEaD;

    function mint(address to, uint256 amount) external {
        totalSupply += amount;
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address, uint256) external pure returns (bool) {
        return true; // deposits are the path under test; release never reached
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount && balanceOf[from] >= amount, "fee-token");
        allowance[from][msg.sender] = allowed - amount;
        uint256 fee = amount / 10;
        balanceOf[from] -= amount;
        balanceOf[to] += amount - fee;
        balanceOf[SINK] += fee;
        return true;
    }
}
