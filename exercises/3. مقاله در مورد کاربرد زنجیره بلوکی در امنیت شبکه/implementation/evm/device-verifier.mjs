import { createHash, createPublicKey, verify } from 'node:crypto';

const digestPattern = /^[a-f0-9]{64}$/;
const addressPattern = /^0x[0-9a-f]{40}$/i;
const sha256 = value => createHash('sha256').update(value).digest('hex');

// The upstream Python service uses sorted compact JSON and ensure_ascii=True.
// Its firmware credential body contains strings, arrays and plain objects.
function canonicalJson(value) {
  if (typeof value === 'string') {
    return JSON.stringify(value).replace(/[\u007f-\uffff]/g,
      char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key =>
      canonicalJson(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function verifiesSignature(body, signatureText, pem) {
  if (typeof signatureText !== 'string' || !/^[A-Za-z0-9_-]{86}==$/.test(signatureText)) return false;
  try {
    const signature = Buffer.from(signatureText, 'base64url');
    const key = createPublicKey(pem);
    return key.asymmetricKeyType === 'ed25519' &&
      signature.toString('base64url') + '==' === signatureText &&
      verify(null, Buffer.from(canonicalJson(body), 'utf8'), key, signature);
  } catch {
    return false;
  }
}

function firmwareCommitment(disclosure, root) {
  const claimed = disclosure?.claim?.firmwareHash;
  if (typeof claimed !== 'string' || !digestPattern.test(claimed) ||
      typeof disclosure.salt !== 'string' || !/^[A-Za-z0-9_-]{22}==$/.test(disclosure.salt) ||
      !Array.isArray(disclosure.merkleProof) || disclosure.merkleProof.length !== 2 ||
      !disclosure.merkleProof.every(sibling => typeof sibling === 'string' && digestPattern.test(sibling))) {
    return null;
  }
  let hash = sha256('firmwareHash:' + claimed + ':' + disclosure.salt);
  for (const sibling of disclosure.merkleProof) {
    hash = sha256([hash, sibling].sort().join(''));
  }
  return hash === root ? claimed : null;
}

export async function verifyDevice({ credential, disclosures, firmware, registry, fetchDidDocument }) {
  const report = {};
  const decision = reason => ({ decision: reason, checks: report });
  if (!credential || !Array.isArray(credential.type) ||
      !credential.type.includes('FirmwareCredential') ||
      typeof credential.id !== 'string' || typeof credential.issuer !== 'string') {
    return decision('INVALID_CREDENTIAL');
  }

  const { proof, ...body } = credential;
  report.contract = typeof body.contractAddress === 'string' && addressPattern.test(body.contractAddress) &&
    body.contractAddress.toLowerCase() === registry.address.toLowerCase();
  if (!report.contract) return decision('CONTRACT_MISMATCH');
  if (body.issuer !== registry.expectedIssuer) return decision('UNTRUSTED_ISSUER');

  try {
    const didCid = await registry.getDIDCID(body.issuer);
    if (!didCid) return decision('ISSUER_NOT_REGISTERED');
    const document = await fetchDidDocument(didCid);
    const method = Array.isArray(document?.verificationMethod) &&
      document.verificationMethod.find(entry => entry?.id === body.issuer + '#key-1' &&
        entry.controller === body.issuer);
    report.signature = document?.id === body.issuer && Boolean(method) &&
      verifiesSignature(body, proof?.jws, method.publicKeyPem);
    if (!report.signature) return decision('INVALID_SIGNATURE');

    const candidates = Array.isArray(disclosures) ?
      disclosures.filter(item => Object.hasOwn(item?.claim ?? {}, 'firmwareHash')) : [];
    const expectedHash = candidates.length === 1 ?
      firmwareCommitment(candidates[0], body.commitmentRoot) : null;
    report.merkleProof = expectedHash !== null;
    if (!report.merkleProof) return decision('INVALID_MERKLE_PROOF');
    report.firmwareHash = sha256(firmware) === expectedHash;
    if (!report.firmwareHash) return decision('HASH_MISMATCH');
    report.recorded = await registry.getVCIssuer(body.id) === body.issuer;
    if (!report.recorded) return decision('VC_NOT_RECORDED');
    report.revoked = await registry.isVCRevoked(body.id);
    return decision(report.revoked === false ? 'ACCEPT' : 'REVOKED');
  } catch {
    return decision('VERIFICATION_UNAVAILABLE');
  }
}
