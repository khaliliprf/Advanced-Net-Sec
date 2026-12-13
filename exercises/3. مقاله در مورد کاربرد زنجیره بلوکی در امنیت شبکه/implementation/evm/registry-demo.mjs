import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { credentialId, issueCredential } from '../firmware-demo.mjs';
import { run, withRegistry } from './registry-runtime.mjs';

async function runRegistryDemo() {
  await withRegistry(async ({ rpc, send, calldata, read, address, deploy,
    controller, otherAccount, chainId, anvilVersion, castVersion }) => {
    const firmware = await readFile(new URL('../sample-firmware.txt', import.meta.url));
    const { privateKey } = generateKeyPairSync('ed25519');
    const credential = issueCredential(firmware, privateKey);
    const id = credentialId(credential);
    // The registry accepts a string here. IPFS is introduced in the next increment.
    const demoDocumentPointer = 'classroom-fixture-did-document';
    const register = await send(controller, address, calldata('registerDID(string,string)', credential.issuer, demoDocumentPointer));
    const storedController = await read('getDIDController(string)', 'address', credential.issuer);
    assert.equal(storedController.toLowerCase(), controller.toLowerCase());
    const storedPointer = JSON.parse(await read('getDIDCID(string)', 'string', credential.issuer));
    assert.equal(storedPointer, demoDocumentPointer);
    const recorded = await send(controller, address, calldata('recordVC(string,string)', id, credential.issuer));
    assert.equal(JSON.parse(await read('getVCIssuer(string)', 'string', id)), credential.issuer);
    const before = await read('isVCRevoked(string)', 'bool', id);
    assert.equal(before, 'false');

    const revokeData = calldata('revokeVC(string)', id);
    await assert.rejects(rpc('eth_call', [{ from: otherAccount, to: address, data: revokeData }, 'latest']),
      /Not DID controller/);
    assert.equal(await read('isVCRevoked(string)', 'bool', id), 'false');
    const revoked = await send(controller, address, revokeData);
    const after = await read('isVCRevoked(string)', 'bool', id);
    assert.equal(after, 'true');
    const eventTopic = run('cast', ['keccak', 'VCRevoked(string)']);
    assert.ok(revoked.logs.some(log => log.address.toLowerCase() === address.toLowerCase() &&
      log.topics[0] === eventTopic));

    const transactions = Object.fromEntries(Object.entries({ deploy, register, recorded, revoked })
      .map(([step, receipt]) => [step, { hash: receipt.transactionHash, block: Number(receipt.blockNumber) }]));
    console.log(JSON.stringify({
      compiler: 'solc 0.8.24', anvilVersion, castVersion, chainId, address, controller,
      did: credential.issuer, storedDocumentPointer: storedPointer, credentialId: id, transactions,
      isVCRevoked: { before: before === 'true', after: after === 'true' },
      otherAccountRejected: true, revocationEventObserved: true,
    }, null, 2));
  });
}

runRegistryDemo().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
