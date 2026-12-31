#!/usr/bin/env node
// LockedIn — end-to-end Seal & Lock demo (owner-run, X Layer testnet default).
//
// Deploys a mock ERC20 (unless TOKEN_ADDRESS is set), mints + approves, signs
// the registry seal digest with a fresh in-memory ML-DSA-65 keypair (the same
// invisible-browser-signing flow the frontend will use), seals on-chain via
// the real precompile, deposits into the vault, and reads back the verdict.
//
// Usage:
//   PRIVATE_KEY=0x... node scripts/seal-demo.mjs --dry-run   # compile + plan only
//   PRIVATE_KEY=0x... RPC_URL=https://testrpc.xlayer.tech/terigon node scripts/seal-demo.mjs
//
// Env overrides: REGISTRY_ADDRESS, VAULT_ADDRESS, TOKEN_ADDRESS,
// EXPECTED_CHAIN_ID (1952), AMOUNT ("1000"), LOCK_DAYS ("30").
// The ML-DSA secret key/seed exist only in memory and are zeroed; never logged.
import { randomBytes, createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ethers } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { compileContracts, ALL_SOURCES } from './lib/compile.mjs';

const DEFAULT_REGISTRY = '0x30B1254aD176C8a934e490994aABBD717E3fDcf0'; // testnet, 31 Dec 2026
const DEFAULT_VAULT = '0x37BE20A35A1e0a24c1d37AbCaf3d2c6B9319b1b0'; // testnet, 31 Dec 2026
const contracts = compileContracts(ALL_SOURCES);
const dryRun = process.argv.includes('--dry-run');
const rpcUrl = process.env.RPC_URL || 'https://testrpc.xlayer.tech/terigon';
const expectedChainId = Number(process.env.EXPECTED_CHAIN_ID || 1952);
const registryAddr = process.env.REGISTRY_ADDRESS || DEFAULT_REGISTRY;
const vaultAddr = process.env.VAULT_ADDRESS || DEFAULT_VAULT;
const amount = ethers.parseUnits(process.env.AMOUNT || '1000', 18);
const lockDays = Number(process.env.LOCK_DAYS || '30');

console.log('LockedIn Seal & Lock demo');
console.log(`  registry ${registryAddr}`);
console.log(`  vault    ${vaultAddr}`);
console.log(`  token    ${process.env.TOKEN_ADDRESS || '(deploy a fresh MockERC20)'}`);
console.log(`  amount   ${ethers.formatUnits(amount, 18)} (mock 18dp), lock ${lockDays} days`);
if (dryRun) {
  console.log('DRY RUN ok — compiles clean. Re-run without --dry-run (with PRIVATE_KEY) to broadcast on testnet.');
  process.exit(0);
}
if (!process.env.PRIVATE_KEY) {
  console.error('ERROR: PRIVATE_KEY env var required (or use --dry-run). Never commit or share it.');
  process.exit(1);
}

const provider = new ethers.JsonRpcProvider(rpcUrl);
const network = await provider.getNetwork();
if (Number(network.chainId) !== expectedChainId) {
  console.error(`ERROR: RPC chainId ${network.chainId} != expected ${expectedChainId}. Aborting.`);
  process.exit(1);
}
const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);
const creator = wallet.address;
console.log(`  creator (deployer/creator wallet): ${creator}`);

const registry = new ethers.Contract(registryAddr, contracts.PQCreatorRegistry.abi, wallet);
const vaultC = new ethers.Contract(vaultAddr, contracts.LaunchLockVault.abi, wallet);
if ((await registry.vault()) !== vaultAddr) {
  console.error('ERROR: registry.vault() does not match VAULT_ADDRESS. Aborting.');
  process.exit(1);
}

// Token: existing or fresh mock
let tokenAddr = process.env.TOKEN_ADDRESS;
let token;
if (!tokenAddr) {
  const f = new ethers.ContractFactory(contracts.MockERC20.abi, contracts.MockERC20.bytecode, wallet);
  token = await f.deploy();
  await token.waitForDeployment();
  tokenAddr = await token.getAddress();
  console.log(`  MockERC20 deployed: ${tokenAddr} tx=${token.deploymentTransaction().hash}`);
} else {
  token = new ethers.Contract(tokenAddr, contracts.MockERC20.abi, wallet);
}
const mintTx = await token.mint(creator, amount * 2n);
await mintTx.wait();
const apprTx = await token.approve(vaultAddr, amount);
await apprTx.wait();
console.log(`  minted + approved ${ethers.formatUnits(amount, 18)} tokens`);

