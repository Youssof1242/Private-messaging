/**
 * Proves the browser WebCrypto implementation (src/lib/crypto.ts) is
 * wire-compatible with the Node implementation (server/nodeCrypto.ts).
 * Node >= 19 exposes globalThis.crypto.subtle, so this runs the exact same
 * code paths a browser would, then cross-checks against the Node primitives.
 */
import {
  decryptMessage,
  deriveSessionKey,
  encryptMessage,
  fingerprint,
  generateEphemeralPair,
  generateIdentityPair,
  groupFingerprint,
  handshakePayload,
  signPayload,
  unwrapPrivateKey,
  verifyPayload,
  wrapPrivateKey,
} from '../src/lib/crypto.js';
import {
  aesGcmDecrypt as nodeDecrypt,
  aesGcmEncrypt as nodeEncrypt,
  deriveSessionKey as nodeDerive,
  ecdhShared as nodeEcdh,
  fingerprint as nodeFingerprint,
  handshakePayload as nodeHandshakePayload,
  signPayload as nodeSign,
  verifyPayload as nodeVerify,
} from '../server/nodeCrypto.js';

let passed = 0;
let failed = 0;
const check = (name: string, cond: boolean, extra?: unknown) => {
  if (cond) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.error(`  ❌ ${name}`, extra ?? '');
  }
};

if (!globalThis.crypto?.subtle) {
  console.error('No WebCrypto in this runtime — cannot verify.');
  process.exit(1);
}

const alice = await generateIdentityPair();
const bob = await generateIdentityPair();

// 1. Key wrap / unwrap roundtrip
const wrapped = await wrapPrivateKey(alice.privateKey, 'my password 123');
const unwrapped = await unwrapPrivateKey(wrapped, 'my password 123');
const badUnwrap = await unwrapPrivateKey(wrapped, 'wrong password');
check('wrap/unwrap roundtrip', JSON.stringify(unwrapped) === JSON.stringify(alice.privateKey));
check('wrong password fails', badUnwrap === null);

// 2. Signatures: browser signs, Node verifies (and vice versa)
const sessionId = 's_compat12345';
const aliceEph = await generateEphemeralPair();
const payloadA = handshakePayload(sessionId, aliceEph.publicKey, bob.publicKey.x ? 'peer' : 'peer');
const sigA = await signPayload(alice.privateKey, payloadA);
const nodeVerifies = nodeVerify(alice.publicKey, payloadA, sigA);
check('Node verifies WebCrypto ECDSA signature', nodeVerifies);

const bobEph = await generateEphemeralPair();
const payloadB = handshakePayload(sessionId, bobEph.publicKey, 'peer');
const nodeSigB = nodeSign(bob.privateKey, payloadB);
const webVerifies = await verifyPayload(bob.publicKey, payloadB, nodeSigB);
check('WebCrypto verifies Node ECDSA signature', webVerifies);
check('handshake payload identical', payloadB === nodeHandshakePayload(sessionId, bobEph.publicKey, 'peer'));

// 3. Key agreement: WebCrypto ECDH vs Node ECDH produce the same shared secret
const salt = Buffer.from('0123456789abcdef').toString('base64');
const webKey = await deriveSessionKey(aliceEph.privateKey, bobEph.publicKey, salt);
const webKeyBob = await deriveSessionKey(bobEph.privateKey, aliceEph.publicKey, salt);
const nodeShared = nodeEcdh(bobEph.privateKey as unknown as import('../server/nodeCrypto.js').PrivateJwk, aliceEph.publicKey);
const nodeKey = nodeDerive(nodeShared, salt);

// Equality proof: a Node-encrypted message decrypts with both WebCrypto keys.
const probe = nodeEncrypt(nodeKey, Buffer.from('key-agreement-probe', 'utf8'));
const webA = await decryptMessage(webKey, probe.nonce, probe.ciphertext);
const webB = await decryptMessage(webKeyBob, probe.nonce, probe.ciphertext);
check('WebCrypto ECDH+HKDF matches Node', webA === 'key-agreement-probe');
check('both WebCrypto sides derive the same key', webB === 'key-agreement-probe');

// 4. Encryption: WebCrypto encrypts, Node decrypts (and vice versa)
const { nonce, ciphertext } = await encryptMessage(webKey, 'hello from webcrypto 🔐');
const nodePlain = nodeDecrypt(nodeKey, nonce, ciphertext)?.toString('utf8');
check('Node decrypts WebCrypto AES-GCM', nodePlain === 'hello from webcrypto 🔐', nodePlain);

const nodeEnc = nodeEncrypt(nodeKey, Buffer.from('hello from node 🔑', 'utf8'));
const webPlain = await decryptMessage(webKey, nodeEnc.nonce, nodeEnc.ciphertext);
check('WebCrypto decrypts Node AES-GCM', webPlain === 'hello from node 🔑', webPlain);

// 5. Tampered ciphertext is rejected
const tampered = ciphertext.slice(0, -4) + (ciphertext.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA');
const tamperPlain = await decryptMessage(webKey, nonce, tampered);
check('tampered ciphertext rejected', tamperPlain === null);

// 6. Fingerprints match between implementations
const webFp = await fingerprint(alice.publicKey, bob.publicKey);
const nodeFp = nodeFingerprint(alice.publicKey, bob.publicKey);
check('fingerprint matches', webFp === nodeFp && groupFingerprint(webFp).split(' ').length === 8);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
