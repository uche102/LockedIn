# LockedIn

**See in 5 seconds if a memecoin creator really locked their tokens.**

LockedIn is an entry for the **X Layer × Pump.fun Post-Quantum Season** hackathon
(deadline 6 Jan 2027, 23:59 UTC). Independent project — not affiliated with or
endorsed by OKX or Pump.fun.

- **Traders** (no wallet needed): tap a token → one factual verdict.
- **Creators**: 3-tap wizard (30/90/180 days · 25/50/100%) → **Seal & Lock**.
  ML-DSA-65 signing happens invisibly in the browser; X Layer mainnet itself
  verifies it via its native post-quantum precompile.

No hex, addresses, scores or jargon in the main UI. We never call a token
"safe" — we state what is sealed and what is locked. Ever.

## Verdicts (factual only)

| Verdict | Meaning |
|---|---|
| **Sealed + locked** | Valid PQ seal on-chain **and** tokens locked in the vault — amount + unlock date shown |
| **Sealed only** | Valid seal found, but no tokens are locked in the vault right now |
| **No seal found** | LockedIn has no seal record for this token/creator |

No trust score. No safety claims.

## How it works

```
Creator: 3 taps ──ML-DSA-65 seal (browser)──▶ PQCreatorRegistry ──staticcall──▶ ML-DSA precompile
                              │                                                  0x786c…0100 (chain 196)
                              └── ERC20 transfer ──▶ LaunchLockVault (timelocked)
Trader:  tap token ──read registry + vault──▶ Sealed+locked / Sealed only / No seal found
```

- **Chain:** X Layer mainnet, chain 196. RPC `https://rpc.xlayer.tech`.
- **Precompile:** ML-DSA-65 verify at `0x786c617965720000000000000000000000000100`.
  Input `pk(1952) ‖ sig(3309) ‖ msg`, output word `1` valid / `0` invalid.
- **Contracts:** `PQCreatorRegistry` + ERC20 `LaunchLockVault` (in `contracts/` —
  see [TECH.md](docs/TECH.md)). Unaudited hackathon code.

### Honest limits

- X Layer account transactions are still ECDSA-signed today. LockedIn adds
  post-quantum creator intent verified on-chain — not quantum-proof accounts.
- Locks cover **only tokens actually transferred into the vault**.
- A seal is a factual on-chain record, not a promise about a creator's future behaviour.

## Spec (start here)

- [PRODUCT.md](docs/PRODUCT.md) — users, 5-second trader flow, 3-tap creator wizard, language rules
- [TECH.md](docs/TECH.md) — chain facts, precompile spec, contract design, crypto choices
- [PLAN.md](docs/PLAN.md) — milestones to the 6 Jan 2027 deadline
- [docs/evidence/](docs/evidence/) — dated proof outputs (precompile checks, deploys)

## Reproduce today's proof: live ML-DSA precompile check

Read-only `eth_call` — no transaction, no funds. Generates a throwaway ML-DSA-65
keypair, signs a digest, and asks X Layer **mainnet** to verify: valid → `1`,
tampered → `0`.

```sh
npm ci
npm run verify:precompile
# or machine-readable:
node scripts/verify-precompile.mjs --out evidence.json
```

Requires Node ≥ 20.19 and unrestricted egress to `rpc.xlayer.tech`
(some sandboxes allowlist GitHub/npm only — see the dated evidence file).
Endpoints can be overridden with `XLAYER_RPC_URL`.

## Status

- [x] Spec: README + `docs/PRODUCT.md` / `TECH.md` / `PLAN.md`
- [x] Read-only ML-DSA precompile check — **live PASS on mainnet** (valid → `1`, tampered → `0`; see [live evidence](docs/evidence/precompile-check-2026-12-31-live.md))
- [x] Contracts (`PQCreatorRegistry`, `LaunchLockVault`) — **live on testnet** (registry `0x30B1…Dcf0`, vault `0x37BE…91b0`); mainnet deployment is M2
- [x] Frontend MVP (`web/`): trader 5-second check + creator 3-tap Seal & Lock on testnet — Vercel deploy + mainnet wiring pending

Competitor context: QShield is building PQ launch trust for Pump.fun on X Layer;
their contracts were not deployed as of 30 Dec 2026. LockedIn wins by deploying
live and staying newcomer-simple.
