// LockedIn network + contract configuration.
// Testnet contracts deployed 31 Dec 2026 (see docs/evidence/deploy-chain1952-2026-12-31.json).
// Mainnet contracts are NOT deployed yet — the UI says so plainly instead of faking data.

export const NETWORKS = {
  testnet: {
    id: 'testnet',
    label: 'X Layer Testnet',
    short: 'Testnet',
    chainId: 1952,
    chainIdHex: '0x7a0',
    rpc: 'https://testrpc.xlayer.tech/terigon',
    registry: '0x30B1254aD176C8a934e490994aABBD717E3fDcf0',
    vault: '0x37BE20A35A1e0a24c1d37AbCaf3d2c6B9319b1b0',
    explorer: 'https://www.okx.com/web3/explorer/xlayer-test',
    live: true,
    nativeSymbol: 'OKB',
    // Live demo token sealed 31 Dec 2026 (docs/evidence/seal-demo-chain1952-2026-12-31.json)
    demoToken: '0x375dd28c77c652FcE4b557F4BcA6eaB4E5971c2f',
    demoCreator: '0xa61D8965e9f0E437f6dc30e602C218831233cFbD',
  },
  mainnet: {
    id: 'mainnet',
    label: 'X Layer Mainnet',
    short: 'Mainnet',
    chainId: 196,
    chainIdHex: '0xc4',
    rpc: 'https://rpc.xlayer.tech',
    registry: null, // TODO M2: fill after mainnet deployment
    vault: null,
    explorer: 'https://www.okx.com/web3/explorer/xlayer',
    live: false,
    nativeSymbol: 'OKB',
  },
};

export const REGISTRY_ABI = [
  'function vault() view returns (address)',
  'function sealDigest(address creator, address token, uint256 amount, uint256 unlockTs, bytes32 pkHash) view returns (bytes32)',
  'function latestSeal(address creator, address token) view returns (uint256 sealId, uint256 amount, uint256 unlockTs, uint256 timestamp, bytes32 pkHash, bool exists)',
  'function seal(bytes publicKey, bytes signature, address token, uint256 amount, uint256 unlockTs) returns (uint256)',
  'function registerKey(bytes publicKey, bytes signature) returns (bytes32)',
  'event SealRegistered(uint256 indexed sealId, address indexed creator, address indexed token, uint256 amount, uint256 unlockTs, bytes32 pkHash, bytes publicKey)',
];

export const VAULT_ABI = [
  'function deposit(address token, uint256 amount, uint256 unlockTs)',
  'function release(address token, address creator)',
  'function lockOf(address token, address creator) view returns (uint256 amount, uint256 unlockTs, bool released, bool exists)',
  'function lockedBalance(address token) view returns (uint256)',
];

export const ERC20_ABI = [
  'function balanceOf(address account) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
];
