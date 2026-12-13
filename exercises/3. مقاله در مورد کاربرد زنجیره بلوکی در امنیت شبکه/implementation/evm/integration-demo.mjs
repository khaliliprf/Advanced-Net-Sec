import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { reservePort, run, withRegistry } from './registry-runtime.mjs';
import { verifyDevice } from './device-verifier.mjs';

const buildDir = resolve('build');
const upstream = join(buildDir, 'didauth-upstream');
const ipfs = process.env.DIDAUTH_IPFS ?? 'ipfs';
const python = process.env.DIDAUTH_PYTHON ?? 'python';
const hash = (data) => createHash('sha256').update(data).digest('hex');
const name = 'classroom-vendor';
const version = '1.0.0';
const runExperiments = process.argv.includes('--experiments');

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(new URL(url).pathname + ' returned HTTP ' + response.status);
  return response;
}

async function post(origin, path, body, apiKey) {
  const response = await request(origin + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
    body: JSON.stringify(body),
  });
  return response.json();
}

function disclosuresFor({ claims, salts }) {
  const names = Object.keys(claims).sort();
  const leaves = names.map(key => hash(key + ':' + claims[key] + ':' + salts[key]));
  return names.map((key, index) => {
    let level = leaves.slice();
    let position = index;
    const merkleProof = [];
    while (level.length > 1) {
      if (level.length % 2 !== 0) level.push(level.at(-1));
      merkleProof.push(level[position ^ 1]);
      const parents = [];
      for (let i = 0; i < level.length; i += 2) {
        parents.push(hash(level.slice(i, i + 2).sort().join('')));
      }
      level = parents;
      position = Math.floor(position / 2);
    }
    return { claim: { [key]: claims[key] }, salt: salts[key], merkleProof };
  });
}

// Observe the upstream Vendor's broadcast and receipt requests to this run's Anvil node.
async function observeVendorRpc(rpcUrl) {
  const broadcasts = new Map();
  const confirmations = new Map();
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/') {
        res.writeHead(405).end();
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const sentAt = performance.now();
      const upstreamResponse = await request(rpcUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const message = await upstreamResponse.json();
      const receivedAt = performance.now();
      if (body.method === 'eth_sendRawTransaction' && typeof message.result === 'string') {
        broadcasts.set(message.result, sentAt);
      } else if (body.method === 'eth_getTransactionReceipt' && message.result?.status === '0x1') {
        const tx = message.result.transactionHash;
        if (broadcasts.has(tx) && !confirmations.has(tx)) {
          confirmations.set(tx, receivedAt - broadcasts.get(tx));
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(message));
    } catch {
      res.writeHead(502).end();
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port, confirmations,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    }),
  };
}

