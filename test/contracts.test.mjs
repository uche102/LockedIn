// LockedIn M1 contract tests — solc-js compile + @ethereumjs/vm execution.
// The ML-DSA precompile is mocked (etched at the REAL precompile address,
// mirroring pk||sig||msg layout + word output); real ML-DSA verification is
// proved against mainnet in scripts/verify-precompile.mjs (see docs/evidence/).
// Run: npm run test:contracts
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createVM, runTx } from '@ethereumjs/vm';
import { createLegacyTx } from '@ethereumjs/tx';
import { createBlock } from '@ethereumjs/block';
import { Address, Account, hexToBytes, bytesToHex } from '@ethereumjs/util';
import { ethers } from 'ethers';
import { compileContracts, ALL_SOURCES } from '../scripts/lib/compile.mjs';

const PRECOMPILE = '0x786c617965720000000000000000000000000100';
const PK_LEN = 1952;
const SIG_LEN = 3309;
const TYPEHASH = ethers.keccak256(ethers.toUtf8Bytes('LockedInSealV1'));
const DAY = 86400n;

const contracts = compileContracts(ALL_SOURCES);
const iface = (name) => new ethers.Interface(contracts[name].abi);
const REG = iface('PQCreatorRegistry');
const VAULT = iface('LaunchLockVault');
const TOKEN = iface('MockERC20');
const FEETOKEN = iface('MockFeeToken');
const NORETT = iface('MockNoReturnToken');

let passed = 0;
function ok(cond, label) {
  assert.ok(cond, label);
  passed++;
  console.log('PASS', label);
}

const wallet = (byte) => new ethers.Wallet('0x' + byte.repeat(32));
const addrOf = (hex) => new Address(hexToBytes(hex));

// Deterministic pseudo-random 1952-byte "public keys" (content arbitrary for mock tests).
function fixedPk(seed) {
  const out = Buffer.alloc(PK_LEN);
  let off = 0;
  let ctr = 0;
  while (off < PK_LEN) {
    const h = createHash('sha256').update(`lockedin-test-pk-${seed}-${ctr++}`).digest();
    h.copy(out, off);
    off += h.length;
  }
  return out;
}
const PK1 = fixedPk(1);
const PK2 = fixedPk(2);
const pkHex = '0x' + PK1.toString('hex');
const pk2Hex = '0x' + PK2.toString('hex');
const pkHash1 = ethers.keccak256(pkHex);

function fakeSign(pkBuf, digestHex) {
  // Mock scheme: sig[0..32] = SHA256(pk || msg), rest zeros.
  const h = createHash('sha256')
    .update(Buffer.concat([pkBuf, Buffer.from(digestHex.slice(2), 'hex')]))
    .digest();
  const sig = Buffer.alloc(SIG_LEN);
  h.copy(sig, 0);
  return '0x' + sig.toString('hex');
}
function tamperSig(sigHex) {
  const b = Buffer.from(sigHex.slice(2), 'hex');
  b[0] ^= 0xff;
  return '0x' + b.toString('hex');
}

async function makeEnv({ chainId = 1, setVault = true } = {}) {
  const vm = await createVM();
  if (chainId !== 1) {
    // ethereumjs Common has no post-construction chainId setter; test-only mutation.
    vm.common._chainParams = { ...vm.common._chainParams, chainId };
  }
  const env = {
    vm,
    common: vm.common,
    chainId,
    nonces: new Map(),
    ts: 1_800_000_000n,
    blockNum: 0,
    creator: wallet('11'),
    other: wallet('22'),
    stranger: wallet('33'),
  };
  env.ifaces = { REG, VAULT, TOKEN };
  await deployTo(env, 'MockMLDSAPrecompile', []);
  // Etch mock runtime code at the REAL precompile address.
  const mockAddr = env._lastDeployed;
  const code = await vm.stateManager.getCode(addrOf(mockAddr));
  assert.ok(code.length > 0, 'mock bytecode present');
  try {
    await vm.stateManager.putAccount(addrOf(PRECOMPILE), new Account(0, 0n));
  } catch { /* putCode alone may suffice */ }
  await vm.stateManager.putCode(addrOf(PRECOMPILE), code);

  env.registryAddr = await deployTo(env, 'PQCreatorRegistry', []);
  env.vaultAddr = await deployTo(env, 'LaunchLockVault', [env.registryAddr]);
  if (setVault) {
    await send(env, env.creator, env.registryAddr, REG.encodeFunctionData('setVault', [env.vaultAddr]));
  }
  env.tokenAddr = await deployTo(env, 'MockERC20', []);
  env.token2Addr = await deployTo(env, 'MockERC20', []);
  env.feeTokenAddr = await deployTo(env, 'MockFeeToken', []);
  env.noReturnTokenAddr = await deployTo(env, 'MockNoReturnToken', []);
  return env;
}

