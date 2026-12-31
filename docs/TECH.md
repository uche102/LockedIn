# LockedIn — Technical Design

> Companion to PRODUCT.md (what/why) and PLAN.md (when). Hackathon-grade, unaudited code.

## 1. Chain facts (verified 31 Dec 2026)

| Item | Value |
|---|---|
| Network | X Layer mainnet, chain ID **196** (0xc4), native token OKB |
| Mainnet RPC | `https://rpc.xlayer.tech`, alt `https://xlayerrpc.okx.com` |
| Testnet RPC | `https://testrpc.xlayer.tech/terigon`, chain 1952 (reference only) |
| Explorer | `https://www.okx.com/web3/explorer/xlayer` |
| ML-DSA-65 precompile | **`0x786c617965720000000000000000000000000100`** |
| SLH-DSA precompile (unused by LockedIn) | `0x786c617965720000000000000000000000000101` |
| Precompile input | `pk (1952 B) ‖ sig (3309 B) ‖ msg` — note order differs from SLH-DSA (`pk‖msg‖sig`) |
| Precompile output | 32-byte word: `0x…01` = valid, `0x…00` = invalid; short/invalid input returns `0`, does not revert |
| Precompile gas (SDK schedule) | `9000 + 6 × ceil(msgLen/32)`, **not final** — always leave headroom; measure `eth_estimateGas` |
| Mainnet activation | xlayer-reth v0.0.8.2, block **79,227,000** (announced 24 Dec 2026) |

Sources: OKX `xlayer-sdk` (`pqc/js/ml-dsa`), OKX RPC docs, and independent live
`eth_call` proofs by `robetz1487/pq-attest` and `BigGbotex/QShield` (30 Dec 2026).
LockedIn's own reproduction: `scripts/verify-precompile.mjs` → `docs/evidence/`.

Key/signature sizes (ML-DSA-65, FIPS 204): seed 32 B, secret key 4032 B,
public key 1952 B, signature 3309 B.

## 2. Architecture

```
Creator browser                          X Layer mainnet (196)              Trader browser
─────────────────                        ─────────────────────              ───────────────
ML-DSA-65 keygen (invisible)             PQCreatorRegistry ──staticcall──▶  ML-DSA precompile
sign seal digest invisibly   ──tx──▶     LaunchLockVault (ERC20 timelock)   read verdict (eth_call / events)
secret key never leaves page             tokens locked in vault             no wallet, read-only
```

- **No backend required for the MVP.** Registry + vault events/storage are the source
  of truth; the frontend reads them directly via RPC (`eth_call`, `eth_getLogs`).
  An indexer/cache (e.g. Supabase) is an optional later optimisation, never a
  trust assumption: anything cached must be re-checkable against chain state.
- **Two contracts only.** No proxy zoo, no admin upgrade path in v1.

## 3. Contracts

### 3.1 `PQCreatorRegistry`

Responsibilities: register creator PQ public keys, verify and record seals.

- `registerKey(pk)` — one-time per creator. To avoid storing 1952 bytes per key
  (≈61 storage slots), v1 stores `keccak256(pk)` plus the ECDSA creator address and
  timestamp, and emits the full `pk` in an event. Anyone can later re-verify from
  the event + seal calldata. (Storing the full key is the fallback if gas proves cheap.)
- `seal(...)` — accepts `(pk, sig, token, amount, unlockTs)`; checks:
  1. `keccak256(pk)` matches the registered key for `msg.sender`'s creator record
     (or registers it atomically on first seal — product decision: atomic, fewer taps);
  2. domain-separated digest (below) matches the lock being sealed;
  3. `staticcall` to the ML-DSA-65 precompile with `pk‖sig‖digest` returns `1`.
  On success: record seal `{creator, token, amount, unlockTs, pkHash, timestamp}` + event.
- Replay protection: the digest binds chain, registry, vault, token, creator, amount,
  unlock time and pkHash, so a signature cannot be replayed for a different lock,
  chain or contract.

Seal digest (v1 draft, finalise in Solidity with `abi.encode`):

```
keccak256(abi.encode(
  SEAL_TYPEHASH,            // "LockedInSealV1"
  block.chainid,            // 196
  address(this),            // registry
  vault,                    // LaunchLockVault
  msg.sender,               // creator (ECDSA tx signer)
  token, amount, unlockTs,
  pkHash                    // keccak256(pk)
))
```

The creator's browser signs exactly these 32 bytes with ML-DSA-65 (empty context,
per precompile spec). The ECDSA transaction that delivers `seal()` is still a normal
X Layer account transaction — see honest limits.

### 3.2 `LaunchLockVault`

