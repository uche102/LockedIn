#!/usr/bin/env node
// LockedIn — live, read-only ML-DSA-65 precompile check on X Layer mainnet.
//
// Generates a throwaway ML-DSA-65 (FIPS 204) keypair, signs a 32-byte digest,
// then asks the chain's native precompile to verify via eth_call:
//   valid signature    -> 0x..01
//   tampered signature -> 0x..00
// No transaction is sent, no funds move, and the secret key never leaves this
// process (it is zeroed after signing; only hashes/sizes are recorded).
//
// Encoding follows the official OKX xlayer-pqc SDK (okx/xlayer-sdk, pqc/js):
//   calldata = pk(1952) || sig(3309) || msg,  empty sign/verify context,
//   hedged signing, @noble/post-quantum pinned to 0.7.1 (see package.json).
//
// Usage:
//   node scripts/verify-precompile.mjs [--out evidence.json] [--offline]
//   XLAYER_RPC_URL=https://rpc.xlayer.tech node scripts/verify-precompile.mjs
//
// Exit codes: 0 = local pass (+ live pass unless --offline)
//             1 = local or live verification FAILED (wrong answer)
//             2 = live check unreachable on every endpoint (e.g. egress
//                 allowlist blocks the RPC host) — local results still printed

import { createHash, randomBytes as nodeRandomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { sha3_256, shake256 } from '@noble/hashes/sha3.js';

const PRECOMPILE = '0x786c617965720000000000000000000000000100';
const PK_LEN = 1952;
const SK_LEN = 4032;
const SIG_LEN = 3309;
const SEED_LEN = 32;
const EMPTY_CONTEXT = new Uint8Array(0);
// Pinned versions — keep in sync with package.json (official SDK pins).
const NOBLE_PQ_VERSION = '0.7.1';
const NOBLE_HASHES_VERSION = '2.4.0';

const args = process.argv.slice(2);
const optOut = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
const offline = args.includes('--offline');
const startedAt = new Date().toISOString();

const DEFAULT_NETWORKS = [
  { name: 'X Layer mainnet', rpc: 'https://rpc.xlayer.tech', expectedChainId: 196 },
  { name: 'X Layer mainnet (alt RPC)', rpc: 'https://xlayerrpc.okx.com', expectedChainId: 196 },
  { name: 'X Layer testnet (reference)', rpc: 'https://testrpc.xlayer.tech/terigon', expectedChainId: 1952 },
];
const NETWORKS = process.env.XLAYER_RPC_URL
  ? process.env.XLAYER_RPC_URL.split(',').map((u) => u.trim()).filter(Boolean)
      .map((rpc) => ({ name: 'Custom RPC', rpc, expectedChainId: Number(process.env.XLAYER_CHAIN_ID || 196) }))
  : DEFAULT_NETWORKS;

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const toHex = (bytes) => '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const estimateGasFormula = (msgLen) => 9000 + 6 * Math.ceil(msgLen / 32);

function decodeWord(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hex)) return `unexpected:${String(hex).slice(0, 80)}`;
  const v = BigInt(hex);
  if (v === 1n) return true;
  if (v === 0n) return false;
  return `unexpected-word:${hex}`;
}

async function rpc(url, method, params, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
    });
    const json = await res.json();
    if (json.error) throw new Error(`${method} RPC error: ${JSON.stringify(json.error)}`);
    return json.result;
  } finally {
    clearTimeout(t);
  }
}

function describeError(e) {
  const cause = e?.cause;
  const parts = [e?.name, e?.message].filter(Boolean);
  if (cause?.code) parts.push(`causeCode=${cause.code}`);
  if (cause?.message && cause.message !== e?.message) parts.push(`cause=${cause.message}`);
  if (cause?.errno) parts.push(`errno=${cause.errno}`);
  return parts.join(': ');
}