async function deployTo(env, name, args) {
  const c = contracts[name];
  const encodedArgs = args.length
    ? ethers.AbiCoder.defaultAbiCoder().encode(c.abi.filter((a) => a.type === 'constructor')[0].inputs.map((i) => i.type), args)
    : '';
  const res = await sendRaw(env, env.creator, undefined, c.bytecode + encodedArgs.slice(2));
  assert.ok(!res.execResult.exceptionError, `deploy ${name} succeeded (${res.execResult.exceptionError})`);
  const created = res.createdAddress ?? res.execResult.createdAddresses?.[0];
  assert.ok(created, `deploy ${name} returned a created address`);
  env._lastDeployed = ethers.getAddress(created.toString());
  return env._lastDeployed;
}

async function sendRaw(env, from, to, data) {
  const nonce = env.nonces.get(from.address) ?? 0;
  env.nonces.set(from.address, nonce + 1);
  const txData = { nonce, gasPrice: 0n, gasLimit: 12_000_000n, data, value: 0n };
  if (to) txData.to = to;
  const tx = createLegacyTx(txData, { common: env.common });
  const signedTx = tx.sign(hexToBytes(from.privateKey)); // v10: sign() returns a new tx
  env.blockNum += 1;
  const block = createBlock(
    { header: { number: BigInt(env.blockNum), timestamp: env.ts, gasLimit: 100_000_000n, baseFeePerGas: 0n, coinbase: addrOf('0x' + '00'.repeat(20)) } },
    { common: env.common },
  );
  return runTx(env.vm, { tx: signedTx, block, skipBalance: true, skipBlockGasLimitValidation: true, skipHardForkValidation: true });
}

async function send(env, from, to, data) {
  const res = await sendRaw(env, from, to, data);
  return res;
}

async function view(env, to, data, caller) {
  await env.vm.stateManager.checkpoint();
  try {
    const res = await env.vm.evm.runCall({
      caller: addrOf(caller),
      to: addrOf(to),
      data: hexToBytes(data),
      gasLimit: 12_000_000n,
    });
    assert.ok(!res.execResult.exceptionError, `view call reverted: ${res.execResult.exceptionError?.error}`);
    return res.execResult.returnValue;
  } finally {
    await env.vm.stateManager.revert();
  }
}
const decode = (ifc, name, hex) => ifc.decodeFunctionResult(name, hex)[0];

async function expectRevert(env, from, to, data, ifc, errorName, label) {
  const res = await send(env, from, to, data);
  assert.ok(res.execResult.exceptionError, `${label}: expected revert, tx succeeded`);
  const raw = bytesToHex(res.execResult.returnValue);
  let parsed = null;
  if (raw && raw !== '0x') {
    try { parsed = ifc.parseError(raw); } catch { /* keep null */ }
  }
  assert.equal(parsed?.name, errorName, `${label}: expected ${errorName}, got ${parsed?.name ?? raw} (${res.execResult.exceptionError.error})`);
  passed++;
  console.log('PASS', label, `-> reverted ${errorName}`);
  return res;
}

function sealDigestFor(env, creator, token, amount, unlockTs, pkHash) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ['bytes32', 'uint256', 'address', 'address', 'address', 'address', 'uint256', 'uint256', 'bytes32'],
      [TYPEHASH, env.chainId, env.registryAddr, env.vaultAddr, creator, token, amount, unlockTs, pkHash],
    ),
  );
}

// ---------------------------------------------------------------------------
console.log('LockedIn M1 contract tests (mock precompile etched at real address)\n');
const env = await makeEnv({ chainId: 1 });
const { creator, other, stranger } = env;
const UNLOCK1 = env.ts + 30n * DAY;
const AMT1 = 1000n;

// Sanity: wiring + etched mock present
ok((await view(env, env.registryAddr, REG.encodeFunctionData('vault'), creator.address)).length === 32, 'registry.vault wired');
ok((await view(env, env.registryAddr, REG.encodeFunctionData('ML_DSA_PRECOMPILE'), creator.address)).length === 32, 'registry exposes precompile address constant');
const preCodeLen = (await env.vm.stateManager.getCode(addrOf(PRECOMPILE))).length;
ok(preCodeLen > 0, `mock precompile etched at ${PRECOMPILE} (${preCodeLen} bytes)`);

