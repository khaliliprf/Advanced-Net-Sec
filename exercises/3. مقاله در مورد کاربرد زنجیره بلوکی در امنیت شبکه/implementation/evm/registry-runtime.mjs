import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Contract and license are from upstream revision ba5a4352f3af4d4662f27876a4247c68892eda76.
// Run with Anvil, Cast and solc 0.8.24 on PATH, or set DIDAUTH_EVM_TOOLS to their directory.
const toolsDir = process.env.DIDAUTH_EVM_TOOLS;
const solc = process.platform === 'win32' && toolsDir ? 'solc-windows' : 'solc';

function tool(name) {
  return toolsDir ? join(toolsDir, name + (process.platform === 'win32' ? '.exe' : '')) : name;
}

export function run(name, args, input) {
  return execFileSync(tool(name), args, { encoding: 'utf8', input, timeout: 15_000 }).trim();
}

async function compileContract() {
  const version = run(solc, ['--version']);
  assert.match(version, /Version: 0\.8\.24\+commit\.e11b9ed9/);
  const source = await readFile(new URL('DIDRegistry.sol', import.meta.url), 'utf8');
  const input = {
    language: 'Solidity',
    sources: { 'DIDRegistry.sol': { content: source } },
    settings: { evmVersion: 'shanghai', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  };
  const compiled = JSON.parse(run(solc, ['--standard-json'], JSON.stringify(input)));
  const errors = compiled.errors?.filter(error => error.severity === 'error') ?? [];
  if (errors.length) throw new Error(errors.map(error => error.formattedMessage).join('\n'));
  const contract = compiled.contracts['DIDRegistry.sol'].DIDRegistry;
  const bytecode = contract.evm.bytecode.object;
  assert.match(bytecode, /^[0-9a-f]+$/);
  return { bytecode: '0x' + bytecode, abi: contract.abi };
}

export async function reservePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

export async function withRegistry(action) {
  const { bytecode, abi } = await compileContract();
  const castVersion = run('cast', ['--version']).split('\n')[0].trim();
  const anvilVersion = run('anvil', ['--version']).split('\n')[0].trim();
  const port = await reservePort();
  const chainId = randomInt(100_000, 1_000_000);
  const node = spawn(tool('anvil'), [
    '--host', '127.0.0.1', '--port', String(port),
    '--chain-id', String(chainId), '--hardfork', 'shanghai', '--accounts', '2', '--silent',
  ], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  const closed = new Promise(resolve => node.once('close', resolve));
  let launchError;
  node.once('error', error => { launchError = error; });

  async function rpc(method, params = []) {
    const response = await fetch('http://127.0.0.1:' + port, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) throw new Error(method + ': HTTP ' + response.status);
    const { result, error } = await response.json();
    if (error) throw new Error(method + ': ' + error.message);
    return result;
  }

  async function send(from, to, data) {
    const hash = await rpc('eth_sendTransaction', [{ from, to, data, gas: '0x2dc6c0' }]);
    for (let attempt = 0; attempt < 30; attempt++) {
      const receipt = await rpc('eth_getTransactionReceipt', [hash]);
      if (receipt) {
        assert.equal(receipt.status, '0x1', 'Transaction reverted: ' + hash);
        return receipt;
      }
      await delay(50);
    }
    throw new Error('Missing receipt for ' + hash);
  }

  const calldata = (signature, ...args) => run('cast', ['calldata', signature, ...args]);

  try {
    let observedChainId;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (launchError) throw launchError;
      if (node.exitCode !== null) throw new Error('Anvil exited with code ' + node.exitCode);
      try {
        observedChainId = await rpc('eth_chainId');
        break;
      } catch {
        await delay(50);
      }
    }
    assert.equal(Number(observedChainId), chainId, 'Expected this run’s isolated Anvil chain');
    const [controller, otherAccount] = await rpc('eth_accounts');
    assert.match(controller, /^0x[0-9a-f]{40}$/i);
    assert.match(otherAccount, /^0x[0-9a-f]{40}$/i);
    const deploy = await send(controller, undefined, bytecode);
    const address = deploy.contractAddress;
    assert.match(address, /^0x[0-9a-f]{40}$/i);
    assert.match(await rpc('eth_getCode', [address, 'latest']), /^0x[0-9a-f]+$/i);

    async function read(signature, output, arg) {
      const data = calldata(signature, arg);
      const encoded = await rpc('eth_call', [{ to: address, data }, 'latest']);
      return run('cast', ['decode-abi', signature + '(' + output + ')', encoded]);
    }

    return await action({
      rpc, rpcUrl: 'http://127.0.0.1:' + port, send, calldata, read,
      address, abi, deploy, controller, otherAccount, chainId, anvilVersion, castVersion,
    });
  } finally {
    node.kill();
    await closed;
  }
}