// ---------- Local phase: keygen, sign, verify, tamper (pure FIPS 204) ----------
const t0 = performance.now();
const seed = new Uint8Array(nodeRandomBytes(SEED_LEN));
let secretKey;
let local;
try {
  const kp = ml_dsa65.keygen(seed);
  secretKey = kp.secretKey;
  const publicKey = kp.publicKey;

  // SDK-parity sanity: recomputed pk must match, tr = SHAKE256(pk,64) at sk[64..128]
  const recomputed = ml_dsa65.getPublicKey(secretKey);
  const tr = shake256(publicKey, { dkLen: 64 });
  const pkConsistent =
    recomputed.length === publicKey.length &&
    recomputed.every((b, i) => b === publicKey[i]) &&
    tr.every((b, i) => b === secretKey[64 + i]);

  const msg = sha3_256(new TextEncoder().encode('LockedIn|XLayer|ML-DSA-65 precompile check|2026-12-31'));
  const rnd = new Uint8Array(nodeRandomBytes(32)); // hedged signing, like SDK `sign`
  let sig;
  try {
    sig = ml_dsa65.sign(msg, secretKey, { context: EMPTY_CONTEXT, extraEntropy: rnd });
  } finally {
    rnd.fill(0);
  }

  const localValid = ml_dsa65.verify(sig, msg, publicKey, { context: EMPTY_CONTEXT });
  const badSig = Uint8Array.from(sig);
  badSig[0] ^= 0xff;
  const localTamperedSig = ml_dsa65.verify(badSig, msg, publicKey, { context: EMPTY_CONTEXT });
  const localTamperedMsg = ml_dsa65.verify(sig, sha3_256(new TextEncoder().encode('tampered message')), publicKey, { context: EMPTY_CONTEXT });

  const encode = (s) => {
    const input = new Uint8Array(PK_LEN + SIG_LEN + msg.length);
    input.set(publicKey, 0);
    input.set(s, PK_LEN);
    input.set(msg, PK_LEN + SIG_LEN);
    return input;
  };
  const goodInput = encode(sig);
  const badInput = encode(badSig);

  local = {
    pkConsistent,
    sizes: { seed: seed.length, secretKey: secretKey.length, publicKey: publicKey.length, signature: sig.length, message: msg.length },
    expectedSizes: { seed: SEED_LEN, secretKey: SK_LEN, publicKey: PK_LEN, signature: SIG_LEN },
    messageHex: toHex(msg),
    publicKeySha256: sha256Hex(publicKey),
    signatureSha256: sha256Hex(sig),
    tamperedSignatureSha256: sha256Hex(badSig),
    calldata: {
      validBytes: goodInput.length,
      tamperedBytes: badInput.length,
      validSha256: sha256Hex(goodInput),
      tamperedSha256: sha256Hex(badInput),
      layout: 'pk(1952) || sig(3309) || msg(32)',
      gasFormula: estimateGasFormula(msg.length),
    },
    verifyValid: localValid,
    verifyTamperedSignature: localTamperedSig,
    verifyTamperedMessage: localTamperedMsg,
    requests: {
      valid: { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: PRECOMPILE, data: toHex(goodInput) }, 'latest'] },
      tampered: { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: PRECOMPILE, data: toHex(badInput) }, 'latest'] },
    },
  };
  // Keep full request bodies out of stdout/evidence JSON (10 KB hex each);
  // they are reproducible by re-running. Hashes above pin what was sent.
  var goodRequest = local.requests.valid;
  var badRequest = local.requests.tampered;
  delete local.requests;

  secretKey.fill(0);
  sig.fill(0);
  badSig.fill(0);
} catch (e) {
  console.error(`LOCAL PHASE FAILED: ${describeError(e)}`);
  process.exit(1);
} finally {
  seed.fill(0);
  if (secretKey) secretKey.fill(0);
}
const localMs = Math.round(performance.now() - t0);

const localPass =
  local.pkConsistent &&
  local.sizes.publicKey === PK_LEN &&
  local.sizes.secretKey === SK_LEN &&
  local.sizes.signature === SIG_LEN &&
  local.verifyValid === true &&
  local.verifyTamperedSignature === false &&
  local.verifyTamperedMessage === false;

console.log('LockedIn — ML-DSA-65 precompile check (read-only eth_call)');
console.log(`  precompile : ${PRECOMPILE}`);
console.log(`  node ${process.version} | @noble/post-quantum ${NOBLE_PQ_VERSION} | @noble/hashes ${NOBLE_HASHES_VERSION}`);
console.log(`  sizes pk/sk/sig/msg: ${local.sizes.publicKey}/${local.sizes.secretKey}/${local.sizes.signature}/${local.sizes.message} bytes`);
console.log(`  calldata pk||sig||msg: ${local.calldata.validBytes} bytes (sha256 ${local.calldata.validSha256.slice(0, 16)}…), gas formula ${local.calldata.gasFormula}`);
console.log(`  LOCAL verify: valid=${local.verifyValid} tamperedSig=${local.verifyTamperedSignature} tamperedMsg=${local.verifyTamperedMessage} (${localMs} ms) -> ${localPass ? 'PASS' : 'FAIL'}`);

