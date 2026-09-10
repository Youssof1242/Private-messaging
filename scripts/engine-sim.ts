/**
 * Drives the REAL browser engine (src/lib/engine.ts — WebCrypto + socket.io)
 * inside Node against a raw Node-protocol peer, simulating what happens in
 * the browser end to end: register → add contact → send (auto handshake) →
 * receive/decrypt → read receipts → ephemeral purge.
 */

// Minimal browser shims for Node.
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: (i: number) => [...mem.keys()][i] ?? null,
  get length() {
    return mem.size;
  },
} as Storage;
(globalThis as unknown as { document: { visibilityState: string } }).document = { visibilityState: 'visible' };

import { io as ioClient } from 'socket.io-client';
import { MessengerEngine } from '../src/lib/engine.js';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  deriveSessionKey,
  ecdhShared,
  generateIdentityPair,
  handshakePayload,
  signPayload,
  verifyPayload,
  type PrivateJwk,
  type PublicJwk,
} from '../server/nodeCrypto.js';

const BASE = 'http://127.0.0.1:3000';
const run = `sim_${Date.now().toString(36)}`;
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn: () => boolean, timeoutMs = 15000, what = 'condition'): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await sleep(60);
  }
  throw new Error(`timeout waiting for ${what}`);
}

type Peer = {
  id: string;
  username: string;
  identityPub: PublicJwk;
  identityPriv: PrivateJwk;
  session: { sessionId: string; key: Buffer; salt: string } | null;
  socket: ReturnType<typeof ioClient>;
  events: { event: string; data: unknown }[];
};

async function makePeer(phone: string, username: string): Promise<Peer> {
  const identity = generateIdentityPair();
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      phone,
      username,
      password: 'sim-test-password-123',
      identityPub: identity.publicKey,
      encIdentityPriv: Buffer.from(JSON.stringify(identity.privateKey)).toString('base64'),
    }),
  });
  const body = await res.json();
  const socket = ioClient(BASE, { auth: { token: body.token }, transports: ['websocket', 'polling'] });
  const peer: Peer = {
    id: body.profile.id,
    username,
    identityPub: identity.publicKey,
    identityPriv: identity.privateKey,
    session: null,
    socket,
    events: [],
  };
  socket.onAny((event, data) => peer.events.push({ event, data }));
  await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
  return peer;
}

function popEvent<T>(peer: Peer, event: string, match?: (d: T) => boolean): T | null {
  const idx = peer.events.findIndex((e) => e.event === event && (!match || match(e.data as T)));
  if (idx === -1) return null;
  return peer.events.splice(idx, 1)[0].data as T;
}

