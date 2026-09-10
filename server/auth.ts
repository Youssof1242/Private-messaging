import { timingSafeEqual } from 'node:crypto';
import { db } from './db.js';
import { hashPassword, randomSalt, randomToken, sha256Hex, unwrapKeyWithPassword, wrapKeyWithPassword } from './crypto.js';
import { canonicalPublicJwk, verifyPayload, type PublicJwk } from './nodeCrypto.js';

export type Profile = {
  id: string;
  phone: string;
  username: string;
  color: string;
  identityPub: PublicJwk;
  createdAt: number;
};

export type ProfileWithWrapped = Profile & { encIdentityPriv: string };

const COLORS = ['#10b981', '#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444', '#14b8a6', '#ec4899', '#6366f1'];

export function toProfile(row: {
  id: string;
  phone: string;
  username: string;
  color: string;
  identity_pub: string;
  created_at: number;
}): Profile {
  return {
    id: row.id,
    phone: row.phone,
    username: row.username,
    color: row.color,
    identityPub: JSON.parse(row.identity_pub),
    createdAt: row.created_at,
  };
}

export function normalizePhone(phone: string): string {
  return phone.replace(/[\s\-().]/g, '');
}

export function normalizeUsername(username: string): string {
  return username.trim();
}

export function validatePhone(phone: string): boolean {
  // E.164-ish: optional +, digits only, 7-15 digits.
  return /^\+?\d{7,15}$/.test(phone);
}

export function validateUsername(username: string): boolean {
  return /^[A-Za-z0-9_]{3,20}$/.test(username);
}

export function validatePassword(password: string): boolean {
  return password.length >= 8 && password.length <= 200;
}

export function usernameTaken(username: string): boolean {
  const row = db.prepare('SELECT id FROM users WHERE username_lower = ?').get(username.toLowerCase());
  return !!row;
}

export function phoneTaken(phone: string): boolean {
  const row = db.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
  return !!row;
}

export type RegisterInput = {
  phone: string;
  username: string;
  password: string;
  identityPub: PublicJwk;
  encIdentityPriv: string;
};

export function registerUser(input: RegisterInput): { ok: boolean; error?: string; token?: string; profile?: Profile } {
  const phone = normalizePhone(input.phone);
  const username = normalizeUsername(input.username);
  if (!validatePhone(phone)) return { ok: false, error: 'Phone must be a valid number (7-15 digits, optional +).' };
  if (!validateUsername(username)) return { ok: false, error: 'Username must be 3-20 characters: letters, numbers, underscore.' };
  if (!validatePassword(input.password)) return { ok: false, error: 'Password must be at least 8 characters.' };
  if (usernameTaken(username)) return { ok: false, error: 'Username is already taken.' };
  if (phoneTaken(phone)) return { ok: false, error: 'Phone number is already registered. Try logging in.' };

  const pub = canonicalPublicJwk(input.identityPub);
  if (!pub.x || !pub.y) return { ok: false, error: 'Invalid identity key.' };

  const id = `u_${randomToken(12)}`;
  const pwSalt = randomSalt();
  const pwHash = hashPassword(input.password, pwSalt);
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  const now = Date.now();

  db.prepare(
    `INSERT INTO users (id, phone, username, username_lower, color, pw_salt, pw_hash, identity_pub, enc_identity_priv, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, phone, username, username.toLowerCase(), color, pwSalt, pwHash, JSON.stringify(pub), input.encIdentityPriv, now);

  const token = issueToken(id);
  const profile = toProfile({ id, phone, username, color, identity_pub: JSON.stringify(pub), created_at: now });
  return { ok: true, token, profile };
}

export function loginUser(input: { phone: string; password: string }): {
  ok: boolean;
  error?: string;
  token?: string;
  profile?: ProfileWithWrapped;
} {
  const phone = normalizePhone(input.phone);
  const row = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone) as
    | { id: string; phone: string; username: string; color: string; identity_pub: string; pw_salt: string; pw_hash: string; enc_identity_priv: string; created_at: number }
    | undefined;
  if (!row) return { ok: false, error: 'No account found for this phone number.' };
  const hash = hashPassword(input.password, row.pw_salt);
  if (!timingSafeEqualStr(hash, row.pw_hash)) return { ok: false, error: 'Incorrect password.' };
  const token = issueToken(row.id);
  return {
    ok: true,
    token,
    profile: { ...toProfile(row), encIdentityPriv: row.enc_identity_priv },
  };
}

export function getUserByToken(token: string): Profile | null {
  const row = db.prepare('SELECT user_id FROM auth_tokens WHERE token = ?').get(token) as { user_id: string } | undefined;
  if (!row) return null;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id) as
    | { id: string; phone: string; username: string; color: string; identity_pub: string; created_at: number }
    | undefined;
  return user ? toProfile(user) : null;
}

export function getPublicProfile(userId: string): Profile | null {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | { id: string; phone: string; username: string; color: string; identity_pub: string; created_at: number }
    | undefined;
  return user ? toProfile(user) : null;
}

function issueToken(userId: string): string {
  const token = randomToken(32);
  db.prepare('INSERT INTO auth_tokens (token, user_id, created_at) VALUES (?, ?, ?)').run(token, userId, Date.now());
  return token;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'base64');
  const bb = Buffer.from(b, 'base64');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** Verify an ECDSA handshake signature against a user's published identity key. */
export function verifyUserSignature(userId: string, payload: string, signatureB64: string): boolean {
  const row = db.prepare('SELECT identity_pub FROM users WHERE id = ?').get(userId) as { identity_pub: string } | undefined;
  if (!row) return false;
  try {
    return verifyPayload(JSON.parse(row.identity_pub), payload, signatureB64);
  } catch {
    return false;
  }
}

/** Server-side sanity check that a wrapped private key actually unwraps with the password. */
export function checkWrappedKey(password: string, encPriv: string): boolean {
  return unwrapKeyWithPassword(encPriv, password) !== null;
}

export { sha256Hex, wrapKeyWithPassword };
