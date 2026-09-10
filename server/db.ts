import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), '.data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
const DB_PATH = path.join(DATA_DIR, 'messenger.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  identity_pub TEXT NOT NULL,
  enc_identity_priv TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  nonce TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  delivered_at INTEGER,
  read_at INTEGER,
  ephemeral INTEGER NOT NULL DEFAULT 0,
  ttl INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_a TEXT NOT NULL,
  user_b TEXT NOT NULL,
  a_eph_pub TEXT NOT NULL,
  b_eph_pub TEXT,
  a_sig TEXT NOT NULL,
  b_sig TEXT,
  salt TEXT NOT NULL,
  established INTEGER NOT NULL DEFAULT 0,
  accepted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(user_a, user_b)
);

CREATE TABLE IF NOT EXISTS contacts (
  owner_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, contact_id)
);

CREATE TABLE IF NOT EXISTS presence (
  user_id TEXT PRIMARY KEY,
  connected INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_convo ON messages(sender_id, recipient_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_id, created_at);
CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_id);
`);

// Wipe ephemeral messages once their TTL has elapsed (5s grace window).
export function purgeEphemeral() {
  const cutoff = Date.now() - 5000;
  db.prepare('DELETE FROM messages WHERE ephemeral = 1 AND (created_at + ttl * 1000) < ?').run(cutoff);
}
setInterval(purgeEphemeral, 5_000);

export type UserRow = {
  id: string;
  phone: string;
  username: string;
  username_lower: string;
  color: string;
  pw_salt: string;
  pw_hash: string;
  identity_pub: string;
  enc_identity_priv: string;
  created_at: number;
};

export type SessionRow = {
  id: string;
  user_a: string;
  user_b: string;
  a_eph_pub: string;
  b_eph_pub: string | null;
  a_sig: string;
  b_sig: string | null;
  salt: string;
  established: number;
  accepted: number;
  created_at: number;
};

export type MessageRow = {
  id: string;
  sender_id: string;
  recipient_id: string;
  ciphertext: string;
  nonce: string;
  sent_at: number;
  delivered_at: number | null;
  read_at: number | null;
  ephemeral: number;
  ttl: number;
  created_at: number;
};