- Per-token timelock accounting: `locks[token][creator] = {amount, unlockTs}`,
  plus aggregate `lockedBalance(token)`.
- `deposit(token, amount, unlockTs)` — pulls ERC20 via `transferFrom` (creator
  approves first); only callable for a creator with a matching seal (registry check
  or same-tx seal+deposit flow — decide in implementation; single-tx UX preferred).
- `release(token)` — after `unlockTs`, creator withdraws their unlocked amount.
  Before `unlockTs` it reverts for everyone, including the creator. **No admin
  withdraw, no pause bypass in v1.**
- Views for the trader check: `lockedBalance(token)`, `lockOf(token, creator)`.

### 3.3 Trader verdict derivation (read-only)

For a token address, scan registry seal events / vault state:

- seal exists **and** `vault.lockedBalance(token) > 0` with `unlockTs > now`
  → **Sealed + locked** (show amount = locked balance, unlock date).
- seal exists, locked balance = 0 → **Sealed only**.
- no seal → **No seal found**.

Events are the index; contract storage is the proof. The UI links both.

## 4. Client cryptography

- Library: **`@noble/post-quantum` pinned to `0.7.1`** — the exact version the official
  OKX `xlayer-pqc` SDK pins (pure TS, runs in browser and Node ≥20.19). Rationale:
  byte-for-byte parity with the chain-side verifier per the SDK docs. (QShield proved
  0.8.1 also verifies on mainnet; we follow the official pin and note the difference.)
- Flow (creator browser): `keygen(seed)` → keep secret key in memory only →
  `sign(msg32, sk, {context: empty, extraEntropy: freshRandom})` (hedged, empty
  context — the only context the precompile supports) → send `(pk, sig)` with the
  seal tx → zero the secret key buffer.
- Key backup/recovery is a post-MVP concern. MVP copy must say plainly: *"Keep this
  browser session / save your backup — LockedIn cannot recover your signing key.
  Your wallet still controls withdrawals after unlock."* Never over-promise.
- The trader path performs **no signing and needs no wallet**.

## 5. Honest limits

1. **ECDSA accounts.** X Layer account txs remain secp256k1-signed. Phase-1 PQ support
   verifies signatures on-chain; it does not upgrade EOAs. LockedIn = PQ creator
   *intent* + on-chain timelock, not PQ accounts.
2. **Tokens actually transferred in only.** The vault cannot lock tokens sitting in
   any other wallet. Verdicts must say exactly what is locked, where.
3. **Precompile/gas are new.** SDK gas schedule is explicitly "not final". Forward
   generous gas to seal calls; treat estimates as unstable.
4. **Unaudited demo code.** No audit, no formal verification. Do not market funds
   safety. Timelock logic must be kept dead simple and heavily tested.
5. **No safety claims.** A seal + lock is a factual record. It is not a prediction
   that a token will perform, or that a creator is honest in any broader sense.
6. **Token assumptions.** The vault supports standard ERC20s: fee-on-transfer
   deposits are rejected (strict received == sealed), USDT-style no-return
   tokens are accepted, but rebasing tokens and tokens whose mint the creator
   retains are outside what any lock can meaningfully constrain — the verdict
   only ever states the locked amount of that token in the vault.
7. **No rescue path (by design).** Registry/vault have no owner withdraw or
   upgrade. `setVault` is deployer-only and one-time. If the contracts have a
   bug, funds in the vault follow the timelock code as written — another reason
   for small first locks and the testnet soak, and for the unaudited warning.
   Deposits additionally enforce: one deposit per seal, seal not yet matured
   at deposit time, exact amount/unlock match with the creator's PQ seal.

## 6. Repository layout (target)

```
README.md                  — pitch, verdicts, reproduction quickstart
docs/PRODUCT.md            — users, flows, language rules (this spec set)
docs/TECH.md               — chain facts, contracts, crypto (this file)
docs/PLAN.md               — milestones to 6 Jan 2027 23:59 UTC
docs/evidence/             — dated proof outputs (precompile checks, deploys)
contracts/                 — PQCreatorRegistry.sol, LaunchLockVault.sol
scripts/verify-precompile.mjs — read-only ML-DSA precompile check (today's task)
web/ or app/               — trader check + creator wizard (next milestone)
```

## 7. Reproducing the precompile check

```sh
npm ci
npm run verify:precompile            # human-readable, live eth_call to mainnet
node scripts/verify-precompile.mjs --out evidence.json   # machine-readable summary
```

Read-only: `eth_call` only, no transaction, no funds, no keys persisted (the
throwaway secret key is generated in memory and zeroed; only hashes are recorded).
Override endpoints with `XLAYER_RPC_URL` (comma-separated).
