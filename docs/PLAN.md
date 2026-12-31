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
- [x] **Live mainnet `1`/`0` from LockedIn's own run — PASS** (owner-run 31 Dec
      2026, unrestricted network; blocks 79,980,707 / 79,980,715;
      `docs/evidence/precompile-check-2026-12-31-live.md`).
- Exit criteria **met**: timestamped unrestricted run, mainnet valid → `1`,
  tampered → `0`, exit 0.

### M1 — Contracts on testnet (chain 1952) *(31 Dec 2026 – 1 Jan)*
- [x] `PQCreatorRegistry.sol` (key registration + seal verification via precompile).
- [x] `LaunchLockVault.sol` (per-token timelock, no admin withdraw).
- [x] Tests with a mock/etched precompile — **46/46 pass** (`npm run test:contracts`):
      valid seal accepted, tampered sig rejected, replay across amounts/tokens/
      unlocks/chains rejected, deposit mismatches, release-before-unlock reverts,
      release-after-unlock + re-lock work. Evidence: `docs/evidence/contract-tests-2026-12-31.md`.
- [x] Deploy script ready (`scripts/deploy.mjs`, testnet default, mainnet gated),
      dry-run verified. **Owner-run pending:** needs a funded testnet wallet —
      run `PRIVATE_KEY=... RPC_URL=https://testrpc.xlayer.tech/terigon node scripts/deploy.mjs`.
- [x] **Deployed to X Layer testnet 31 Dec 2026** (owner-run): registry
      `0x30B1254aD176C8a934e490994aABBD717E3fDcf0`, vault
      `0x37BE20A35A1e0a24c1d37AbCaf3d2c6B9319b1b0` — see
      `docs/evidence/deploy-chain1952-2026-12-31.json`.
- [x] **Seal + lock a test ERC20 end-to-end on testnet — DONE 31 Dec 2026**
      (owner-run): mock token `0x375dd28c77c652FcE4b557F4BcA6eaB4E5971c2f`,
      seal tx `0xfcd32509…`, deposit tx `0xa9bc209e…`, 1000 locked until
      30 Jan 2027, real precompile verified on-chain.
      Evidence: `docs/evidence/seal-demo-chain1952-2026-12-31.json`.

### M2 — Mainnet deployment (chain 196) *(next, owner-run)*
Runbook (each step with a **fresh throwaway deployer wallet**, key in terminal only):
1. Generate deployer, fund its address from OKX **mainnet** account with a little OKB (~0.05–0.1).
2. `PRIVATE_KEY=... RPC_URL=https://rpc.xlayer.tech EXPECTED_CHAIN_ID=196 ALLOW_MAINNET=1 node scripts/deploy.mjs`
3. Verify both contracts on the X Layer explorer; record addresses/txs in `docs/evidence/`.
4. Fill `mainnet.registry/vault` in `web/src/config.js`; rebuild frontend.
5. `EXPECTED_CHAIN_ID=196 RPC_URL=https://rpc.xlayer.tech REGISTRY_ADDRESS=... VAULT_ADDRESS=... PRIVATE_KEY=... node scripts/seal-demo.mjs`
   (seal a small REAL demo token lock on mainnet — the headline proof).
- [ ] (runbook steps 1–5 above)
- [ ] Fund deployer with OKB; deploy registry + vault to **mainnet**; verify sources
      on the explorer; record addresses + txs in `docs/evidence/deploy-mainnet-*.md`.
- [ ] Create a real demo memecoin (test token first, then a Pump.fun-style launch
      if applicable), Seal & Lock 100% for 30 days, screenshot the unlock date.
- This is the headline edge over QShield: **live contracts**, not screenshots.

### M3 — Frontend MVP *(built 31 Dec, ahead of schedule)*
- [x] Trader check (`web/`): paste token (+ optional creator) → verdict
      (Sealed + locked / Sealed only / No seal found) + amount + unlock date,
      read live from testnet contracts. No wallet, no scores, no "safe".
- [x] Creator wizard: connect wallet → load token → 30/90/180 days →
      25/50/100% → **Seal & Lock** (approve → invisible ML-DSA-65 sign →
      seal → deposit). Key kept in-memory per session (+ optional seed reuse).
- [ ] Deploy to Vercel; mainnet addresses wired at M2.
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
