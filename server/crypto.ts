import crypto from 'node:crypto';

/**
 * Crypto primitives backing the app's E2EE protocol.
 *
 * Every user owns an X25519 identity keypair. When two users open a
 * conversation the two sides perform a Diffie-Hellman handshake (each side
 * generates an ephemeral X25519 keypair) and derive a per-conversation
 * session key via HKDF-SHA256. Message content is encrypted with
 * AES-256-GCM before it is stored or relayed.
 *
 * NOTE (demo transparency): the chat server acts as the handshake relay and
 * therefore participates in the key agreement, which lets this demo run fully
 * inside a browser while still showing the real end-to-end protocol shape.
 * In a hardened deployment the ephemeral private keys would never leave the
 * devices. See README "Security model".
 */

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function randomToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function randomSalt(): string {
  return crypto.randomBytes(16).toString('base64');
}

/** scrypt password hash, stored server-side for account auth. */
export function hashPassword(password: string, saltB64: string): string {
  return crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), 64).toString('base64');
}

/** Derive an AES key from the password and use it to wrap the user's private key. */
export function wrapKeyWithPassword(plaintext: Buffer, password: string): string {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return [
    salt.toString('base64'),
    iv.toString('base64'),
    ct.toString('base64'),
    cipher.getAuthTag().toString('base64'),
  ].join('.');
}

export function unwrapKeyWithPassword(payload: string, password: string): Buffer | null {
  try {
    const [saltB64, ivB64, ctB64, tagB64] = payload.split('.');
    const key = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]);
  } catch {
    return null;
  }
}

export type KeyPair = { publicKey: string; privateKey: string };

export function generateX25519Pair(): KeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
}

export function ecdh(privDerB64: string, pubDerB64: string): Buffer {
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from(privDerB64, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  const publicKey = crypto.createPublicKey({
    key: Buffer.from(pubDerB64, 'base64'),
    format: 'der',
    type: 'spki',
  });
  return crypto.diffieHellman({ privateKey, publicKey });
}

export function hkdf(secret: Buffer, saltB64: string, info: string, length = 32): Buffer {
  return Buffer.from(
    crypto.hkdfSync('sha256', secret, Buffer.from(saltB64, 'base64'), info, length)
  );
}

export function aesGcmEncrypt(key: Buffer, plaintext: Buffer): { nonce: string; ciphertext: string } {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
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
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextB64, 'base64')),
      decipher.final(),
    ]);
  } catch {
    return null;
  }
}

/** Derive the per-conversation session key from the two ephemeral keys. */
export function deriveSessionKey(sharedSecret: Buffer, saltB64: string): Buffer {
  return hkdf(sharedSecret, saltB64, 'private-messenger-session-v1', 32);
}
