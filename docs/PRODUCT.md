# LockedIn — Product Spec

> **LockedIn:** check in 5 seconds if a memecoin creator really locked their tokens.
>
> X Layer × Pump.fun Post-Quantum Season hackathon entry. Deadline **6 Jan 2027, 23:59 UTC**.
> This is an independent project, not affiliated with or endorsed by OKX or Pump.fun.

## 1. The problem

Memecoin traders on X Layer / Pump.fun have no fast way to answer one factual question
before aping in:

> **Did this creator actually lock their tokens — or are they free to dump?**

Today that means digging through explorers, wallet histories and lock sites, and
weighing up vague "trust scores" from dashboards. LockedIn replaces that with a
single tap and a factual verdict.

## 2. Users

| User | Goal | Wallet needed? |
|---|---|---|
| **Trader** | Tap a token, read the verdict, decide in 5 seconds | **No** — read-only |
| **Creator** | Seal their identity and lock their dev allocation in 3 taps | Yes — to transfer tokens into the vault |

No accounts, no scores, no feeds. LockedIn is a lookup, not a social app.

## 3. Trader flow (the 5-second check)

1. Open LockedIn, paste / tap a token (contract address or creator address).
2. LockedIn reads X Layer mainnet (chain 196): creator registry seals + vault locks.
3. Show **one verdict** (see §5), the locked amount, and the unlock date where relevant.
4. Nothing else. No hex dumps, no scores, no jargon in the main UI.

Target: verdict on screen in under 5 seconds on a normal connection.

## 4. Creator flow: Seal & Lock (3 taps)

1. **Pick a duration** — 30 / 90 / 180 days (big preset buttons).
2. **Pick an amount** — 25% / 50% / 100% of the creator allocation (presets; custom later).
3. **Tap "Seal & Lock"** — the wizard signs invisibly (see §6) and transfers the chosen
   amount into the vault in one flow.

The creator never sees keys, calldata, hashes or precompile addresses. Signing is
invisible by design (see TECH.md).

## 5. Verdicts — factual only

LockedIn reports **what is on-chain**, never an opinion about safety.

| Verdict | On-chain condition | Trader sees |
|---|---|---|
| **Sealed + locked** | Valid PQ seal for this token/creator **and** vault holds locked tokens with `unlock > now` | Amount locked + unlock date |
| **Sealed only** | Valid PQ seal found, but vault holds **0** locked tokens for this token right now | "Sealed, but no tokens are locked right now" (+ last unlock date if a lock expired) |
| **No seal found** | No registry seal for this token/creator | "No seal found for this token" |

Language rules (hard constraints):

- **Never say "safe", "unsafe", "trusted" or "rug"** about a token or creator.
- **No trust score**, no readiness score, no grade, no stars. Ever.
- Verdicts describe records and balances: what was sealed, what is locked, until when.
- Every verdict links to the on-chain record (seal tx / vault) so anyone can re-check.

## 6. What "sealed" means

A *seal* is a post-quantum creator commitment:

- The creator generates an **ML-DSA-65** (FIPS 204) keypair in the browser. The secret
  key never leaves the page unless the creator chooses to back it up.
- The creator signs a LockedIn seal digest binding: chain (196), registry, vault, token,
  amount, unlock time, and their public key (full digest in TECH.md).
- `PQCreatorRegistry` verifies that signature on-chain via X Layer's native ML-DSA-65
  precompile and records the seal.
- The chosen token amount is transferred into `LaunchLockVault`, timelocked until the
  unlock date.

So "sealed" = *this creator made a quantum-resistant, on-chain commitment to this lock,
at this time*. It is a fact about a record, not a promise about future behaviour.

## 7. Positioning vs. QShield

QShield (BigGbotex/QShield) is the incumbent competitor: PQ launch trust for Pump.fun on
X Layer, with a "Quantum Readiness Score", vault + identity contracts **not yet deployed
as of 30 Dec 2026**.

LockedIn wins differently:

1. **Live first.** Deploy the two contracts to X Layer mainnet and prove a real
   seal + lock end-to-end before the deadline. A deployed, boring lock beats a
   beautiful undeployed design.
2. **Newcomer-simple.** No scores, no hex, no addresses, no jargon in the main UI.
   One tap, one verdict, five seconds.
3. **Factual, not judgemental.** We never call a token safe. QShield scores; LockedIn states.

## 8. Honest limits (say them in the product, not just the docs)

- Account transactions on X Layer are still **ECDSA-signed today**. LockedIn adds
  post-quantum *creator intent* verified on-chain; it does not make accounts quantum-proof.
- Locks cover **only tokens actually transferred into the vault**. A creator's other
  wallets and other tokens are outside the lock — the verdict only speaks for the
  token checked.
- A seal cannot prove a creator will never launch another token, sell from another
  wallet, or behave badly in ways no contract can see.
- Contracts are **unaudited hackathon code**. Amounts at risk are the creator's choice.

## 9. Non-goals (MVP)

- No trust/readiness score, no token ranking, no price data, no trading.
- No claims about Pump.fun internals or bonding curves.
- No social feed, comments, or creator profiles beyond the seal record.
- No custody: LockedIn never holds keys or tokens outside the vault contract.
