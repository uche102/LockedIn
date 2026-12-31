// Shared solc-js compilation for LockedIn contracts (tests + deploy script).
// Uses the `solc` npm package (bundles the compiler — no network needed).
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export function compileContracts(fileNames) {
  const input = {
    language: 'Solidity',
    sources: {},
    settings: {
      optimizer: { enabled: true, runs: 200 },
      viaIR: true,
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  };
  for (const f of fileNames) {
    input.sources[f] = { content: readFileSync(join(ROOT, f), 'utf8') };
  }
  const output = JSON.parse(
    solc.compile(JSON.stringify(input), {
      import: (path) => {
        // Resolve relative imports from any source file location.
        for (const base of [ROOT, join(ROOT, 'contracts'), join(ROOT, 'test')]) {
          const candidate = join(base, path);
          if (existsSync(candidate)) return { contents: readFileSync(candidate, 'utf8') };
        }
        // Imports like "./PQCreatorRegistry.sol" from within contracts/
        const candidate = join(ROOT, 'contracts', path.replace(/^\.\//, ''));
        if (existsSync(candidate)) return { contents: readFileSync(candidate, 'utf8') };
        return { error: `File not found: ${path}` };
      },
    }),
  );
  const errors = (output.errors || []).filter((e) => e.severity === 'error');
  if (errors.length) {
    throw new Error('Solidity compile failed:\n' + errors.map((e) => e.formattedMessage).join('\n'));
  }
  const contracts = {};
  for (const [file, byName] of Object.entries(output.contracts || {})) {
    for (const [name, c] of Object.entries(byName)) {
      contracts[name] = { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, file };
    }
  }
  return contracts;
}

export const ALL_SOURCES = [
  'contracts/PQCreatorRegistry.sol',
  'contracts/LaunchLockVault.sol',
  'test/mocks/MockPrecompile.sol',
  'test/mocks/MockERC20.sol',
  'test/mocks/MockFeeToken.sol',
  'test/mocks/MockNoReturnToken.sol',
];