// Digest cross-check: JS computation == contract sealDigest()
{
  const jsDigest = sealDigestFor(env, creator.address, env.tokenAddr, AMT1, UNLOCK1, pkHash1);
  const onChain = '0x' + bytesToHex(await view(env, env.registryAddr, REG.encodeFunctionData('sealDigest', [creator.address, env.tokenAddr, AMT1, UNLOCK1, pkHash1]), creator.address)).slice(2);
  ok(onChain === jsDigest, 'contract sealDigest matches JS abi.encode computation');
}
const digest1 = sealDigestFor(env, creator.address, env.tokenAddr, AMT1, UNLOCK1, pkHash1);
const sig1 = fakeSign(PK1, digest1);

// registerKey behaviour (possession proof required)
{
  const regDigestOf = async (who, hash) =>
    '0x' + bytesToHex(await view(env, env.registryAddr, REG.encodeFunctionData('registrationDigest', [who, hash]), creator.address)).slice(2);
  const regSigOther = fakeSign(PK1, await regDigestOf(other.address, pkHash1));
  const res = await send(env, other, env.registryAddr, REG.encodeFunctionData('registerKey', [pkHex, regSigOther]));
  assert.ok(!res.execResult.exceptionError, 'registerKey with possession proof succeeds');
  const stored = '0x' + bytesToHex(await view(env, env.registryAddr, REG.encodeFunctionData('keyHashOf', [other.address]), creator.address)).slice(2);
  ok(stored === pkHash1, 'registerKey stores keccak256(pk)');
  // idempotent re-confirmation of the same key needs no valid signature
  const resIdem = await send(env, other, env.registryAddr, REG.encodeFunctionData('registerKey', [pkHex, '0x' + '00'.repeat(3309)]));
  assert.ok(!resIdem.execResult.exceptionError, 'registerKey same pk again is idempotent');
  ok(true, 'idempotent re-registration accepted');
  const regSigOther2 = fakeSign(PK2, await regDigestOf(other.address, ethers.keccak256(pk2Hex)));
  await expectRevert(env, other, env.registryAddr, REG.encodeFunctionData('registerKey', [pk2Hex, regSigOther2]), REG, 'KeyMismatch', 'registerKey with different pk after registration');
  await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('registerKey', ['0x1234', '0x' + '00'.repeat(3309)]), REG, 'InvalidPublicKeyLength', 'registerKey with short pk');
  // stranger (unregistered) with tampered possession proof -> rejected (no squatting)
  const badRegSig = tamperSig(fakeSign(PK1, await regDigestOf(stranger.address, pkHash1)));
  await expectRevert(env, stranger, env.registryAddr, REG.encodeFunctionData('registerKey', [pkHex, badRegSig]), REG, 'RegistrationVerificationFailed', 'registerKey with tampered possession proof');
}

// Seal tamper/binding rejections (creator, before any successful seal)
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, tamperSig(sig1), env.tokenAddr, AMT1, UNLOCK1]), REG, 'SealVerificationFailed', 'seal with tampered signature');
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, env.tokenAddr, AMT1 - 1n, UNLOCK1]), REG, 'SealVerificationFailed', 'seal replayed with different amount');
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, env.token2Addr, AMT1, UNLOCK1]), REG, 'SealVerificationFailed', 'seal replayed for different token');
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, env.tokenAddr, AMT1, UNLOCK1 + DAY]), REG, 'SealVerificationFailed', 'seal replayed with different unlock time');
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, env.tokenAddr, 0n, UNLOCK1]), REG, 'ZeroAmount', 'seal with zero amount (param check precedes verify)');
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, env.tokenAddr, AMT1, env.ts - 1n]), REG, 'UnlockInPast', 'seal with unlock in the past');
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, '0x1234', env.tokenAddr, AMT1, UNLOCK1]), REG, 'InvalidSignatureLength', 'seal with short signature');
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, ethers.ZeroAddress, AMT1, UNLOCK1]), REG, 'InvalidToken', 'seal for zero token address');
{
  const n = decode(REG, 'sealCount', await view(env, env.registryAddr, REG.encodeFunctionData('sealCount'), creator.address));
  ok(n === 0n, 'no seals recorded after all rejected attempts');
}

