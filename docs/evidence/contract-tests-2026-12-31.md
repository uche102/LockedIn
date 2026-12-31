# Evidence — M1 contract tests, 31 Dec 2026 (local EVM, mock precompile)

Command: `npm run test:contracts` (solc-js 0.8.28 viaIR + @ethereumjs/vm).
Mock precompile etched at real address 0x786c...0100 with toy SHA-256 scheme;
real ML-DSA-65 live proof: precompile-check-2026-12-31-live.md. Exit 0 = all pass.

```

> lockedin@0.1.0 test:contracts
> node test/contracts.test.mjs

LockedIn M1 contract tests (mock precompile etched at real address)

PASS registry.vault wired
PASS registry exposes precompile address constant
PASS mock precompile etched at 0x786c617965720000000000000000000000000100 (346 bytes)
PASS contract sealDigest matches JS abi.encode computation
PASS registerKey stores keccak256(pk)
PASS idempotent re-registration accepted
PASS registerKey with different pk after registration -> reverted KeyMismatch
PASS registerKey with short pk -> reverted InvalidPublicKeyLength
PASS registerKey with tampered possession proof -> reverted RegistrationVerificationFailed
PASS seal with tampered signature -> reverted SealVerificationFailed
PASS seal replayed with different amount -> reverted SealVerificationFailed
PASS seal replayed for different token -> reverted SealVerificationFailed
PASS seal replayed with different unlock time -> reverted SealVerificationFailed
PASS seal with zero amount (param check precedes verify) -> reverted ZeroAmount
PASS seal with unlock in the past -> reverted UnlockInPast
PASS seal with short signature -> reverted InvalidSignatureLength
PASS seal for zero token address -> reverted InvalidToken
PASS no seals recorded after all rejected attempts
PASS SealRegistered event emitted (4 logs, topics: 0x1f129af3a6c381e172aae19e571c5e412f14b14f66008a587c1bbf2e253f0ba6 0x876520ad8aa2ee0c57ce6f9e8a6d304ce6b6b39c01886401dd373d67cb2b94f2)
PASS KeyRegistered emitted atomically with first seal
PASS latestSeal returns sealed amount/unlock/exists
PASS seal with unregistered different pk -> reverted KeyMismatch
PASS vault deposit without a seal -> reverted NoSeal
PASS deposit amount != sealed amount -> reverted AmountMismatch
PASS deposit unlock != sealed unlock -> reverted UnlockMismatch
PASS fee-on-transfer deposit rejected (strict received==sealed) -> reverted InsufficientReceived
PASS USDT-style (no bool return) token deposit accepted
PASS lockOf shows active lock
PASS lockedBalance(token) == sealed amount
PASS vault actually holds the tokens
PASS second deposit while lock active -> reverted AlreadyLocked
PASS release before unlock time -> reverted StillLocked
PASS released tokens returned to creator
PASS lockedBalance back to 0 after release
PASS second release of same lock -> reverted AlreadyReleased
PASS release with no lock exists -> reverted NoLock
PASS re-deposit reusing the consumed seal -> reverted SealAlreadyUsed
PASS deposit under a stale (matured) seal -> reverted UnlockInPast
PASS no-return token funds returned on release
PASS re-lock path works end-to-end
PASS second setVault call -> reverted VaultAlreadySet
PASS setVault by non-deployer (frontrun guard) -> reverted NotDeployer
PASS seal before setVault -> reverted VaultNotSet
PASS chain-1952 env redeploys at identical addresses (deterministic CREATE)
PASS chain-1 seal replayed on chain 1952 -> reverted SealVerificationFailed
PASS chain-bound signature accepted on its own chain

All 46 checks passed.
exit=0
```
