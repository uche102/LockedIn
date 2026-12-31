// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title PQCreatorRegistry
/// @notice Registers memecoin creators' ML-DSA-65 (FIPS 204) public keys and
///         verifies + records their post-quantum "seals" on X Layer.
/// @dev Hackathon-grade, UNAUDITED code. See docs/TECH.md for the full design
///      and honest limits (ECDSA account txs remain ECDSA; the PQ signature
///      proves creator intent at seal time, verified by the chain itself).
///
/// Seal flow (creator browser signs invisibly, contract verifies):
///   digest = keccak256(abi.encode(SEAL_TYPEHASH, block.chainid, address(this),
///                                  vault, creator, token, amount, unlockTs, pkHash))
///   precompile input = pk(1952) || sig(3309) || digest(32)  ->  word 1 = valid
///
/// Security notes (31 Dec 2026 review):
/// - setVault is deployer-only + one-time (prevents vault-wiring frontrunning).
/// - Standalone registerKey requires a PQ possession proof over a registration
///   digest (prevents registering/squatting other creators' keys).
/// - seal() registration is atomic inside the verified seal tx (no separate
///   possession surface) and fails closed if the precompile is inactive
///   (empty/short output is treated as invalid).
contract PQCreatorRegistry {
    /// @notice X Layer ML-DSA-65 verifier precompile (mainnet + testnet).
    address public constant ML_DSA_PRECOMPILE = 0x786C617965720000000000000000000000000100;
    uint256 public constant PK_LEN = 1952;
    uint256 public constant SIG_LEN = 3309;
    /// @notice Gas forwarded to the precompile staticcall. The precompile's own
    ///         schedule is 9000 + 6/word ("not final" per SDK); calldata/memory
    ///         costs for the 5293-byte input dominate in practice. Measured
    ///         eth_estimateGas for a full verify call: 234,646 (31 Dec 2026).
    ///         Forward generously; unused gas is refunded.
    uint256 public constant PQ_GAS = 2_000_000;
    bytes32 public constant SEAL_TYPEHASH = keccak256("LockedInSealV1");
    bytes32 public constant REGISTER_TYPEHASH = keccak256("LockedInRegisterV1");

    /// @notice Deployer; the only account that may call setVault (once).
    address public immutable deployer;
    /// @notice The LaunchLockVault this registry seals for. Set exactly once by deployer.
    address public vault;

    struct Seal {
        address creator;
        address token;
        uint256 amount;
        uint256 unlockTs;
        bytes32 pkHash;
        uint256 timestamp;
    }

    Seal[] public seals;
    /// @notice creator -> keccak256(pk). Full pk is emitted in KeyRegistered.
    mapping(address => bytes32) public keyHashOf;
    mapping(address => uint256) public keyRegisteredAt;
    /// @notice creator -> token -> (sealId + 1); 0 means no seal yet.
    mapping(address => mapping(address => uint256)) public latestSealIdPlusOne;

    error ZeroAddress();
    error NotDeployer(address caller);
    error VaultAlreadySet();
    error VaultNotSet();
    error InvalidPublicKeyLength(uint256 got);
    error InvalidSignatureLength(uint256 got);
    error InvalidToken();
    error ZeroAmount();
    error UnlockInPast(uint256 unlockTs);
    error KeyMismatch(address creator);
    error RegistrationVerificationFailed();
    error SealVerificationFailed();

    event VaultSet(address indexed vault);
    event KeyRegistered(address indexed creator, bytes32 pkHash, uint256 timestamp, bytes publicKey);
    event SealRegistered(
        uint256 indexed sealId,
        address indexed creator,
        address indexed token,
        uint256 amount,
        uint256 unlockTs,
        bytes32 pkHash,
        bytes publicKey
    );

    constructor() {
        deployer = msg.sender;
    }

    /// @notice One-time wiring of the vault address (deploy order: registry,
    ///         then vault wired back to the registry, then setVault here).
    ///         Deployer-only so nobody can frontrun the wiring with a fake vault.
    function setVault(address vault_) external {
        if (msg.sender != deployer) revert NotDeployer(msg.sender);
        if (vault == address(0)) {
            if (vault_ == address(0)) revert ZeroAddress();
            vault = vault_;
            emit VaultSet(vault_);
        } else {
            revert VaultAlreadySet();
        }
    }

    /// @notice The exact 32-byte digest signed for standalone key registration:
    ///         keccak256(abi.encode(REGISTER_TYPEHASH, chainid, this, creator, pkHash)).
    ///         Proving possession prevents registering/squatting others' keys.
    function registrationDigest(address creator, bytes32 pkHash) public view returns (bytes32) {
        return keccak256(abi.encode(REGISTER_TYPEHASH, block.chainid, address(this), creator, pkHash));
    }

    /// @notice Register (or re-confirm) the caller's ML-DSA-65 public key.
    ///         Requires a PQ possession proof signature over registrationDigest
    ///         (skipped only if this exact key is already registered).
    ///         Stores only its hash; the full key is emitted for public re-verification.
    function registerKey(bytes calldata publicKey, bytes calldata signature) external returns (bytes32 pkHash) {
        if (publicKey.length != PK_LEN) revert InvalidPublicKeyLength(publicKey.length);
        if (signature.length != SIG_LEN) revert InvalidSignatureLength(signature.length);
        pkHash = keccak256(publicKey);
        bytes32 existing = keyHashOf[msg.sender];
        if (existing == pkHash) return pkHash; // idempotent re-confirmation
        if (existing != bytes32(0)) revert KeyMismatch(msg.sender);
        if (!_verifyPQ(publicKey, signature, registrationDigest(msg.sender, pkHash))) {
            revert RegistrationVerificationFailed();
        }
        keyHashOf[msg.sender] = pkHash;
        keyRegisteredAt[msg.sender] = block.timestamp;
        emit KeyRegistered(msg.sender, pkHash, block.timestamp, publicKey);
        return pkHash;
    }

    /// @notice Verify a creator's PQ seal and record it.
    ///         Registers the key atomically on first seal (fewer creator taps);
    ///         the seal signature itself is the possession proof.
    ///         msg.sender is bound into the digest as the creator, so a seal can
    ///         only ever be recorded for its signer-creator (no relay forgery).
    function seal(
        bytes calldata publicKey,
        bytes calldata signature,
        address token,
        uint256 amount,
        uint256 unlockTs
    ) external returns (uint256 sealId) {
        if (vault == address(0)) revert VaultNotSet();
        if (publicKey.length != PK_LEN) revert InvalidPublicKeyLength(publicKey.length);
        if (signature.length != SIG_LEN) revert InvalidSignatureLength(signature.length);
        if (token == address(0)) revert InvalidToken();
        if (amount == 0) revert ZeroAmount();
        if (unlockTs <= block.timestamp) revert UnlockInPast(unlockTs);

        bytes32 pkHash = keccak256(publicKey);
        bytes32 existing = keyHashOf[msg.sender];
        if (existing == bytes32(0)) {
            keyHashOf[msg.sender] = pkHash;
            keyRegisteredAt[msg.sender] = block.timestamp;
            emit KeyRegistered(msg.sender, pkHash, block.timestamp, publicKey);
        } else if (existing != pkHash) {
            revert KeyMismatch(msg.sender);
        }

        bytes32 digest = sealDigest(msg.sender, token, amount, unlockTs, pkHash);
        if (!_verifyPQ(publicKey, signature, digest)) revert SealVerificationFailed();

        sealId = seals.length;
        seals.push(
            Seal({
                creator: msg.sender,
                token: token,
                amount: amount,
                unlockTs: unlockTs,
                pkHash: pkHash,
                timestamp: block.timestamp
            })
        );
        latestSealIdPlusOne[msg.sender][token] = sealId + 1;
        emit SealRegistered(sealId, msg.sender, token, amount, unlockTs, pkHash, publicKey);
    }

    /// @notice The exact 32-byte digest the creator's browser signs (ML-DSA-65,
    ///         empty context). Binds chain, registry, vault, creator, token,
    ///         amount, unlock time and key — no replay across any of them.
    function sealDigest(address creator, address token, uint256 amount, uint256 unlockTs, bytes32 pkHash)
        public
        view
        returns (bytes32)
    {
        return
            keccak256(
                abi.encode(
                    SEAL_TYPEHASH,
                    block.chainid,
                    address(this),
                    vault,
                    creator,
                    token,
                    amount,
                    unlockTs,
                    pkHash
                )
            );
    }

    function sealCount() external view returns (uint256) {
        return seals.length;
    }

    /// @notice Latest seal for (creator, token), including its sealId so the
    ///         vault can ensure each seal is consumed by at most one deposit.
    function latestSeal(address creator, address token)
        external
        view
        returns (uint256 sealId, uint256 amount, uint256 unlockTs, uint256 timestamp, bytes32 pkHash, bool exists)
    {
        uint256 idPlusOne = latestSealIdPlusOne[creator][token];
        if (idPlusOne == 0) return (0, 0, 0, 0, bytes32(0), false);
        Seal storage s = seals[idPlusOne - 1];
        return (idPlusOne - 1, s.amount, s.unlockTs, s.timestamp, s.pkHash, true);
    }

    /// @notice Read-only PQ verification via the native precompile.
    ///         Input layout: pk(1952) || sig(3309) || msg. Output: word 1/0.
    ///         Fails closed on any malformed/short output (incl. inactive precompile).
    function _verifyPQ(bytes calldata publicKey, bytes calldata signature, bytes32 digest)
        internal
        view
        returns (bool)
    {
        bytes memory input = abi.encodePacked(publicKey, signature, digest);
        (bool ok, bytes memory out) = ML_DSA_PRECOMPILE.staticcall{gas: PQ_GAS}(input);
        return ok && out.length == 32 && uint256(bytes32(out)) == 1;
    }
}