async function main() {
  console.log(`Engine simulation against ${BASE}`);

  const engine = new MessengerEngine(BASE);
  const err = await engine.register(`+1555${Math.floor(Math.random() * 1e6)}`, `eng_${run}`, 'sim-test-password-123');
  check('engine registers', err === null && engine.getSnapshot().status === 'ready', err);

  const peer = await makePeer(`+1555${Math.floor(Math.random() * 1e6)}`, `peer_${run}`);

  await engine.addContact(peer.id, peer.username, '#10b981');
  await sleep(300); // let socket events settle

  // 1. First message triggers the full handshake automatically.
  const sendP = engine.sendMessage(peer.id, 'Hello from the browser engine 👋');

  // Peer waits for the invite.
  await waitUntil(() => peer.events.some((e) => e.event === 'session:invite'), 10000, 'session:invite');
  const invite = popEvent<{ sessionId: string; ephPub: PublicJwk; sig: string; salt: string; identityPub: PublicJwk }>(
    peer,
    'session:invite'
  )!;
  const inviteOk = verifyPayload(
    invite.identityPub,
    handshakePayload(invite.sessionId, invite.ephPub, peer.id),
    invite.sig
  );
  check('peer verifies engine signature on invite', inviteOk);

  const eph = generateIdentityPair();
  const acceptSig = signPayload(peer.identityPriv, handshakePayload(invite.sessionId, eph.publicKey, engine.getSnapshot().profile!.id));
  peer.socket.emit('session:accept', { sessionId: invite.sessionId, ephPub: eph.publicKey, sig: acceptSig }, () => {});
  const shared = ecdhShared(eph.privateKey, invite.ephPub);
  peer.session = { sessionId: invite.sessionId, key: deriveSessionKey(shared, invite.salt), salt: invite.salt };

  // Engine should establish, flush the queued message and deliver it encrypted.
  await waitUntil(
    () =>
      engine.getSnapshot().conversations[peer.id]?.sessionEstablished &&
      engine.getSnapshot().conversations[peer.id]?.messages.some(
        (m) => m.status === 'sent' || m.status === 'delivered'
      ),
    15000,
    'engine session + send'
  );
  const conv = engine.getSnapshot().conversations[peer.id];
  check('engine established secure session', conv.sessionEstablished);
  check('engine message sent', conv.messages.some((m) => m.text === 'Hello from the browser engine 👋'));

  // Peer receives and decrypts.
  const msgEvent = popEvent<{ ciphertext: string; nonce: string; id: string }>(peer, 'message:new');
  const peerPlain = msgEvent
    ? aesGcmDecrypt(peer.session!.key, msgEvent.nonce, msgEvent.ciphertext)?.toString('utf8')
    : null;
  check('peer decrypts engine message', peerPlain === 'Hello from the browser engine 👋', peerPlain);
  if (msgEvent) peer.socket.emit('message:ack', { ids: [msgEvent.id] }, () => {});

  await sendP;

  // 2. Peer replies — engine decrypts via WebCrypto.
  const reply = aesGcmEncrypt(peer.session!.key, Buffer.from('Reply from the raw peer 🔑', 'utf8'));
  peer.socket.emit(
    'message:send',
    {
      recipientId: engine.getSnapshot().profile!.id,
      nonce: reply.nonce,
      ciphertext: reply.ciphertext,
      clientId: `p_${Date.now()}`,
      sentAt: Date.now(),
    },
    () => {}
  );
  await waitUntil(
    () =>
      engine
        .getSnapshot()
        .conversations[peer.id]?.messages.some((m) => m.text === 'Reply from the raw peer 🔑'),
    10000,
    'engine decrypted reply'
  );
  check('engine decrypts peer reply', true);

  // 3. Read receipts: engine marks the conversation read, peer gets message:read.
  engine.openConversation(peer.id);
  await sleep(400);
  const readEvent = popEvent<{ ids: string[] }>(peer, 'message:read');
  check('peer receives read receipt', !!readEvent && readEvent.ids.length >= 1, readEvent);

  // 4. Ephemeral message: engine sends with TTL, both purge.
  engine.setTtl(peer.id, 5);
  void engine.sendMessage(peer.id, 'gone in five seconds');
  await waitUntil(
    () => engine.getSnapshot().conversations[peer.id]?.messages.some((m) => m.text === 'gone in five seconds' && m.status !== 'sending'),
    10000,
    'ephemeral send'
  );
  const ephEvent = popEvent<{ ephemeral: boolean; ttl: number; ciphertext: string; nonce: string }>(
    peer,
    'message:new'
  );
  const ephPlain = ephEvent ? aesGcmDecrypt(peer.session!.key, ephEvent.nonce, ephEvent.ciphertext)?.toString('utf8') : null;
  check('peer receives ephemeral message', ephPlain === 'gone in five seconds' && ephEvent?.ephemeral === true, ephEvent);

  console.log('  … waiting 12s for client+server ephemeral purge …');
  await sleep(12000);
  check(
    'engine purged ephemeral message locally',
    !engine.getSnapshot().conversations[peer.id].messages.some((m) => m.text === 'gone in five seconds')
  );
  let serverPurged = false;
  for (let i = 0; i < 15 && !serverPurged; i++) {
    await engine.refreshConversation(peer.id);
    serverPurged = !engine.getSnapshot().conversations[peer.id].messages.some((m) => m.text === 'gone in five seconds');
    if (!serverPurged) await sleep(1000);
  }
  check('server purge reflected after bulk refresh', serverPurged);

  // 5. Unread counting for an incoming message.
  engine.closeConversation();
  const bump = aesGcmEncrypt(peer.session!.key, Buffer.from('unread bump', 'utf8'));
  peer.socket.emit(
    'message:send',
    {
      recipientId: engine.getSnapshot().profile!.id,
      nonce: bump.nonce,
      ciphertext: bump.ciphertext,
      clientId: `p_${Date.now()}`,
      sentAt: Date.now(),
    },
    () => {}
  );
  await waitUntil(() => engine.getChatRows().find((r) => r.peerId === peer.id)?.unread === 1, 10000, 'unread bump');
  check('unread count increments for incoming message', true);
  engine.openConversation(peer.id);
  await sleep(300);
  check('unread clears after opening conversation', engine.getChatRows().find((r) => r.peerId === peer.id)?.unread === 0);

  // 6. Lock / unlock roundtrip
  engine.lock();
  check('lock clears identity key', engine.getSnapshot().status === 'locked');
  const unlockErr = await engine.unlock('sim-test-password-123');
  check('unlock with password works', unlockErr === null && engine.getSnapshot().status === 'ready', unlockErr);

  peer.socket.disconnect();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Engine sim crashed:', err);
  process.exit(1);
});