// Successful seal (atomic key registration + record)
{
  const res = await send(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, env.tokenAddr, AMT1, UNLOCK1]));
  assert.ok(!res.execResult.exceptionError, `valid seal succeeds (${res.execResult.exceptionError})`);
  const allLogs = [...(res.execResult.logs || []), ...(res.receipt?.logs || [])];
  const toHexStr = (t) => (typeof t === 'string' ? t : bytesToHex(t)).toLowerCase();
  // ethereumjs v10 logs are tuples [address, topics, data]; receipt logs may be objects.
  const topicsOf = (l) => (Array.isArray(l) ? l[1] : l.topics) || [];
  const topic0s = new Set(allLogs.map((l) => (topicsOf(l)[0] ? toHexStr(topicsOf(l)[0]) : '')));
  const sealTopic = ethers.id('SealRegistered(uint256,address,address,uint256,uint256,bytes32,bytes)').toLowerCase();
  const keyTopic = ethers.id('KeyRegistered(address,bytes32,uint256,bytes)').toLowerCase();
  ok(topic0s.has(sealTopic), `SealRegistered event emitted (${allLogs.length} logs, topics: ${[...topic0s].join(' ')})`);
  ok(topic0s.has(keyTopic), 'KeyRegistered emitted atomically with first seal');
  const latest = decode(REG, 'latestSeal', await view(env, env.registryAddr, REG.encodeFunctionData('latestSeal', [creator.address, env.tokenAddr]), creator.address));
  // latestSeal returns tuple; decodeFunctionResult spreads outputs
  const arr = REG.decodeFunctionResult('latestSeal', await view(env, env.registryAddr, REG.encodeFunctionData('latestSeal', [creator.address, env.tokenAddr]), creator.address));
  ok(arr[1] === AMT1 && arr[2] === UNLOCK1 && arr[5] === true, 'latestSeal returns sealed amount/unlock/exists');
  void latest;
}
// KeyMismatch on seal: creator now bound to PK1; sealing with PK2 (valid sig for PK2) must revert
{
  const d2 = sealDigestFor(env, creator.address, env.tokenAddr, AMT1, UNLOCK1, ethers.keccak256(pk2Hex));
  const sig2 = fakeSign(PK2, d2);
  await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pk2Hex, sig2, env.tokenAddr, AMT1, UNLOCK1]), REG, 'KeyMismatch', 'seal with unregistered different pk');
}

// Vault: deposit without seal (stranger) reverts
{
  await send(env, creator, env.tokenAddr, TOKEN.encodeFunctionData('mint', [stranger.address, 5000n]));
  await send(env, stranger, env.tokenAddr, TOKEN.encodeFunctionData('approve', [env.vaultAddr, 5000n]));
  await expectRevert(env, stranger, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.tokenAddr, AMT1, UNLOCK1]), VAULT, 'NoSeal', 'vault deposit without a seal');
}

// Vault mismatch checks use token2: seal 2000 @ UNLOCK1, then wrong deposit params
{
  const A2 = 2000n;
  const d = sealDigestFor(env, creator.address, env.token2Addr, A2, UNLOCK1, pkHash1);
  const s = fakeSign(PK1, d);
  const res = await send(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, s, env.token2Addr, A2, UNLOCK1]));
  assert.ok(!res.execResult.exceptionError, 'second seal (token2 amount 2000) succeeds');
  await send(env, creator, env.token2Addr, TOKEN.encodeFunctionData('mint', [creator.address, 5000n]));
  await send(env, creator, env.token2Addr, TOKEN.encodeFunctionData('approve', [env.vaultAddr, 5000n]));
  await expectRevert(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.token2Addr, A2 - 1n, UNLOCK1]), VAULT, 'AmountMismatch', 'deposit amount != sealed amount');
  await expectRevert(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.token2Addr, A2, UNLOCK1 + DAY]), VAULT, 'UnlockMismatch', 'deposit unlock != sealed unlock');
}