if (!localPass) {
  console.error('Local FIPS 204 verification failed — not proceeding to live calls.');
  process.exit(1);
}

// ---------- Live phase: eth_call against each endpoint ----------
const networks = [];
let liveVerdict = 'skipped (--offline)';
let exitCode = 0;

if (offline) {
  console.log('  LIVE: skipped (--offline). Local-only result.');
} else {
  let mainnetPass = false;
  let mainnetWrongAnswer = false;
  let anyReachable = false;

  for (const net of NETWORKS) {
    const rec = { name: net.name, rpc: net.rpc, expectedChainId: net.expectedChainId };
    try {
      rec.chainId = parseInt(await rpc(net.rpc, 'eth_chainId', []), 16);
      rec.blockNumber = parseInt(await rpc(net.rpc, 'eth_blockNumber', []), 16);
      try { rec.gasPriceWei = parseInt(await rpc(net.rpc, 'eth_gasPrice', []), 16); } catch { rec.gasPriceWei = null; }
      rec.codeAtPrecompile = await rpc(net.rpc, 'eth_getCode', [PRECOMPILE, 'latest']);
      const goodRaw = await rpc(net.rpc, 'eth_call', [goodRequest.params[0], 'latest']);
      const badRaw = await rpc(net.rpc, 'eth_call', [badRequest.params[0], 'latest']);
      rec.validSignature = { raw: goodRaw, decoded: decodeWord(goodRaw) };
      rec.tamperedSignature = { raw: badRaw, decoded: decodeWord(badRaw) };
      try {
        rec.estimateGasValidCall = parseInt(await rpc(net.rpc, 'eth_estimateGas', [goodRequest.params[0]]), 16);
      } catch (e) {
        rec.estimateGasValidCall = `error: ${describeError(e)}`;
      }
      anyReachable = true;
      const ok = rec.chainId === net.expectedChainId && rec.validSignature.decoded === true && rec.tamperedSignature.decoded === false;
      rec.verdict = ok ? 'PASS' : 'WRONG-ANSWER';
      if (net.expectedChainId === 196) {
        if (ok) mainnetPass = true; else mainnetWrongAnswer = true;
      }
      console.log(`  LIVE ${net.name} (${net.rpc}): chain ${rec.chainId} block ${rec.blockNumber} valid->${goodRaw} (${rec.validSignature.decoded}) tampered->${badRaw} (${rec.tamperedSignature.decoded}) estimateGas=${rec.estimateGasValidCall} -> ${rec.verdict}`);
    } catch (e) {
      rec.error = describeError(e);
      rec.verdict = 'UNREACHABLE';
      networks.push(rec);
      console.log(`  LIVE ${net.name} (${net.rpc}): UNREACHABLE — ${rec.error}`);
      continue;
    }
    networks.push(rec);
  }

  if (mainnetPass) {
    liveVerdict = 'PASS (mainnet returned 1 for valid, 0 for tampered)';
    exitCode = 0;
  } else if (mainnetWrongAnswer) {
    liveVerdict = 'FAIL (mainnet reachable but returned a wrong answer)';
    exitCode = 1;
  } else if (anyReachable) {
    liveVerdict = 'FAIL (no mainnet endpoint passed)';
    exitCode = 1;
  } else {
    liveVerdict = 'UNREACHABLE (all endpoints failed — check egress/network)';
    exitCode = 2;
  }
  console.log(`  LIVE verdict: ${liveVerdict}`);
}

const summary = {
  tool: 'LockedIn verify-precompile',
  startedAt,
  finishedAt: new Date().toISOString(),
  precompile: PRECOMPILE,
  runtime: { node: process.version, noblePostQuantum: NOBLE_PQ_VERSION, nobleHashes: NOBLE_HASHES_VERSION },
  local: { ...local, durationMs: localMs, pass: localPass },
  live: { verdict: liveVerdict, offline, networks },
  exitCode,
  readOnly: true,
  note: 'eth_call only; no transaction sent. Throwaway keypair generated in memory and zeroed; only hashes/sizes recorded. Re-running generates a fresh keypair/signature, so hashes differ per run.',
};

if (optOut) {
  mkdirSync(dirname(optOut) || '.', { recursive: true });
  writeFileSync(optOut, JSON.stringify(summary, null, 2) + '\n');
  console.log(`  Evidence JSON written: ${optOut}`);
}
console.log(`Result: local=${localPass ? 'PASS' : 'FAIL'} live="${liveVerdict}" exit=${exitCode}`);
process.exit(exitCode);
