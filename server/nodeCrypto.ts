import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';
import type { KeyObject } from 'node:crypto';

/**
 * Node-side implementation of the app's E2EE primitives.
 * Must stay wire-compatible with src/lib/crypto.ts (WebCrypto):
 *   - keys are P-256 JWKs
 *   - ECDH deriveBits -> 32 raw bytes
 *   - HKDF-SHA256 with salt + info "pm-session-v1"
 *   - AES-256-GCM (12-byte iv, 16-byte tag) stored as nonce = "iv.tag"
 *   - ECDSA P-256 / SHA-256, IEEE-P1363 (raw r||s) signatures
 */

export type PublicJwk = { kty: string; crv: string; x: string; y: string };
export type PrivateJwk = PublicJwk & { d: string };

/** Canonical public-key serialization (fixed field order) — MUST match the browser side. */
export function canonicalPublicJwk(jwk: { x: string; y: string }): PublicJwk {
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
}

export function canonicalPublicString(jwk: { x: string; y: string }): string {
  return JSON.stringify(canonicalPublicJwk(jwk));
}

export function importPublic(jwk: PublicJwk): KeyObject {
  return createPublicKey({ key: jwk as unknown as import('node:crypto').JsonWebKey, format: 'jwk' });
}

export function importPrivate(jwk: PrivateJwk): KeyObject {
  return createPrivateKey({ key: jwk as unknown as import('node:crypto').JsonWebKey, format: 'jwk' });
}

export function generateIdentityPair(): { publicKey: PublicJwk; privateKey: PrivateJwk } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    publicKey: canonicalPublicJwk(publicKey.export({ format: 'jwk' }) as { x: string; y: string }),
    privateKey: privateKey.export({ format: 'jwk' }) as PrivateJwk,
  };
}

/** Build the exact string that gets signed during a session handshake. */
export function handshakePayload(
  sessionId: string,
  ephPub: { x: string; y: string },
  peerId: string
): string {
  return JSON.stringify({
    sessionId,
    ephPub: canonicalPublicJwk(ephPub),
    peerId,
  });
}

export function signPayload(privateJwk: PrivateJwk, payload: string): string {
  return sign('sha256', Buffer.from(payload, 'utf8'), {
    key: importPrivate(privateJwk),
    dsaEncoding: 'ieee-p1363',
  }).toString('base64');
}

export function verifyPayload(publicJwk: PublicJwk, payload: string, signatureB64: string): boolean {
  try {
    return verify(
      'sha256',
      Buffer.from(payload, 'utf8'),
      { key: importPublic(publicJwk), dsaEncoding: 'ieee-p1363' },
      Buffer.from(signatureB64, 'base64')
    );
  } catch {
    return false;
  }
}

export function ecdhShared(privateJwk: PrivateJwk, publicJwk: PublicJwk): Buffer {
  return diffieHellman({ privateKey: importPrivate(privateJwk), publicKey: importPublic(publicJwk) });
}

export function deriveSessionKey(sharedSecret: Buffer, saltB64: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', sharedSecret, Buffer.from(saltB64, 'base64'), 'pm-session-v1', 32)
  );
}

export function aesGcmEncrypt(key: Buffer, plaintext: Buffer): { nonce: string; ciphertext: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    nonce: `${iv.toString('base64')}.${tag.toString('base64')}`,
    ciphertext: ct.toString('base64'),
  };
}

export function aesGcmDecrypt(key: Buffer, nonce: string, ciphertextB64: string): Buffer | null {
  try {
    const [ivB64, tagB64] = nonce.split('.');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextB64, 'base64')),
      decipher.final(),
    ]);
  } catch {
    return null;
  }
}

/** Conversation safety number: sha256 of both identity public keys. */
export function fingerprint(publicA: PublicJwk, publicB: PublicJwk): string {
  const a = canonicalPublicString(publicA);
  const b = canonicalPublicString(publicB);
  return createHash('sha256')
    .update(a < b ? `${a}|${b}` : `${b}|${a}`, 'utf8')
    .digest('hex');
}

export function groupFingerprint(hex: string): string {
  return hex.slice(0, 32).toUpperCase().match(/.{1,4}/g)!.join(' ');
}
