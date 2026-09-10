/**
 * Browser-side implementation of the app's end-to-end encryption.
 * Wire-compatible with server/nodeCrypto.ts:
 *   - P-256 JWK keys
 *   - ECDH deriveBits -> 32 raw bytes
 *   - HKDF-SHA256 (salt + info "pm-session-v1") -> 32-byte session key
 *   - AES-256-GCM, nonce = base64(iv).base64(tag), ciphertext = base64(ct)
 *   - ECDSA P-256 / SHA-256, raw IEEE-P1363 (r||s) signatures, base64
 */

export type PublicJwk = { kty: string; crv: string; x: string; y: string };
export type PrivateJwk = PublicJwk & { d: string };

const enc = new TextEncoder();
const dec = new TextDecoder();

export function canonicalPublicJwk(jwk: { x: string; y: string }): PublicJwk {
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
}

export function canonicalPublicString(jwk: { x: string; y: string }): string {
  return JSON.stringify(canonicalPublicJwk(jwk));
}

export async function generateIdentityPair(): Promise<{ publicKey: PublicJwk; privateKey: PrivateJwk }> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicKey = canonicalPublicJwk(
    (await crypto.subtle.exportKey('jwk', kp.publicKey)) as { x: string; y: string }
  );
  const privateKey = (await crypto.subtle.exportKey('jwk', kp.privateKey)) as PrivateJwk;
  return { publicKey, privateKey };
}

export async function generateEphemeralPair(): Promise<{ publicKey: PublicJwk; privateKey: PrivateJwk }> {
  const kp = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const publicKey = canonicalPublicJwk(
    (await crypto.subtle.exportKey('jwk', kp.publicKey)) as { x: string; y: string }
  );
  const privateKey = (await crypto.subtle.exportKey('jwk', kp.privateKey)) as PrivateJwk;
  return { publicKey, privateKey };
}

async function pbkdf2Key(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 250_000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Password-wrap a private JWK: base64(salt).base64(iv).base64(ciphertext+tag) */
export async function wrapPrivateKey(priv: PrivateJwk, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await pbkdf2Key(password, salt);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(priv))));
  return [bytesToB64(salt), bytesToB64(iv), bytesToB64(ct)].join('.');
}

export async function unwrapPrivateKey(payload: string, password: string): Promise<PrivateJwk | null> {
  try {
    const [saltB64, ivB64, ctB64] = payload.split('.');
    const key = await pbkdf2Key(password, b64ToBytes(saltB64));
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(ivB64) },
      key,
      b64ToBytes(ctB64)
    );
    return JSON.parse(dec.decode(plain)) as PrivateJwk;
  } catch {
    return null;
  }
}

/** Exact string that gets signed during a session handshake (must match server). */
export function handshakePayload(
  sessionId: string,
  ephPub: { x: string; y: string },
  peerId: string
): string {
  return JSON.stringify({ sessionId, ephPub: canonicalPublicJwk(ephPub), peerId });
}

export async function signPayload(priv: PrivateJwk, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'jwk',
    priv as unknown as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(payload));
  return bytesToB64(new Uint8Array(sig));
}

export async function verifyPayload(pub: PublicJwk, payload: string, sigB64: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      canonicalPublicJwk(pub) as unknown as JsonWebKey,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      b64ToBytes(sigB64),
      enc.encode(payload)
    );
  } catch {
    return false;
  }
}

export async function deriveSessionKey(
  ephPriv: PrivateJwk,
  ephPub: PublicJwk,
  saltB64: string
): Promise<CryptoKey> {
  const privKey = await crypto.subtle.importKey(
    'jwk',
    ephPriv as unknown as JsonWebKey,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const pubKey = await crypto.subtle.importKey(
    'jwk',
    canonicalPublicJwk(ephPub) as unknown as JsonWebKey,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pubKey }, privKey, 256);
  const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const okm = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: b64ToBytes(saltB64), info: enc.encode('pm-session-v1') },
    hkdfKey,
    256
  );
  return crypto.subtle.importKey('raw', okm, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptMessage(
  sessionKey: CryptoKey,
  text: string
): Promise<{ nonce: string; ciphertext: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, sessionKey, enc.encode(text))
  );
  const ct = out.slice(0, -16);
  const tag = out.slice(-16);
  return {
    nonce: `${bytesToB64(iv)}.${bytesToB64(tag)}`,
    ciphertext: bytesToB64(ct),
  };
}

export async function decryptMessage(
  sessionKey: CryptoKey,
  nonce: string,
  ciphertextB64: string
): Promise<string | null> {
  try {
    const [ivB64, tagB64] = nonce.split('.');
    const ct = b64ToBytes(ciphertextB64);
    const tag = b64ToBytes(tagB64);
    const data = new Uint8Array(ct.length + tag.length);
    data.set(ct, 0);
    data.set(tag, ct.length);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(ivB64), tagLength: 128 },
      sessionKey,
      data
    );
    return dec.decode(plain);
  } catch {
    return null;
  }
}

/** Conversation safety number: sha256 of both identity public keys, hex. */
export async function fingerprint(pubA: PublicJwk, pubB: PublicJwk): Promise<string> {
  const a = canonicalPublicString(pubA);
  const b = canonicalPublicString(pubB);
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(a < b ? `${a}|${b}` : `${b}|${a}`));
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function groupFingerprint(hex: string): string {
  return hex.slice(0, 32).toUpperCase().match(/.{1,4}/g)!.join(' ');
}