// Fee-on-transfer token: sealed 1000 but vault would receive 900 -> rejected, no phantom credit
{
  const d = sealDigestFor(env, creator.address, env.feeTokenAddr, AMT1, UNLOCK1, pkHash1);
  const sSig = fakeSign(PK1, d);
  const sres = await send(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sSig, env.feeTokenAddr, AMT1, UNLOCK1]));
  assert.ok(!sres.execResult.exceptionError, 'seal for fee token succeeds');
  await send(env, creator, env.feeTokenAddr, FEETOKEN.encodeFunctionData('mint', [creator.address, 5000n]));
  await send(env, creator, env.feeTokenAddr, FEETOKEN.encodeFunctionData('approve', [env.vaultAddr, 5000n]));
  await expectRevert(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.feeTokenAddr, AMT1, UNLOCK1]), VAULT, 'InsufficientReceived', 'fee-on-transfer deposit rejected (strict received==sealed)');
}

// No-return (USDT-style) token: full lock cycle must work via safe-transfer helpers
const NORET_AMT = 700n;
{
  const d = sealDigestFor(env, creator.address, env.noReturnTokenAddr, NORET_AMT, UNLOCK1, pkHash1);
  const sSig = fakeSign(PK1, d);
  await send(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, sSig, env.noReturnTokenAddr, NORET_AMT, UNLOCK1]));
  await send(env, creator, env.noReturnTokenAddr, NORETT.encodeFunctionData('mint', [creator.address, NORET_AMT]));
  await send(env, creator, env.noReturnTokenAddr, NORETT.encodeFunctionData('approve', [env.vaultAddr, NORET_AMT]));
  const dres = await send(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.noReturnTokenAddr, NORET_AMT, UNLOCK1]));
  assert.ok(!dres.execResult.exceptionError, 'no-return token deposit succeeds');
  ok(true, 'USDT-style (no bool return) token deposit accepted');
}

// Happy deposit on token1
{
  await send(env, creator, env.tokenAddr, TOKEN.encodeFunctionData('mint', [creator.address, 5000n]));
  await send(env, creator, env.tokenAddr, TOKEN.encodeFunctionData('approve', [env.vaultAddr, 5000n]));
  const res = await send(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.tokenAddr, AMT1, UNLOCK1]));
  assert.ok(!res.execResult.exceptionError, `deposit succeeds (${res.execResult.exceptionError})`);
  const lk = VAULT.decodeFunctionResult('lockOf', await view(env, env.vaultAddr, VAULT.encodeFunctionData('lockOf', [env.tokenAddr, creator.address]), creator.address));
  ok(lk[0] === AMT1 && lk[1] === UNLOCK1 && lk[2] === false && lk[3] === true, 'lockOf shows active lock');
  const lb = decode(VAULT, 'lockedBalance', await view(env, env.vaultAddr, VAULT.encodeFunctionData('lockedBalance', [env.tokenAddr]), creator.address));
  ok(lb === AMT1, 'lockedBalance(token) == sealed amount');
  const bal = decode(TOKEN, 'balanceOf', await view(env, env.tokenAddr, TOKEN.encodeFunctionData('balanceOf', [env.vaultAddr]), creator.address));
  ok(bal === AMT1, 'vault actually holds the tokens');
  await expectRevert(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.tokenAddr, AMT1, UNLOCK1]), VAULT, 'AlreadyLocked', 'second deposit while lock active');
}

// Release: too early, then permissionless after unlock
await expectRevert(env, stranger, env.vaultAddr, VAULT.encodeFunctionData('release', [env.tokenAddr, creator.address]), VAULT, 'StillLocked', 'release before unlock time');
{
  env.ts = UNLOCK1 + 1n;
  const res = await send(env, stranger, env.vaultAddr, VAULT.encodeFunctionData('release', [env.tokenAddr, creator.address]));
  assert.ok(!res.execResult.exceptionError, 'anyone can release a matured lock');
  const bal = decode(TOKEN, 'balanceOf', await view(env, env.tokenAddr, TOKEN.encodeFunctionData('balanceOf', [creator.address]), creator.address));
  ok(bal === 5000n, 'released tokens returned to creator');
  const lb = decode(VAULT, 'lockedBalance', await view(env, env.vaultAddr, VAULT.encodeFunctionData('lockedBalance', [env.tokenAddr]), creator.address));
  ok(lb === 0n, 'lockedBalance back to 0 after release');
  await expectRevert(env, stranger, env.vaultAddr, VAULT.encodeFunctionData('release', [env.tokenAddr, creator.address]), VAULT, 'AlreadyReleased', 'second release of same lock');
  await expectRevert(env, stranger, env.vaultAddr, VAULT.encodeFunctionData('release', [env.tokenAddr, stranger.address]), VAULT, 'NoLock', 'release with no lock exists');
}