async function runServices(chain) {
  const buildRoot = await realpath(buildDir);
  const lab = await mkdtemp(join(buildRoot, 'didauth-lab-'));
  const services = [];
  const ipfsEnv = { ...process.env, IPFS_PATH: join(lab, 'ipfs') };
  function ipfsCommand(...args) {
    return execFileSync(ipfs, args, { env: ipfsEnv, encoding: 'utf8', timeout: 20_000 }).trim();
  }

  async function start(name, executable, args, { env, cwd, ready }) {
    const child = spawn(executable, args, { env, cwd, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let diagnostic = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', data => { diagnostic = (diagnostic + data).slice(-2000); });
    const stopped = new Promise(resolve => child.once('close', resolve));
    const stop = async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await stopped;
    };
    services.push(stop);
    let launchError;
    child.once('error', error => { launchError = error; });
    for (let attempt = 0; attempt < 120; attempt++) {
      if (launchError) throw launchError;
      if (child.exitCode !== null) {
        await stopped;
        throw new Error(name + ' exited with code ' + child.exitCode + '\n' + diagnostic);
      }
      try {
        if (await ready()) return stop;
      } catch {
        // Retry until the listener is available.
      }
      await delay(50);
    }
    throw new Error(name + ' did not become ready\n' + diagnostic);
  }

  try {
    const vendorDir = join(lab, 'vendor');
    const gatewayDir = join(lab, 'gateway');
    await Promise.all([mkdir(vendorDir), mkdir(gatewayDir)]);
    await Promise.all([
      copyFile(join(upstream, 'vendor-main.py'), join(vendorDir, 'main.py')),
      copyFile(join(upstream, 'vc_utils.py'), join(vendorDir, 'vc_utils.py')),
      copyFile(join(upstream, 'gateway-main.py'), join(gatewayDir, 'main.py')),
      writeFile(join(vendorDir, 'contract_abi.json'), JSON.stringify(chain.abi)),
    ]);

    const apiPort = await reservePort();
    const publicPort = await reservePort();
    const vendorPort = await reservePort();
    const gatewayPort = await reservePort();
    const origin = port => 'http://127.0.0.1:' + port;
    const ipfsApi = origin(apiPort) + '/api/v0';
    const ipfsGateway = origin(publicPort);
    const vendor = origin(vendorPort);
    const gateway = origin(gatewayPort);
    ipfsCommand('init', '--profile=server', '--empty-repo');
    ipfsCommand('config', 'Addresses.API', '/ip4/127.0.0.1/tcp/' + apiPort);
    ipfsCommand('config', 'Addresses.Gateway', '/ip4/127.0.0.1/tcp/' + publicPort);
    const stopKubo = await start('Kubo', ipfs, ['daemon', '--offline'], {
      env: ipfsEnv, ready: async () => (await post(ipfsApi, '/version', {})).Version,
    });
    const kuboVersion = (await post(ipfsApi, '/version', {})).Version;

    const wallet = JSON.parse(run('cast', ['wallet', 'new', '--json']))[0];
    assert.match(wallet.address, /^0x[0-9a-f]{40}$/i);
    assert.match(wallet.private_key, /^0x[0-9a-f]{64}$/i);
    await chain.rpc('anvil_setBalance', [wallet.address, '0x56bc75e2d63100000']);
    const setup = { ...process.env, CONTRACT_ADDRESS: chain.address,
      ARB_SEPOLIA_RPC: chain.rpcUrl, ARBITRUM_RPC_URL: chain.rpcUrl,
      NO_PROXY: '127.0.0.1,localhost', PYTHONIOENCODING: 'utf-8' };
    const observer = runExperiments ? await observeVendorRpc(chain.rpcUrl) : null;
    if (observer) services.push(observer.close);
    let gatewayKey;
    do {
      // The gateway reads one key using both strict Fernet and legacy Base64 decoders.
      gatewayKey = randomBytes(32).toString('base64');
    } while (/[+/]/.test(gatewayKey));
    const startApi = (service, site, port, cwd, env) => start(service, python,
      ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(port)],
      { cwd, env: { ...setup, ...env, LOG_PATH: join(cwd, 'requests.log') },
        ready: async () => Boolean((await (await request(site + '/openapi.json')).json()).paths) });

    await startApi('Vendor', vendor, vendorPort, vendorDir, {
      ARB_SEPOLIA_RPC: observer?.url ?? chain.rpcUrl,
      PRIVATE_KEY: wallet.private_key, FERNET_SECRET: randomBytes(32).toString('base64url') + '=',
      IPFS_API_URL: ipfsApi, SIGN_VP: '',
    });
    await startApi('Gateway', gateway, gatewayPort, gatewayDir, {
      AES_KEY: gatewayKey, IPFS_API_URL: ipfsGateway,
      CONTRACT_ABI_PATH: join(vendorDir, 'contract_abi.json'),
    });

    const registration = await post(vendor, '/did/register', { name });
    assert.equal(registration.did, 'did:local:' + name, registration.status);
    assert.ok(registration.ipfs_cid && registration.api_key);
    const expectedFirmware = await readFile(new URL('../sample-firmware.txt', import.meta.url));
    const issued = await post(vendor, '/vc/issue', {
      did_name: name, firmware_version: version, device_model: 'ClassroomSensor',
      firmware_content: expectedFirmware.toString('base64'),
    }, registration.api_key);
    assert.ok(issued.vc?.id && issued.ipfs_cid && issued.firmware_cid, issued.status);
    const presentation = await post(vendor, '/vp/create', {
      did_name: name, firmware_version: version,
    }, registration.api_key);
    assert.ok(presentation.vp, presentation.status);
    const disclosures = disclosuresFor(issued.proof_data);
    const gatewayResult = await post(gateway, '/vp/verify', { vp: presentation.vp, disclosures });
    assert.equal(gatewayResult.valid_signature, true, gatewayResult.status);
    assert.equal(gatewayResult.firmware_hash_match, true);
    assert.equal(gatewayResult.revoked, false);

    function getContent(cid) {
      assert.match(cid, /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]+)$/);
      return request(ipfsGateway + '/ipfs/' + cid);
    }
    const credential = await (await getContent(issued.ipfs_cid)).json();
    assert.deepEqual(credential, presentation.vp.verifiableCredential[0]);
    assert.equal(credential.firmwareCid, issued.firmware_cid);
    const firmware = Buffer.from(await (await getContent(credential.firmwareCid)).arrayBuffer());
    assert.deepEqual(firmware, expectedFirmware);

    const chainString = async (sig, value) => JSON.parse(await chain.read(sig, 'string', value));
    const registry = {
      address: chain.address,
      expectedIssuer: 'did:local:' + name,
      getDIDCID: issuer => chainString('getDIDCID(string)', issuer),
      getVCIssuer: id => chainString('getVCIssuer(string)', id),
      isVCRevoked: async id => JSON.parse(await chain.read('isVCRevoked(string)', 'bool', id)),
    };
    assert.equal(await registry.getDIDCID(registration.did), registration.ipfs_cid);
    const fetchDidDocument = async cid => (await getContent(cid)).json();
    const device = await verifyDevice({ credential, disclosures, firmware, registry, fetchDidDocument });
    assert.equal(device.decision, 'ACCEPT', JSON.stringify(device));

    const transactions = { deployment: chain.deploy.transactionHash,
      didRegistration: registration.tx, vcRecording: issued.tx };
    for (const tx of Object.values(transactions)) {
      const receipt = await chain.rpc('eth_getTransactionReceipt', [tx]);
      assert.equal(receipt?.status, '0x1');
    }
    let experiment;
    if (runExperiments) {
      const base = { credential, disclosures, firmware, registry, fetchDidDocument };
      const cases = [];
      async function check(scenario, expected, changes = {}) {
        const result = await verifyDevice({ ...base, ...changes });
        assert.equal(result.decision, expected, scenario + ': ' + JSON.stringify(result));
        cases.push({ scenario, expected, ...result });
        return result;
      }
      await check('Original firmware before revocation', 'ACCEPT');
      const changed = Buffer.from(firmware);
      assert.ok(changed.length > 0);
      changed[0] ^= 1;
      const hashMismatch = await check('One byte changed in the received firmware', 'HASH_MISMATCH',
        { firmware: changed });
      assert.equal(hashMismatch.checks.signature, true);
      assert.equal(hashMismatch.checks.merkleProof, true);

      const invalidProof = structuredClone(disclosures);
      invalidProof.find(item => Object.hasOwn(item.claim, 'firmwareHash')).merkleProof[0] = '0'.repeat(64);
      await check('Altered firmware Merkle path', 'INVALID_MERKLE_PROOF', { disclosures: invalidProof });
      const badSignature = structuredClone(credential);
      const signatureBytes = Buffer.from(badSignature.proof.jws, 'base64url');
      signatureBytes[0] ^= 1;
      badSignature.proof.jws = signatureBytes.toString('base64url') + '==';
      await check('Altered issuer signature', 'INVALID_SIGNATURE', { credential: badSignature });
      await check('Different expected contract', 'CONTRACT_MISMATCH',
        { registry: { ...registry, address: chain.otherAccount } });

      const revocationQuery = chain.calldata('isVCRevoked(string)', credential.id);
      const querySamples = [];
      for (let sample = 0; sample < 35; sample++) {
        const start = performance.now();
        const result = await chain.rpc('eth_call', [{ to: chain.address, data: revocationQuery }, 'latest']);
        const elapsed = performance.now() - start;
        assert.equal(BigInt(result), 0n);
        if (sample >= 5) querySamples.push(elapsed);
      }

      const revoked = await post(vendor, '/vc/revoke', { did_name: name, vc_id: credential.id },
        registration.api_key);
      assert.match(revoked.tx ?? '', /^0x[0-9a-f]{64}$/i, revoked.status);
      const receipt = await chain.rpc('eth_getTransactionReceipt', [revoked.tx]);
      assert.equal(receipt?.status, '0x1');
      const event = run('cast', ['keccak', 'VCRevoked(string)']);
      assert.ok(receipt.logs.some(log => log.address.toLowerCase() === chain.address.toLowerCase() &&
        log.topics[0] === event));
      const confirmationMs = observer.confirmations.get(revoked.tx);
      assert.ok(Number.isFinite(confirmationMs) && confirmationMs >= 0);
      const after = await check('Same original firmware after confirmed revocation', 'REVOKED');
      assert.equal(after.checks.signature, true);
      assert.equal(after.checks.firmwareHash, true);
      assert.equal(after.checks.revoked, true);
      transactions.revocation = revoked.tx;

      await stopKubo();
      await assert.rejects(() => getContent(registration.ipfs_cid));
      await check('IPFS unavailable for DID resolution', 'VERIFICATION_UNAVAILABLE');
      const sorted = querySamples.slice().sort((a, b) => a - b);
      experiment = {
        firmware: { bytes: firmware.length, sha256: hash(firmware), changedSha256: hash(changed) },
        cases, revocation: { block: Number(receipt.blockNumber), observedConfirmationMs: confirmationMs },
        revocationQueries: { warmup: 5, samplesMs: querySamples,
          p50Ms: sorted[Math.ceil(sorted.length * 0.5) - 1],
          p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] },
      };
    }
    console.log(JSON.stringify({
      kuboVersion, chainId: chain.chainId, contract: chain.address, did: registration.did,
      credentialId: credential.id, cids: {
        didDocument: registration.ipfs_cid, credential: issued.ipfs_cid, firmware: issued.firmware_cid,
      }, transactions, gateway: gatewayResult, device, experiment,
    }, null, 2));
  } finally {
    await Promise.all(services.reverse().map(stop => stop()));
    const resolvedLab = await realpath(lab);
    const relativeLab = relative(buildRoot, resolvedLab);
    if (dirname(resolvedLab) === buildRoot && /^didauth-lab-[A-Za-z0-9]+$/.test(relativeLab)) {
      await rm(resolvedLab, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}

withRegistry(runServices).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
