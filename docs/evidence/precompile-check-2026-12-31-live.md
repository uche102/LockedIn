# Evidence — LIVE ML-DSA-65 precompile check PASS, 31 Dec 2026 (owner-run)

**Result: X Layer mainnet precompile verifies a real LockedIn ML-DSA-65 signature
(`0x…01`) and rejects a tampered signature (`0x…00`) — on both mainnet RPCs.**

- Run by: repo owner (`uche102`) on their own machine (`DESKTOP-IO6KJF`), unrestricted egress
- When: 31 Dec 2026, after the sandbox run recorded in
  `precompile-check-2026-12-31.md` (sandbox egress + GitHub Actions billing lock
  had blocked the live phase there — see that file; nothing about the script changed)
- Script: `scripts/verify-precompile.mjs` (unmodified; node v22.23.3,
  `@noble/post-quantum` 0.7.1, `@noble/hashes` 2.4.0)
- Method: read-only `eth_call` only — no transaction, no funds. Throwaway keypair
  generated in memory and zeroed; calldata `pk(1952)‖sig(3309)‖msg(32)` = 5293 bytes.

## Verbatim output

```
$ git clone https://github.com/uche102/LockedIn.git && cd LockedIn
$ git checkout arena/15d020da-lockedin
$ npm ci && npm run verify:precompile

LockedIn — ML-DSA-65 precompile check (read-only eth_call)
  precompile : 0x786c617965720000000000000000000000000100
  node v22.23.3 | @noble/post-quantum 0.7.1 | @noble/hashes 2.4.0
  sizes pk/sk/sig/msg: 1952/4032/3309/32 bytes
  calldata pk||sig||msg: 5293 bytes (sha256 e9c2f006524c6287…), gas formula 9006
  LOCAL verify: valid=true tamperedSig=false tamperedMsg=false (117 ms) -> PASS
  LIVE X Layer mainnet (https://rpc.xlayer.tech): chain 196 block 79980707 valid->0x0000000000000000000000000000000000000000000000000000000000000001 (true) tampered->0x0000000000000000000000000000000000000000000000000000000000000000 (false) estimateGas=234646 -> PASS
  LIVE X Layer mainnet (alt RPC) (https://xlayerrpc.okx.com): chain 196 block 79980715 valid->0x0000000000000000000000000000000000000000000000000000000000000001 (true) tampered->0x0000000000000000000000000000000000000000000000000000000000000000 (false) estimateGas=234646 -> PASS
  LIVE X Layer testnet (reference) (https://testrpc.xlayer.tech/terigon): chain 1952 block 50290917 valid->0x0000000000000000000000000000000000000000000000000000000000000001 (true) tampered->0x0000000000000000000000000000000000000000000000000000000000000000 (false) estimateGas=234646 -> PASS
  LIVE verdict: PASS (mainnet returned 1 for valid, 0 for tampered)
Result: local=PASS live="PASS (mainnet returned 1 for valid, 0 for tampered)" exit=0
```

## Reading the numbers

| Endpoint | Chain | Block | Valid sig | Tampered sig | `eth_estimateGas` |
|---|---|---|---|---|---|
| `rpc.xlayer.tech` (mainnet) | 196 | 79,980,707 | `0x…01` ✅ | `0x…00` ✅ | 234,646 |
| `xlayerrpc.okx.com` (mainnet alt) | 196 | 79,980,715 | `0x…01` ✅ | `0x…00` ✅ | 234,646 |
| `testrpc.xlayer.tech/terigon` (testnet) | 1952 | 50,290,917 | `0x…01` ✅ | `0x…00` ✅ | 234,646 |

- `estimateGas` (≈234.6k) is the full `eth_estimateGas` for the call transaction
  (intrinsic + calldata + precompile), **not** the precompile's internal schedule
  (SDK formula: 9000 + 6/word = 9006 for a 32-byte msg). Contract calls to the
  precompile should forward generous gas; re-measure at deploy time. This matches
  pq-attest's independent 234,615 (30 Dec 2026) to within calldata/estimation noise.
- Mainnet blocks ≈79.98M are past the v0.0.8.2 activation block 79,227,000 — the
  precompile is live on mainnet, as announced 24 Dec 2026.

## Status update

- **M0 exit criteria met:** LockedIn's own timestamped run shows mainnet
  valid → `1`, tampered → `0`. Anyone can reproduce:
  `npm ci && npm run verify:precompile` (exit 0 = pass; requires unrestricted
  egress to the RPC host).
- Creative note: each run generates a fresh keypair (hedged signing), so
  calldata hashes differ per run — the block numbers above pin *this* run.
