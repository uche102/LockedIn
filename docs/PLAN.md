# LockedIn — Plan to deadline

**Deadline: 6 January 2027, 23:59 UTC.** Today (31 Dec 2026): 6 days remain.
Strategy: **deploy live and simple** — beat QShield (contracts undeployed as of
30 Dec) by shipping a real seal + lock on mainnet, not by adding features.

## Milestones

### M0 — Spec + precompile proof *(today, 31 Dec 2026)*
- [x] README + PRODUCT/TECH/PLAN spec pushed to `uche102/LockedIn` (PR #1).
- [x] `scripts/verify-precompile.mjs`: throwaway ML-DSA-65 keypair, sign, local
      verify valid/tampered — **PASS** locally; live `eth_call` phase included.
- [x] Output saved under `docs/evidence/` — see the 31 Dec evidence file for the
      full honest status (sandbox egress blocks RPC hosts; GitHub Actions account
      is billing-locked, run 52930377735 never started).
- [ ] **Live mainnet `1`/`0` from LockedIn's own run** — pending one-command run
      on an unrestricted network: `npm ci && npm run verify:precompile`
      (expected `1`/`0`; independently proved 30 Dec by pq-attest + QShield).
- Exit criteria: evidence file contains a timestamped unrestricted run with block
  number showing mainnet valid → `1`, tampered → `0`.

### M1 — Contracts on testnet (chain 1952) *(1 Jan)*
- [ ] `PQCreatorRegistry.sol` (key registration + seal verification via precompile).
- [ ] `LaunchLockVault.sol` (per-token timelock, no admin withdraw).
- [ ] Tests with a mock/etched precompile: valid seal accepted, tampered sig rejected,
      replay across amounts/tokens/chains rejected, release before unlock reverts.
- [ ] Deploy to X Layer **testnet**; seal + lock a test ERC20 end-to-end.

### M2 — Mainnet deployment (chain 196) *(2–3 Jan)*
- [ ] Fund deployer with OKB; deploy registry + vault to **mainnet**; verify sources
      on the explorer; record addresses + txs in `docs/evidence/deploy-mainnet-*.md`.
- [ ] Create a real demo memecoin (test token first, then a Pump.fun-style launch
      if applicable), Seal & Lock 100% for 30 days, screenshot the unlock date.
- This is the headline edge over QShield: **live contracts**, not screenshots.

### M3 — Frontend MVP *(3–5 Jan)*
- [ ] Trader check: paste token → verdict (Sealed + locked / Sealed only /
      No seal found) + amount + unlock date. No wallet, no scores, no "safe".
- [ ] Creator wizard: 3 taps — 30/90/180 days → 25/50/100% → **Seal & Lock**,
      ML-DSA-65 signing invisible in-browser (`@noble/post-quantum` 0.7.1).
- [ ] Deploy to Vercel; link verdicts to explorer records.
- [ ] Buy/merge domain polish only if time remains — function over decoration.

### M4 — Submission *(5–6 Jan, buffer day)*
- [ ] README final: live links, demo token, addresses, honest limits, repro steps.
- [ ] Demo video: trader 5-second check + creator 3-tap seal on mainnet, one take.
- [ ] Hackathon submission form before **23:59 UTC, 6 Jan** — submit a day early target.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Precompile gas/address changes (SDK says "not final") | Re-run M0 check before deploying; forward generous gas; pin evidence by block number |
| Mainnet deploy funding delays (OKB for deployer) | Start M1 on testnet immediately; fund mainnet wallet in parallel on 1 Jan |
| Contract bug locks funds wrongly | Keep vault logic minimal; testnet soak; tiny first mainnet lock, then demo lock |
| Scope creep (scores, profiles, feeds) | PRODUCT.md non-goals are binding; every feature must serve the 5-second verdict or the 3-tap seal |
| Creator key loss in browser | MVP copy states limits plainly; wizard warns before sealing; no recovery promises |

## Explicit non-goals for the deadline

Trust scores · token rankings · price charts · social features · SLH-DSA support ·
PQ account abstraction · audits (state "unaudited" plainly instead).
