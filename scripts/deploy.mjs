#!/usr/bin/env node
// LockedIn — deploy PQCreatorRegistry + LaunchLockVault (owner-run).
//
// Default target: X Layer TESTNET (chain 1952). Mainnet (196) requires
// ALLOW_MAINNET=1 explicitly — deploy testnet first, always.
//
// Usage:
//   node scripts/deploy.mjs --dry-run                      # compile + plan, no network, no key
//   PRIVATE_KEY=0x... RPC_URL=https://testrpc.xlayer.tech/terigon node scripts/deploy.mjs
//   PRIVATE_KEY=0x... RPC_URL=https://rpc.xlayer.tech EXPECTED_CHAIN_ID=196 ALLOW_MAINNET=1 node scripts/deploy.mjs
//
// The deployer needs a little OKB on the target network. NEVER commit the
// private key; it is read from the environment only. Contracts are unaudited
// hackathon code — testnet first, tiny amounts first.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ethers } from 'ethers';
import { compileContracts } from './lib/compile.mjs';

const PRECOMPILE = '0x786c617965720000000000000000000000000100';
const contracts = compileContracts(['contracts/PQCreatorRegistry.sol', 'contracts/LaunchLockVault.sol']);
const reg = contracts.PQCreatorRegistry;
const vault = contracts.LaunchLockVault;

const dryRun = process.argv.includes('--dry-run');
const rpcUrl = process.env.RPC_URL || 'https://testrpc.xlayer.tech/terigon';
const expectedChainId = Number(process.env.EXPECTED_CHAIN_ID || 1952);

console.log('LockedIn deploy plan');
console.log(`  PQCreatorRegistry bytecode: ${(reg.bytecode.length - 2) / 2} bytes`);
console.log(`  LaunchLockVault  bytecode: ${(vault.bytecode.length - 2) / 2} bytes`);
console.log('  sequence: deploy registry -> deploy vault(registry) -> registry.setVault(vault)');
console.log(`  target: ${rpcUrl} (expected chain ${expectedChainId})`);

if (dryRun) {
  console.log('DRY RUN ok — no network calls, no key needed. Re-run without --dry-run (with PRIVATE_KEY) to broadcast.');
  process.exit(0);
}

const privateKey = process.env.PRIVATE_KEY;
if (!privateKey) {
  console.error('ERROR: PRIVATE_KEY env var required (or use --dry-run). Never commit this key.');
  process.exit(1);
}
if (expectedChainId === 196 && process.env.ALLOW_MAINNET !== '1') {
  console.error('ERROR: mainnet (196) requires ALLOW_MAINNET=1. Deploy testnet (1952) first.');
  process.exit(1);
}

const provider = new ethers.JsonRpcProvider(rpcUrl);
const network = await provider.getNetwork();
if (Number(network.chainId) !== expectedChainId) {
  console.error(`ERROR: RPC chainId ${network.chainId} != expected ${expectedChainId}. Aborting.`);
  process.exit(1);
}
const wallet = new ethers.Wallet(privateKey, provider);
console.log(`  deployer: ${wallet.address} (balance ${ethers.formatEther(await provider.getBalance(wallet.address))} OKB)`);

// Sanity: precompile answers (empty input -> 0x..00 word, not empty 0x)
try {
  const out = await provider.call({ to: PRECOMPILE, data: '0x' });
  console.log(`  precompile sanity eth_call(empty) -> ${out} (${out === '0x' ? 'EMPTY - precompile may be inactive on this network!' : 'word returned, precompile active'})`);
} catch (e) {
  console.log(`  precompile sanity check failed: ${e.message} (continuing — seal would fail on-chain if inactive)`);
}

const regFactory = new ethers.ContractFactory(reg.abi, reg.bytecode, wallet);
const registry = await regFactory.deploy();
await registry.waitForDeployment();
const registryAddr = await registry.getAddress();
console.log(`  PQCreatorRegistry: ${registryAddr} tx=${registry.deploymentTransaction().hash}`);

const vaultFactory = new ethers.ContractFactory(vault.abi, vault.bytecode, wallet);
const vaultContract = await vaultFactory.deploy(registryAddr);
await vaultContract.waitForDeployment();
const vaultAddr = await vaultContract.getAddress();
console.log(`  LaunchLockVault:   ${vaultAddr} tx=${vaultContract.deploymentTransaction().hash}`);

const setTx = await registry.setVault(vaultAddr);
await setTx.wait();
console.log(`  setVault(${vaultAddr}) confirmed tx=${setTx.hash}`);

const evidence = {
  tool: 'LockedIn deploy',
  date: new Date().toISOString(),
  chainId: expectedChainId,
  rpc: rpcUrl,
  deployer: wallet.address,
  contracts: {
    PQCreatorRegistry: { address: registryAddr, deployTx: registry.deploymentTransaction().hash },
    LaunchLockVault: { address: vaultAddr, deployTx: vaultContract.deploymentTransaction().hash },
    setVaultTx: setTx.hash,
  },
  precompile: PRECOMPILE,
  bytecodeBytes: { registry: (reg.bytecode.length - 2) / 2, vault: (vault.bytecode.length - 2) / 2 },
  note: 'Unaudited hackathon code. Verify addresses on the explorer before sending funds.',
};
const outPath = `docs/evidence/deploy-chain${expectedChainId}-${evidence.date.slice(0, 10)}.json`;
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(evidence, null, 2) + '\n');
console.log(`\nDeployed. Evidence written: ${outPath}`);
console.log('Next: verify sources on the explorer, then Seal & Lock a TEST token (small amount).');
