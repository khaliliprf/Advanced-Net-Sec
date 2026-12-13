// DIDAuth-IoTFW, Algorithms 2, 4 and 5: issuance, verification and revocation.
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const issuer = 'did:example:course-vendor';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// The demo signs UTF-8 JSON with sorted object keys; array order is significant.
// This small credential profile is specific to the demo.
function signedBytes(body) {
  const json = JSON.stringify(body, (_key, value) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return Buffer.from(json, 'utf8');
}

export function issueCredential(firmware, privateKey) {
  const body = {
    type: 'FirmwareCredential',
    issuer,
    credentialSubject: {
      deviceModel: 'ClassroomSensor',
      firmwareVersion: '1.0.0',
      firmwareHash: sha256(firmware),
    },
  };
  return {
    ...body,
    proof: sign(null, signedBytes(body), privateKey).toString('base64url'),
  };
}

// Registry-independent checks, retained for the signature-and-hash demonstration.
export function verifyFirmware(firmware, credential, trustedPublicKey) {
  if (!credential || typeof credential !== 'object') return { decision: 'INVALID_CREDENTIAL' };
  const { proof, ...body } = credential;
  if (body.issuer !== issuer) return { decision: 'UNKNOWN_ISSUER' };
  if (typeof proof !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(proof)) {
    return { decision: 'INVALID_SIGNATURE' };
  }
  const signature = Buffer.from(proof, 'base64url');
  if (signature.toString('base64url') !== proof ||
      !verify(null, signedBytes(body), trustedPublicKey, signature)) {
    return { decision: 'INVALID_SIGNATURE' };
  }
  const expectedHash = body.credentialSubject?.firmwareHash;
  if (body.type !== 'FirmwareCredential' || typeof expectedHash !== 'string' ||
      !/^[0-9a-f]{64}$/.test(expectedHash)) {
    return { decision: 'INVALID_CREDENTIAL' };
  }
  const actualHash = sha256(firmware);
  return {
    decision: actualHash === expectedHash ? 'ACCEPT' : 'HASH_MISMATCH',
    expectedHash,
    actualHash,
  };
}

// In the paper H(VC) identifies the signed credential, not the firmware binary.
export function credentialId(credential) {
  return sha256(signedBytes(credential));
}

function revocationMessage(id) {
  return Buffer.from('DIDAuth-IoTFW classroom: revoke credential ' + id, 'utf8');
}

export function authorizeRevocation(id, controllerPrivateKey) {
  return sign(null, revocationMessage(id), controllerPrivateKey);
}

// Single-vendor, in-memory model of the controller check and monotonic registry.
// A signed classroom request stands in for an Ethereum transaction.
export class RevocationRegistry {
  #controllerKey;
  #revoked = new Set();

  constructor(controllerPublicKey) {
    this.#controllerKey = controllerPublicKey;
  }

  revoke(id, authorization) {
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) ||
        !verify(null, revocationMessage(id), this.#controllerKey, authorization)) {
      throw new Error('Invalid revocation authorization');
    }
    this.#revoked.add(id);
  }

  isRevoked(id) {
    return this.#revoked.has(id);
  }
}

export function verifyWithRevocation(firmware, credential, trustedPublicKey, registry) {
  const result = verifyFirmware(firmware, credential, trustedPublicKey);
  if (result.decision !== 'ACCEPT') return result;
  const id = credentialId(credential);
  const revoked = registry.isRevoked(id);
  return { ...result, credentialId: id, revoked, decision: revoked ? 'REVOKED' : 'ACCEPT' };
}

function showResult(title, result) {
  console.log('\n' + title);
  console.log('  Ed25519 signature: verified');
  console.log('  Signed SHA-256:    ' + result.expectedHash);
  console.log('  Computed SHA-256:  ' + result.actualHash);
  if (result.credentialId) {
    console.log('  Credential ID:     ' + result.credentialId);
    console.log('  Registry status:   ' + (result.revoked ? 'revoked' : 'not revoked'));
  } else {
    console.log('  Registry status:   not queried (hash mismatch)');
  }
  const labels = { ACCEPT: 'ACCEPT', HASH_MISMATCH: 'REJECT (hash mismatch)', REVOKED: 'REJECT (revoked credential)' };
  console.log('  Decision:          ' + labels[result.decision]);
}

async function runDemo(input) {
  const firmware = await readFile(input ?? new URL('sample-firmware.txt', import.meta.url));
  if (firmware.length === 0) throw new Error('Choose a non-empty file to demonstrate a one-byte change.');
  // The verifier receives the trusted vendor public key separately from the credential.
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const controller = generateKeyPairSync('ed25519');
  const registry = new RevocationRegistry(controller.publicKey);
  const credential = issueCredential(firmware, privateKey);
  const changed = Buffer.from(firmware);
  changed[0] ^= 0x01;

  const originalResult = verifyWithRevocation(firmware, credential, publicKey, registry);
  const changedResult = verifyWithRevocation(changed, credential, publicKey, registry);
  const id = credentialId(credential);
  registry.revoke(id, authorizeRevocation(id, controller.privateKey));
  const revokedResult = verifyWithRevocation(firmware, credential, publicKey, registry);
  if (originalResult.decision !== 'ACCEPT' || changedResult.decision !== 'HASH_MISMATCH' ||
      revokedResult.decision !== 'REVOKED') {
    throw new Error('Unexpected verification results: ' +
      [originalResult, changedResult, revokedResult].map(result => result.decision).join(', '));
  }
  console.log('Firmware: ' + firmware.length + ' bytes | Same signed credential in all three checks');
  console.log('Registry: in-memory classroom simulation');
  showResult('1. Original file', originalResult);
  console.log('\nByte 0 (hex): ' + firmware.subarray(0, 1).toString('hex') + ' -> ' + changed.subarray(0, 1).toString('hex'));
  showResult('2. Copy with one byte changed', changedResult);
  console.log('\nController authorized revocation of credential ' + id);
  showResult('3. Original file after revocation', revokedResult);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDemo(process.argv[2]).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
