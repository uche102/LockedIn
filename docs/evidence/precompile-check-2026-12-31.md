# Evidence — ML-DSA-65 precompile check, 31 Dec 2026

**Task:** live, read-only check of the X Layer mainnet ML-DSA-65 precompile
(`0x786c617965720000000000000000000000000100`, chain 196) with a valid and a
tampered signature, output saved.

**Script:** `scripts/verify-precompile.mjs` (Node ≥20.19, `@noble/post-quantum` 0.7.1
+ `@noble/hashes` 2.4.0 — the versions pinned by the official OKX `xlayer-pqc` SDK).

## TL;DR — read this before quoting any result

| Check | Result | Where |
|---|---|---|
| Local FIPS 204 keygen/sign/verify (valid, tampered sig, tampered msg) | **PASS** | This sandbox, 31 Dec 2026 |
| Live `eth_call` to mainnet precompile from this sandbox | **UNREACHABLE** — sandbox egress allowlist (GitHub/npm/PyPI only) resets TLS to RPC hosts | This sandbox, 31 Dec 2026 |
| Live `eth_call` via GitHub Actions runner | **BLOCKED** — "account is locked due to a billing issue"; job never started | PR #1 run 52930377735 |
| Live `eth_call` on an unrestricted network | **Pending one-command run** (below). Expected `1`/`0` — two independent projects proved exactly this on 30 Dec 2026 with the identical encoding | Your machine / CI |

We do **not** claim a live `1`/`0` result from LockedIn's own run until one of the
reproduction paths below has been executed successfully. The encoding, sizes and
local cryptography below are proven; the on-chain answer is corroborated by
others' runs (labelled as such), not yet by ours.

## Method

1. Throwaway keypair: 32-byte random seed → `ml_dsa65.keygen(seed)` (pk 1952 B, sk 4032 B).
   SDK-parity check: recomputed public key matches; `tr = SHAKE256(pk,64)` matches sk bytes.
2. Message: `msg = SHA3-256("LockedIn|XLayer|ML-DSA-65 precompile check|2026-12-31")`
   = `0xb002c1500303e71c41e0c5d86f34ec7e536d34e9f58bc050b58dbd6670d00771` (32 B, same every run).
3. Sign hedged, empty context (the only context the precompile supports):
   `ml_dsa65.sign(msg, sk, {context: ∅, extraEntropy: random32})` → 3309-byte signature.
4. Local verify: valid → `true`; signature with byte 0 XORed `0xff` → `false`;
   signature against a different message → `false`.
5. Encode precompile calldata `pk(1952) ‖ sig(3309) ‖ msg(32)` = 5293 bytes
   (SDK gas formula: 9006). Live phase (where reachable) calls, per endpoint:
   `eth_chainId`, `eth_blockNumber`, `eth_gasPrice`, `eth_getCode(precompile)`,
   `eth_call(valid)`, `eth_call(tampered)`, `eth_estimateGas(valid)`.
6. Secret key/seed zeroed in-memory; only SHA-256 fingerprints of pk/sig/calldata are recorded.

## Sandbox run (complete output)

Machine-readable twin: `precompile-check-2026-12-31-sandbox.json` (same run).

```
LockedIn — ML-DSA-65 precompile check (read-only eth_call)
  precompile : 0x786c617965720000000000000000000000000100
  node v22.22.3 | @noble/post-quantum 0.7.1 | @noble/hashes 2.4.0
  sizes pk/sk/sig/msg: 1952/4032/3309/32 bytes
  calldata pk||sig||msg: 5293 bytes (sha256 e3d35e8f6a8aa354…), gas formula 9006
  LOCAL verify: valid=true tamperedSig=false tamperedMsg=false (55 ms) -> PASS
  LIVE X Layer mainnet (https://rpc.xlayer.tech): UNREACHABLE — TypeError: fetch failed: causeCode=ECONNRESET: cause=Client network socket disconnected before secure TLS connection was established
  LIVE X Layer mainnet (alt RPC) (https://xlayerrpc.okx.com): UNREACHABLE — TypeError: fetch failed: causeCode=ECONNRESET: cause=Client network socket disconnected before secure TLS connection was established
  LIVE X Layer testnet (reference) (https://testrpc.xlayer.tech/terigon): UNREACHABLE — TypeError: fetch failed: causeCode=ECONNRESET: cause=Client network socket disconnected before secure TLS connection was established
  LIVE verdict: UNREACHABLE (all endpoints failed — check egress/network)
  Evidence JSON written: docs/evidence/precompile-check-2026-12-31-sandbox.json
Result: local=PASS live="UNREACHABLE (all endpoints failed — check egress/network)" exit=2
```