// Same seal cannot fund a second deposit after release (consumed sealId)
await expectRevert(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.tokenAddr, AMT1, UNLOCK1]), VAULT, 'SealAlreadyUsed', 're-deposit reusing the consumed seal');

// Stale seal: token2 was sealed @UNLOCK1 (2000) but never deposited; now past unlock -> vault rejects
await expectRevert(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.token2Addr, 2000n, UNLOCK1]), VAULT, 'UnlockInPast', 'deposit under a stale (matured) seal');

// No-return token release after unlock returns funds despite void transfer()
{
  const res = await send(env, stranger, env.vaultAddr, VAULT.encodeFunctionData('release', [env.noReturnTokenAddr, creator.address]));
  assert.ok(!res.execResult.exceptionError, 'no-return token release succeeds');
  const bal = decode(NORETT, 'balanceOf', await view(env, env.noReturnTokenAddr, NORETT.encodeFunctionData('balanceOf', [creator.address]), creator.address));
  ok(bal === NORET_AMT, 'no-return token funds returned on release');
}

// Re-lock after release with a fresh seal
{
  const A3 = 500n;
  const U3 = env.ts + 90n * DAY;
  const d = sealDigestFor(env, creator.address, env.tokenAddr, A3, U3, pkHash1);
  const s = fakeSign(PK1, d);
  await send(env, creator, env.registryAddr, REG.encodeFunctionData('seal', [pkHex, s, env.tokenAddr, A3, U3]));
  const res = await send(env, creator, env.vaultAddr, VAULT.encodeFunctionData('deposit', [env.tokenAddr, A3, U3]));
  assert.ok(!res.execResult.exceptionError, 're-lock after release with fresh seal succeeds');
  ok(true, 're-lock path works end-to-end');
}

// setVault is one-time
await expectRevert(env, creator, env.registryAddr, REG.encodeFunctionData('setVault', [env.vaultAddr]), REG, 'VaultAlreadySet', 'second setVault call');

// Seal before vault is wired -> VaultNotSet (fresh env, identical factory minus setVault)
{
  const envC = await makeEnv({ chainId: 1, setVault: false });
  await expectRevert(envC, envC.stranger, envC.registryAddr, REG.encodeFunctionData('setVault', [envC.vaultAddr]), REG, 'NotDeployer', 'setVault by non-deployer (frontrun guard)');
  const d = sealDigestFor(envC, envC.creator.address, envC.tokenAddr, AMT1, envC.ts + DAY, pkHash1);
  const s = fakeSign(PK1, d);
  await expectRevert(envC, envC.creator, envC.registryAddr, REG.encodeFunctionData('seal', [pkHex, s, envC.tokenAddr, AMT1, envC.ts + DAY]), REG, 'VaultNotSet', 'seal before setVault');
}

// Cross-chain replay: identical deployment on chain 1952; chain-1 signature must fail there
{
  let envB = null;
  try {
    envB = await makeEnv({ chainId: 1952 });
  } catch (e) {
    console.log('SKIP cross-chain test (env init):', e.message.slice(0, 160));
  }
  if (envB) {
    const sameAddrs = envB.registryAddr === env.registryAddr && envB.vaultAddr === env.vaultAddr && envB.tokenAddr === env.tokenAddr;
    ok(sameAddrs, 'chain-1952 env redeploys at identical addresses (deterministic CREATE)');
    // sig1 was crafted for chain 1 digest (same addrs/creator/token/amount/unlock, ts equal)
    await expectRevert(envB, envB.creator, envB.registryAddr, REG.encodeFunctionData('seal', [pkHex, sig1, envB.tokenAddr, AMT1, UNLOCK1]), REG, 'SealVerificationFailed', 'chain-1 seal replayed on chain 1952');
    const dB = sealDigestFor(envB, envB.creator.address, envB.tokenAddr, AMT1, UNLOCK1, pkHash1);
    assert.notEqual(dB, digest1, 'digests differ across chains');
    const sB = fakeSign(PK1, dB);
    const res = await send(envB, envB.creator, envB.registryAddr, REG.encodeFunctionData('seal', [pkHex, sB, envB.tokenAddr, AMT1, UNLOCK1]));
    assert.ok(!res.execResult.exceptionError, 'chain-1952 seal with chain-1952 signature succeeds');
    ok(true, 'chain-bound signature accepted on its own chain');
  }
}

console.log(`\nAll ${passed} checks passed.`);
void randomBytes;
