# Contracts — LockedIn M1

Two contracts for X Layer (mainnet 196 / testnet 1952). **Unaudited hackathon code.**

| Contract | Purpose |
|---|---|
| `PQCreatorRegistry.sol` | Registers creator ML-DSA-65 keys (hash stored, full pk in event; possession proof required); verifies seals via the native precompile `0x786c…0100` (staticcall, `pk‖sig‖digest`); domain-separated digest binds chain/registry/vault/creator/token/amount/unlock/pkHash |
| `LaunchLockVault.sol` | Per-(creator,token) ERC20 timelock. Deposit only against a matching registry seal; release permissionless after `unlockTs` (funds always to creator); no admin withdraw |

Toolchain is deliberately **Node-only** (solc-js 0.8.28 + `@ethereumjs/vm` — no
Foundry needed, works in restricted sandboxes). Solidity sources are standard 0.8.28.

## Test (local, mock precompile)

```sh
npm ci
npm run test:contracts
```

46 checks: valid seal accepted; tampered sig / replayed amount / wrong token /
wrong unlock rejected; key mismatch; param validation; deposit amount/unlock
mismatch; double-deposit; early release; release-after-unlock (by anyone);
re-lock after release; `setVault` one-time; seal before wiring; and cross-chain
replay (chain-1 signature rejected on chain 1952, accepted on its own chain).

Security review safeguards (31 Dec 2026, all covered by tests above):
- `setVault` is **deployer-only** (no wiring frontrun with a fake vault)
- `registerKey` requires a PQ **possession proof** (no key squatting)
- Each seal is **consumed by at most one deposit** (`SealAlreadyUsed`)
- Deposit under a **stale/matured seal** is rejected (`UnlockInPast`)
- **Fee-on-transfer** deposits rejected (vault must receive exactly the sealed amount)
- USDT-style **no-return-value** tokens supported via safe-transfer helpers

The precompile is **mocked** in tests (etched at the real address, toy
SHA-256 signature scheme mirroring the real layout/output). Real ML-DSA-65
verification is proved live in `scripts/verify-precompile.mjs` — mainnet PASS
31 Dec 2026, see `docs/evidence/precompile-check-2026-12-31-live.md`.

## Deploy (owner-run, testnet first)

```sh
node scripts/deploy.mjs --dry-run   # compile + plan, no network

# X Layer testnet (chain 1952) — needs a little testnet OKB in the deployer wallet:
PRIVATE_KEY=0x... RPC_URL=https://testrpc.xlayer.tech/terigon node scripts/deploy.mjs

# Mainnet (196) only after testnet soak, explicitly:
PRIVATE_KEY=0x... RPC_URL=https://rpc.xlayer.tech EXPECTED_CHAIN_ID=196 ALLOW_MAINNET=1 node scripts/deploy.mjs
```

Deploy order: registry → vault(registry) → `registry.setVault(vault)` (once).
Addresses + txs are written to `docs/evidence/deploy-chain<id>-<date>.json`.
Verify sources on the explorer, then Seal & Lock a small test amount first.

Gas note: forwarding `PQ_GAS = 2,000,000` to the precompile staticcall.
Our measured full verify-call `eth_estimateGas` was 234,646 (mainnet, 31 Dec 2026);
re-measure on testnet before mainnet.