Independent probes from the same sandbox agree: `curl` to all three RPC hosts
(and an alternate provider) fails TLS handshake (`curl: (35) SSL_ERROR_SYSCALL`),
while allowlisted hosts (GitHub, npm registry) return HTTP 200. This is an
environment egress restriction, not a chain response — **no `0x…00` from an
unreachable precompile must ever be mistaken for a tampered-signature rejection.**

Fingerprints for this run (fresh keypair each run, so these rotate):

- publicKey SHA-256: `db88177c7d62f661360f21389bc0c9d5d22e8439342450203df5565bbb653903`
- signature SHA-256: `cd70ff359cf67c8589df564826251e3814ffd644b85e7874fc5861ac897117df`
- valid calldata SHA-256 (5293 B): `e3d35e8f6a8aa354cd2e03f50bdcea20a470a4de3e357f489c72acf14062a2c4`
- tampered calldata SHA-256: `c51b762e35f692101d757cff6ff16c3fbbeec71033ada4377ffb28e028fc02ff`

## GitHub Actions attempt (also blocked)

`.github/workflows/verify-precompile.yml` runs the same script on a GitHub-hosted
runner. Triggered by PR #1 (same-repo `pull_request`):

- Run: https://github.com/uche102/LockedIn/actions/runs/52930377735 (job 163871463104)
- GitHub annotation: *"The job was not started because your account is locked due
  to a billing issue."*

After the billing lock is cleared (and the workflow is on `main`, where
`workflow_dispatch` works), re-run Actions → *Verify ML-DSA precompile* and commit
the uploaded `evidence.json` here as the live proof.

## Independent corroboration (NOT LockedIn runs — 30 Dec 2026)

Both projects used the identical precompile layout `pk(1952)‖sig(3309)‖msg` and
reported mainnet `1` for valid / `0` for tampered via read-only `eth_call`:

- **`robetz1487/pq-attest`** — mainnet (`rpc.xlayer.tech` and `xlayerrpc.okx.com`):
  valid `0x…01`, tampered `0x…00`, `eth_estimateGas` 234,615; also deployed
  end-to-end (registry + attestation) on mainnet/testnet.
- **`BigGbotex/QShield`** — `@noble/post-quantum` 0.8.1 (ours: SDK-pinned 0.7.1);
  `npm test` asserts mainnet precompile returns `1` (valid) / `0` (tampered).

These prove the chain behaviour and the encoding. They do not substitute for
LockedIn's own live run — hence the reproduction paths below.

## Reproduce (one command, unrestricted network)

```sh
npm ci
npm run verify:precompile                       # human-readable; exit 0 only if mainnet returns 1/0
node scripts/verify-precompile.mjs --out docs/evidence/precompile-check-live.json
curl -s -X POST https://rpc.xlayer.tech -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}'   # expect 0xc4 (196)
```

Exit codes: `0` pass · `1` wrong answer (local or live) · `2` live unreachable.
Offline sanity check anywhere: `npm run verify:precompile:offline`.

**Done-criteria for the live claim:** append the unrestricted run's stdout +
JSON here, with block number and timestamp, and update PLAN M0. Until then,
status = *"script proven locally; live proof pending unrestricted run."*
