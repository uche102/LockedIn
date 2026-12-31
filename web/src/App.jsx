import { useMemo, useRef, useState } from 'react';
import { ethers } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { NETWORKS, REGISTRY_ABI, VAULT_ABI, ERC20_ABI } from './config.js';

const DAY = 86400;
const DURATIONS = [30, 90, 180];
const PERCENTS = [25, 50, 100];

function fmtDate(unixSeconds) {
  if (!unixSeconds) return '—';
  return new Date(Number(unixSeconds) * 1000).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}
function shortAddr(a) {
  return a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—';
}
function errText(e) {
  return (e?.shortMessage || e?.reason || e?.message || 'Something went wrong').toString().slice(0, 300);
}

export default function App() {
  const [tab, setTab] = useState('check');
  const [netId, setNetId] = useState('testnet');
  const net = NETWORKS[netId];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden="true">🔒</div>
          <div>
            <div className="brand-name">LockedIn</div>
            <div className="brand-sub">Did the creator really lock their tokens?</div>
          </div>
        </div>
        <div className="net-toggle" role="tablist" aria-label="Network">
          {Object.values(NETWORKS).map((n) => (
            <button
              key={n.id}
              className={`net-btn ${n.id === netId ? 'active' : ''}`}
              onClick={() => setNetId(n.id)}
              title={n.live ? n.label : `${n.label} — contracts not deployed yet`}
            >
              {n.short}{n.live ? '' : ' · soon'}
            </button>
          ))}
        </div>
      </header>

      <main className="main">
        <section className="hero">
          <h1>Check in 5 seconds<br />if a creator <span className="accent">really locked</span> their tokens.</h1>
          <p className="hero-sub">
            Tap a token. Get one factual answer straight from the chain — what was sealed,
            what is locked, and until when. No wallet needed to check.
          </p>
        </section>

        <nav className="tabs">
          <button className={`tab ${tab === 'check' ? 'active' : ''}`} onClick={() => setTab('check')}>
            🔎 Check a token
          </button>
          <button className={`tab ${tab === 'create' ? 'active' : ''}`} onClick={() => setTab('create')}>
            🔒 Seal &amp; Lock <span className="tab-tag">creators</span>
          </button>
        </nav>

        {!net.live ? (
          <div className="card notice">
            <h2>Mainnet contracts are not deployed yet</h2>
            <p>
              LockedIn is live right now on <strong>X Layer Testnet</strong>. Mainnet deployment
              is the next milestone — until then, checks use testnet records only. Nothing here
              is simulated: every verdict is read from chain state.
            </p>
            <button className="btn primary" onClick={() => setNetId('testnet')}>Switch to Testnet</button>
          </div>
        ) : tab === 'check' ? (
          <CheckTab net={net} />
        ) : (
          <CreatorTab net={net} goCheck={() => setTab('check')} />
        )}
      </main>

      <footer className="footer">
        <p>
          LockedIn reports facts recorded on-chain. It never scores tokens and never calls a token
          “safe”. A lock covers only the tokens actually placed in the vault.
          X Layer account transactions are still ECDSA-signed today; the creator seal adds a
          quantum-resistant signature verified by X Layer itself. Unaudited hackathon code —
          contracts and explorer links are on each result.
        </p>
        <p className="footer-links">
          <a href={net.explorer} target="_blank" rel="noreferrer">X Layer explorer</a>
          {net.live && (
            <>
              {' · '}<a href={`${net.explorer}/address/${net.registry}`} target="_blank" rel="noreferrer">Registry contract</a>
              {' · '}<a href={`${net.explorer}/address/${net.vault}`} target="_blank" rel="noreferrer">Vault contract</a>
            </>
          )}
        </p>
      </footer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Trader: 5-second check                                              */
/* ------------------------------------------------------------------ */
function CheckTab({ net }) {
  const [token, setToken] = useState('');
  const [creator, setCreator] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function runCheck() {
    setError(''); setResult(null);
    const tokenAddr = token.trim();
    const creatorAddr = creator.trim();
    if (!ethers.isAddress(tokenAddr)) { setError('Paste a valid token contract address (starts with 0x).'); return; }
    if (creatorAddr && !ethers.isAddress(creatorAddr)) { setError('Creator address doesn’t look valid — or leave it blank and we’ll look it up.'); return; }
    setBusy(true);
    try {
      const provider = new ethers.JsonRpcProvider(net.rpc);
      const registry = new ethers.Contract(net.registry, REGISTRY_ABI, provider);
      const vaultC = new ethers.Contract(net.vault, VAULT_ABI, provider);
      const tokenC = new ethers.Contract(tokenAddr, ERC20_ABI, provider);

      let creatorFound = creatorAddr || null;
      let sealTxHint = null;
      if (!creatorFound) {
        // Find the most recent creator who sealed this token (best effort scan).
        try {
          const latestBlock = await provider.getBlockNumber();
          const fromBlock = Math.max(0, latestBlock - 2_000_000);
          const filter = registry.filters.SealRegistered(null, null, tokenAddr);
          const logs = await registry.queryFilter(filter, fromBlock, latestBlock);
          if (logs.length) {
            const last = logs[logs.length - 1];
            creatorFound = last.args.creator;
            sealTxHint = last.transactionHash;
          }
        } catch {
          // Scan may be unavailable — fall through to the no-seal verdict with a hint.
        }
      }
      if (!creatorFound) {
        setResult({ kind: 'none', tokenAddr, note: 'No creator seal was found for this token.' });
        return;
      }
      const [latest, lock, lockedBal] = await Promise.all([
        registry.latestSeal(creatorFound, tokenAddr),
        vaultC.lockOf(tokenAddr, creatorFound),
        vaultC.lockedBalance(tokenAddr),
      ]);
      if (!latest.exists) {
        setResult({ kind: 'none', tokenAddr, creatorFound, note: 'No seal was found for this token and creator pair.' });
        return;
      }
      let decimals = 18; let symbol = '';
      try { decimals = Number(await tokenC.decimals()); } catch { /* keep defaults */ }
      try { symbol = await tokenC.symbol(); } catch { /* keep blank */ }

      const now = Math.floor(Date.now() / 1000);
      const isLocked = lock.exists && !lock.released && lock.amount > 0n && lock.unlockTs > now;
      if (isLocked) {
        setResult({
          kind: 'locked', tokenAddr, creatorFound, sealTxHint,
          amount: ethers.formatUnits(lock.amount, decimals), symbol,
          unlockTs: lock.unlockTs, lockedBal: ethers.formatUnits(lockedBal, decimals),
        });
      } else {
        setResult({
          kind: 'sealed', tokenAddr, creatorFound, sealTxHint,
          sealedAmount: ethers.formatUnits(latest.amount, decimals), symbol,
          lastUnlockTs: Number(lock.unlockTs) || Number(latest.unlockTs),
          wasReleased: lock.exists && lock.released,
        });
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <label className="field-label" htmlFor="check-token">Token contract address</label>
      <input id="check-token" className="input" placeholder="0x…" value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} />
      <label className="field-label" htmlFor="check-creator">Creator address <span className="optional">(optional — we’ll look it up if blank)</span></label>
      <input id="check-creator" className="input" placeholder="0x… (optional)" value={creator} onChange={(e) => setCreator(e.target.value)} spellCheck={false} />
      {net.demoToken && (
        <button
          className="link-btn demo-chip"
          onClick={() => { setToken(net.demoToken); setCreator(net.demoCreator); setError(''); }}
        >
          ▸ Try it: fill in the live testnet demo token
        </button>
      )}
      <button className="btn primary big" onClick={runCheck} disabled={busy}>
        {busy ? 'Checking the chain…' : 'Check this token'}
      </button>
      {error && <div className="alert error">{error}</div>}
      {result && <Verdict result={result} net={net} />}
      <p className="fineprint">
        Reading from {net.label} ({net.rpc.replace('https://', '')}). Verdicts only describe on-chain
        records — they are not advice and not a judgement about a token.
      </p>
    </section>
  );
}

function Verdict({ result, net }) {
  if (result.kind === 'locked') {
    return (
      <div className="verdict locked">
        <div className="verdict-badge">🔒 Sealed + locked</div>
        <p className="verdict-main">
          The creator sealed their intent and <strong>{result.amount} {result.symbol}</strong> are locked in the vault.
        </p>
        <dl className="facts">
          <div><dt>Unlocks</dt><dd>{fmtDate(result.unlockTs)}</dd></div>
          <div><dt>Creator</dt><dd><a href={`${net.explorer}/address/${result.creatorFound}`} target="_blank" rel="noreferrer">{shortAddr(result.creatorFound)}</a></dd></div>
          <div><dt>Token</dt><dd><a href={`${net.explorer}/address/${result.tokenAddr}`} target="_blank" rel="noreferrer">{shortAddr(result.tokenAddr)}</a></dd></div>
        </dl>
        {result.sealTxHint && <a className="ext-link" href={`${net.explorer}/tx/${result.sealTxHint}`} target="_blank" rel="noreferrer">View the seal transaction ↗</a>}
      </div>
    );
  }
  if (result.kind === 'sealed') {
    return (
      <div className="verdict sealed">
        <div className="verdict-badge">✒️ Sealed only</div>
        <p className="verdict-main">
          This creator made a quantum-resistant seal for <strong>{result.sealedAmount} {result.symbol}</strong>,
          but <strong>no tokens are locked in the vault right now</strong>.
        </p>
        <dl className="facts">
          <div><dt>Creator</dt><dd><a href={`${net.explorer}/address/${result.creatorFound}`} target="_blank" rel="noreferrer">{shortAddr(result.creatorFound)}</a></dd></div>
          <div><dt>Token</dt><dd><a href={`${net.explorer}/address/${result.tokenAddr}`} target="_blank" rel="noreferrer">{shortAddr(result.tokenAddr)}</a></dd></div>
          {result.lastUnlockTs > 0 && <div><dt>{result.wasReleased ? 'Lock ended' : 'Sealed unlock'}</dt><dd>{fmtDate(result.lastUnlockTs)}</dd></div>}
        </dl>
        {result.sealTxHint && <a className="ext-link" href={`${net.explorer}/tx/${result.sealTxHint}`} target="_blank" rel="noreferrer">View the seal transaction ↗</a>}
      </div>
    );
  }
  return (
    <div className="verdict none">
      <div className="verdict-badge">○ No seal found</div>
      <p className="verdict-main">No seal found for this token. LockedIn has no record of this creator locking tokens for it.</p>
      <dl className="facts">
        <div><dt>Token</dt><dd><a href={`${net.explorer}/address/${result.tokenAddr}`} target="_blank" rel="noreferrer">{shortAddr(result.tokenAddr)}</a></dd></div>
        {result.creatorFound && <div><dt>Creator checked</dt><dd>{shortAddr(result.creatorFound)}</dd></div>}
      </dl>
      <p className="fineprint">{result.note} That is all LockedIn can state — absence of a seal says nothing on its own about a token.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Creator: 3-tap Seal & Lock wizard                                   */
/* ------------------------------------------------------------------ */
function CreatorTab({ net, goCheck }) {
  const [account, setAccount] = useState('');
  const [tokenAddr, setTokenAddr] = useState('');
  const [tokenInfo, setTokenInfo] = useState(null); // {balance, decimals, symbol}
  const [days, setDays] = useState(30);
  const [pct, setPct] = useState(100);
  const [seedHex, setSeedHex] = useState('');
  const [busyStep, setBusyStep] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const keyRef = useRef(null); // {sk, pk} in-memory only

  const amount = useMemo(() => {
    if (!tokenInfo) return 0n;
    return pct === 100 ? tokenInfo.balance : (tokenInfo.balance * BigInt(pct)) / 100n;
  }, [tokenInfo, pct]);

  async function connect() {
    setError('');
    if (!window.ethereum) { setError('No wallet found in this browser. Install OKX Wallet (or another injected wallet), then tap Connect again.'); return; }
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      const accounts = await provider.send('eth_requestAccounts', []);
      const signer = await provider.getSigner();
      const netInfo = await provider.getNetwork();
      if (Number(netInfo.chainId) !== net.chainId) {
        try {
          await provider.send('wallet_switchEthereumChain', [{ chainId: net.chainIdHex }]);
        } catch (e) {
          if (e?.code === 4902) {
            await provider.send('wallet_addEthereumChain', [{
              chainId: net.chainIdHex,
              chainName: net.label,
              nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
              rpcUrls: [net.rpc],
              blockExplorerUrls: [net.explorer],
            }]);
          } else throw e;
        }
      }
      setAccount(signer.address || accounts[0]);
    } catch (e) {
      setError(errText(e));
    }
  }

  async function loadToken() {
    setError('');
    const t = tokenAddr.trim();
    if (!ethers.isAddress(t)) { setError('Paste a valid token contract address first.'); return; }
    if (!account) { setError('Connect your wallet first.'); return; }
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      const c = new ethers.Contract(t, ERC20_ABI, provider);
      const [balance, decimals, symbol] = await Promise.all([
        c.balanceOf(account),
        c.decimals().catch(() => 18),
        c.symbol().catch(() => ''),
      ]);
      setTokenInfo({ balance, decimals: Number(decimals), symbol });
      setDone(null);
    } catch (e) {
      setError(`Couldn’t read that token: ${errText(e)}`);
    }
  }

  function getKeypair() {
    if (keyRef.current) return keyRef.current;
    let seed;
    const cleaned = seedHex.trim().replace(/^0x/, '');
    if (cleaned) {
      if (!/^[0-9a-fA-F]{64}$/.test(cleaned)) throw new Error('Seed must be exactly 32 bytes (64 hex characters).');
      seed = ethers.getBytes('0x' + cleaned);
    } else {
      seed = crypto.getRandomValues(new Uint8Array(32));
    }
    const kp = ml_dsa65.keygen(seed);
    seed.fill(0);
    keyRef.current = { sk: kp.secretKey, pk: kp.publicKey };
    return keyRef.current;
  }

  async function sealAndLock() {
    setError(''); setDone(null);
    if (!account || !tokenInfo) { setError('Connect your wallet and load your token first.'); return; }
    if (amount <= 0n) { setError('Your balance is too small for this preset — pick a different amount or token.'); return; }
    const t = tokenAddr.trim();
    const unlockTs = BigInt(Math.floor(Date.now() / 1000) + days * DAY);
    let provider;
    try {
      provider = new ethers.BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();
      const registry = new ethers.Contract(net.registry, REGISTRY_ABI, signer);
      const vaultC = new ethers.Contract(net.vault, VAULT_ABI, signer);
      const tokenC = new ethers.Contract(t, ERC20_ABI, signer);

      setBusyStep('Preparing token approval…');
      const allowance = await tokenC.allowance(account, net.vault);
      if (allowance < amount) {
        const tx = await tokenC.approve(net.vault, amount);
        await tx.wait();
      }

      setBusyStep('Signing your seal in this browser… (quantum-resistant, key never leaves the page)');
      const { sk, pk } = getKeypair();
      const pkHex = ethers.hexlify(pk);
      const pkHash = ethers.keccak256(pkHex);
      const digest = await registry.sealDigest(account, t, amount, unlockTs, pkHash);
      const msg = ethers.getBytes(digest);
      const rnd = crypto.getRandomValues(new Uint8Array(32));
      let sig;
      try {
        sig = ml_dsa65.sign(msg, sk, { context: new Uint8Array(0), extraEntropy: rnd });
      } finally {
        rnd.fill(0);
      }
      if (!ml_dsa65.verify(sig, msg, pk, { context: new Uint8Array(0) })) {
        throw new Error('Signature check failed in your browser — nothing was sent. Please retry.');
      }
      const sigHex = ethers.hexlify(sig);
      sig.fill(0);

      setBusyStep('Recording your seal on-chain…');
      const sealTx = await registry.seal(pkHex, sigHex, t, amount, unlockTs);
      await sealTx.wait();

      setBusyStep('Locking your tokens in the vault…');
      const depTx = await vaultC.deposit(t, amount, unlockTs);
      await depTx.wait();

      setDone({
        token: t, amount: ethers.formatUnits(amount, tokenInfo.decimals), symbol: tokenInfo.symbol,
        unlockTs, sealTx: sealTx.hash, depTx: depTx.hash,
      });
    } catch (e) {
      const msg = errText(e);
      setError(
        msg.includes('KeyMismatch')
          ? 'This wallet already sealed with a different signing key. Paste the seed you used before (advanced field below) so the same key is reused.'
          : msg,
      );
    } finally {
      setBusyStep('');
    }
  }

  return (
    <section className="card">
      {!account ? (
        <>
          <h2>Connect to seal &amp; lock</h2>
          <p className="card-sub">Creators connect a wallet on {net.label}. Checking a token never needs a wallet.</p>
          <button className="btn primary big" onClick={connect}>Connect wallet</button>
        </>
      ) : (
        <>
          <div className="connected">Connected: <strong>{shortAddr(account)}</strong> on {net.short}</div>

          <label className="field-label" htmlFor="creator-token">1 · Your token contract</label>
          <div className="row">
            <input id="creator-token" className="input grow" placeholder="0x… (your token)" value={tokenAddr} onChange={(e) => { setTokenAddr(e.target.value); setTokenInfo(null); }} spellCheck={false} />
            <button className="btn" onClick={loadToken}>Load</button>
          </div>
          {tokenInfo && (
            <p className="token-info">
              {tokenInfo.symbol || 'Token'} balance in this wallet: <strong>{ethers.formatUnits(tokenInfo.balance, tokenInfo.decimals)}</strong>
            </p>
          )}

          <label className="field-label">2 · Lock for how long?</label>
          <div className="pills">
            {DURATIONS.map((d) => (
              <button key={d} className={`pill ${days === d ? 'active' : ''}`} onClick={() => setDays(d)}>{d} days</button>
            ))}
          </div>

          <label className="field-label">3 · How much of your balance?</label>
          <div className="pills">
            {PERCENTS.map((p) => (
              <button key={p} className={`pill ${pct === p ? 'active' : ''}`} onClick={() => setPct(p)}>{p}%</button>
            ))}
          </div>
          {tokenInfo && (
            <p className="token-info">
              You’ll lock <strong>{ethers.formatUnits(amount, tokenInfo.decimals)} {tokenInfo.symbol}</strong> until <strong>{fmtDate(Math.floor(Date.now() / 1000) + days * DAY)}</strong>.
            </p>
          )}

          <details className="advanced">
            <summary>Advanced: reuse a previous signing key</summary>
            <p className="fineprint">
              If this wallet already sealed once, the same signing key must be used again. Paste its
              32-byte seed hex here to reuse it. The seed is a secret — only paste it on a device you
              trust. Leave blank to generate a fresh key for this browser session.
            </p>
            <input className="input" placeholder="32-byte seed hex (0x…)" value={seedHex} onChange={(e) => { setSeedHex(e.target.value); keyRef.current = null; }} spellCheck={false} autoComplete="off" />
          </details>

          <button className="btn primary big" onClick={sealAndLock} disabled={!!busyStep || !tokenInfo}>
            {busyStep || 'Seal & Lock'}
          </button>
          <p className="fineprint">
            Your wallet will ask you to approve the token, then to record the seal and the lock —
            three confirmations, no key or hash typing. Signing happens in this page; LockedIn never
            receives your signing key. Keep this tab open after sealing: keys from this session are
            not backed up by LockedIn yet.
          </p>
        </>
      )}
      {error && <div className="alert error">{error}</div>}
      {done && (
        <div className="verdict locked">
          <div className="verdict-badge">🔒 Sealed + locked</div>
          <p className="verdict-main">
            <strong>{done.amount} {done.symbol}</strong> locked until <strong>{fmtDate(done.unlockTs)}</strong>.
            Anyone can now check this token and see the same verdict.
          </p>
          <div className="done-links">
            <a href={`${net.explorer}/tx/${done.sealTx}`} target="_blank" rel="noreferrer">Seal transaction ↗</a>
            <a href={`${net.explorer}/tx/${done.depTx}`} target="_blank" rel="noreferrer">Lock transaction ↗</a>
            <button className="link-btn" onClick={goCheck}>Check it like a trader →</button>
          </div>
        </div>
      )}
    </section>
  );
}