// ML-DSA-65 keypair + sign the on-chain seal digest (invisible signing flow)
const unlockTs = BigInt(Math.floor(Date.now() / 1000) + lockDays * 86400);
const seed = new Uint8Array(randomBytes(32));
let sk;
let pk;
let sig;
try {
  ({ secretKey: sk, publicKey: pk } = ml_dsa65.keygen(seed));
  const pkHex = '0x' + Buffer.from(pk).toString('hex');
  const pkHash = ethers.keccak256(pkHex);
  const digest = await registry.sealDigest(creator, tokenAddr, amount, unlockTs, pkHash);
  const msg = ethers.getBytes(digest);
  const rnd = new Uint8Array(randomBytes(32));
  try {
    sig = ml_dsa65.sign(msg, sk, { context: new Uint8Array(0), extraEntropy: rnd });
  } finally {
    rnd.fill(0);
  }
  if (!ml_dsa65.verify(sig, msg, pk, { context: new Uint8Array(0) })) {
    throw new Error('local ML-DSA verify failed — aborting before broadcast');
  }
  const sigHex = '0x' + Buffer.from(sig).toString('hex');
  console.log(`  pkHash ${pkHash}`);
  console.log(`  digest ${digest} unlock ${unlockTs} (${new Date(Number(unlockTs) * 1000).toISOString()})`);

  const sealTx = await registry.seal(pkHex, sigHex, tokenAddr, amount, unlockTs);
  await sealTx.wait();
  console.log(`  SEALED tx=${sealTx.hash} (real precompile verified on-chain)`);

  const depTx = await vaultC.deposit(tokenAddr, amount, unlockTs);
  await depTx.wait();
  console.log(`  DEPOSITED tx=${depTx.hash}`);

  const latest = await registry.latestSeal(creator, tokenAddr);
  const lock = await vaultC.lockOf(tokenAddr, creator);
  const lockedBal = await vaultC.lockedBalance(tokenAddr);
  const vaultBal = await token.balanceOf(vaultAddr);
  console.log('\nVerdict read-back:');
  console.log(`  latestSeal amount=${latest.amount.toString()} unlockTs=${latest.unlockTs.toString()} exists=${latest.exists}`);
  console.log(`  lockOf amount=${lock.amount.toString()} unlockTs=${lock.unlockTs.toString()} released=${lock.released} exists=${lock.exists}`);
  console.log(`  lockedBalance(token)=${lockedBal.toString()} vault token balance=${vaultBal.toString()}`);
  console.log('  => Sealed + locked ✔');

  const evidence = {
    tool: 'LockedIn seal-demo (owner-run)',
    date: new Date().toISOString(),
    chainId: expectedChainId,
    rpc: rpcUrl,
    creator,
    registry: registryAddr,
    vault: vaultAddr,
    token: tokenAddr,
    amount: amount.toString(),
    unlockTs: unlockTs.toString(),
    unlockISO: new Date(Number(unlockTs) * 1000).toISOString(),
    pkHash,
    digest,
    signatureSha256: createHash('sha256').update(sig).digest('hex'),
    sealTx: sealTx.hash,
    depositTx: depTx.hash,
    readBack: {
      lockedBalance: lockedBal.toString(),
      vaultTokenBalance: vaultBal.toString(),
      lockReleased: lock.released,
    },
    note: 'ML-DSA secret key/seed were in-memory only and zeroed; not recorded. Testnet demo with mock token.',
  };
  const outPath = `docs/evidence/seal-demo-chain${expectedChainId}-${evidence.date.slice(0, 10)}.json`;
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`\nEvidence written: ${outPath}`);
} finally {
  seed.fill(0);
  if (sk) sk.fill(0);
  if (sig) sig.fill(0);
}
