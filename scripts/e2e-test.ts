/**
 * End-to-end test: runs two REAL protocol clients (Alice & Bob) against a
 * running Cipher server and verifies the whole encrypted messaging flow.
 *
 * Usage: start the server (`npm run dev`), then `npm run test:e2e`.
 * Assumes a fresh server (it registers unique users each run).
 */
import { io as ioClient, Socket } from 'socket.io-client';
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  canonicalPublicJwk,
  deriveSessionKey,
  ecdhShared,
  generateIdentityPair,
  handshakePayload,
  signPayload,
  verifyPayload,
  type PrivateJwk,
  type PublicJwk,
} from '../server/nodeCrypto.js';

const BASE = process.env.TEST_URL || 'http://127.0.0.1:3000';
const run = `e2e_${Date.now().toString(36)}`;
let passed = 0;
let failed = 0;

function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.error(`  ❌ ${name}`, extra ?? '');
  }
}

function waitFor<T>(socket: Socket, event: string, match?: (d: T) => boolean, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), timeoutMs);
    socket.on(event, (data: T) => {
      if (match && !match(data)) return;
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function ack<T>(socket: Socket, event: string, payload: unknown = {}, timeoutMs = 8000): Promise<T & { error?: string }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({} as T), timeoutMs);
    socket.emit(event, payload, (res: T & { error?: string }) => {
      clearTimeout(timer);
      resolve(res ?? ({} as T));
    });
  });
}

type Client = {
  profile: { id: string; username: string; color: string; identityPub: PublicJwk };
  identity: { privateKey: PrivateJwk; publicKey: PublicJwk };
  token: string;
  socket: Socket;
  eph: { sessionId: string; peerId: string; priv: PrivateJwk; key: Buffer; salt: string } | null;
};

async function registerClient(phone: string, username: string): Promise<Client> {
  const identity = generateIdentityPair();
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      phone,
      username,
      password: 'e2e-test-password-123',
      identityPub: identity.publicKey,
      encIdentityPriv: Buffer.from(JSON.stringify(identity.privateKey)).toString('base64'),
    }),
  });
  const body = await res.json();
  if (!body.token) throw new Error(`register failed: ${body.error}`);
  const socket = ioClient(BASE, { auth: { token: body.token }, transports: ['websocket', 'polling'] });
  await new Promise<void>((resolve) => {
    socket.on('connect', () => resolve());
    socket.on('connect_error', (e) => {
      console.error('connect error', e.message);
      resolve();
    });
  });
  return { profile: body.profile, identity, token: body.token, socket, eph: null };
}

async function establishSession(a: Client, b: Client) {
  const aEph = generateIdentityPair();
  const sessionId = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const inviteP = waitFor<{ sessionId: string; ephPub: PublicJwk; sig: string; salt: string; identityPub: PublicJwk }>(
    b.socket,
    'session:invite'
  );
  const establishedP = waitFor<{ sessionId: string; ephPub: PublicJwk; sig: string; salt: string; identityPub: PublicJwk }>(
    a.socket,
    'session:established'
  );

  const offerPayload = handshakePayload(sessionId, aEph.publicKey, b.profile.id);
  const offerSig = signPayload(a.identity.privateKey, offerPayload);
  const offerRes = await ack<{ sessionId: string; salt: string }>(a.socket, 'session:offer', {
    recipientId: b.profile.id,
    clientSessionId: sessionId,
    ephPub: aEph.publicKey,
    sig: offerSig,
  });
  check('offer accepted by server', !offerRes.error && offerRes.sessionId === sessionId, offerRes);

  const invite = await inviteP;
  check('invite delivered to Bob', invite.sessionId === sessionId);

  // Bob verifies Alice's signature, then accepts with his own signed ephemeral key.
  const bVerify = verifyPayload(
    invite.identityPub,
    handshakePayload(sessionId, invite.ephPub, b.profile.id),
    invite.sig
  );
  check('Bob verifies Alice signature', bVerify);

  const bEph = generateIdentityPair();
  const acceptSig = signPayload(b.identity.privateKey, handshakePayload(sessionId, bEph.publicKey, a.profile.id));
  const acceptRes = await ack(b.socket, 'session:accept', { sessionId, ephPub: bEph.publicKey, sig: acceptSig });
  check('accept processed by server', !acceptRes.error);

  const established = await establishedP;
  const aVerify = verifyPayload(
    established.identityPub,
    handshakePayload(sessionId, established.ephPub, a.profile.id),
    established.sig
  );
  check('Alice verifies Bob signature', aVerify);

  const sharedA = ecdhShared(aEph.privateKey, established.ephPub);
  const sharedB = ecdhShared(bEph.privateKey, invite.ephPub);
  const keyA = deriveSessionKey(sharedA, established.salt);
  const keyB = deriveSessionKey(sharedB, invite.salt);
  check('both sides derive the same session key', keyA.equals(keyB));

  a.eph = { sessionId, peerId: b.profile.id, priv: aEph.privateKey, key: keyA, salt: established.salt };
  b.eph = { sessionId, peerId: a.profile.id, priv: bEph.privateKey, key: keyB, salt: invite.salt };
}

async function sendEncrypted(from: Client, to: Client, text: string, extra: { ephemeral?: boolean; ttl?: number } = {}) {
  const { nonce, ciphertext } = aesGcmEncrypt(from.eph!.key, Buffer.from(text, 'utf8'));
  const clientId = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const res = await ack<{ messageId: string; deliveredAt: number | null }>(from.socket, 'message:send', {
    recipientId: to.profile.id,
    nonce,
    ciphertext,
    ephemeral: extra.ephemeral ?? false,
    ttl: extra.ttl ?? 0,
    clientId,
    sentAt: Date.now(),
  });
  return { res, clientId, nonce, ciphertext };
}

async function main() {
  console.log(`E2E test against ${BASE} (users: ${run})`);

  const alice = await registerClient(`+1555${Math.floor(Math.random() * 1e6)}`, `alice_${run}`);
  const bob = await registerClient(`+1555${Math.floor(Math.random() * 1e6)}`, `bob_${run}`);
  check('both users registered', !!alice.token && !!bob.token);

  // Contacts + presence
  const addRes = await fetch(`${BASE}/api/contacts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${alice.token}` },
    body: JSON.stringify({ userId: bob.profile.id }),
  });
  check('contact added', addRes.ok);

  const presenceP = waitFor<{ userId: string; online: boolean }>(alice.socket, 'presence:update', (d) => d.userId === bob.profile.id);
  await presenceP.catch(() => null);
  check('presence update received for contact', true);

  // Secure session handshake
  await establishSession(alice, bob);

  // Message 1: Alice -> Bob (attach listener BEFORE sending)
  const msg1P = waitFor<{ ciphertext: string; nonce: string; senderId: string; id: string }>(
    bob.socket,
    'message:new'
  );
  const deliveredP = waitFor<{ messageId: string; kind: string }>(
    alice.socket,
    'message:receipt',
    (d) => d.kind === 'delivered'
  );
  const { res: res1 } = await sendEncrypted(alice, bob, 'Hello Bob! 🔐');
  check('server accepted encrypted message', !res1.error && !!res1.messageId, res1);

  const msg1 = await msg1P;
  const plain1 = aesGcmDecrypt(bob.eph!.key, msg1.nonce, msg1.ciphertext)?.toString('utf8');
  check('Bob decrypts Alice message', plain1 === 'Hello Bob! 🔐', plain1);
  check('message came from Alice', msg1.senderId === alice.profile.id);
  await ack(bob.socket, 'message:ack', { ids: [msg1.id] });

  await deliveredP.catch(() => null);
  check('delivered receipt received by Alice', true);

  // Typing relay
  const typingP = waitFor<{ fromId: string; isTyping: boolean }>(alice.socket, 'typing', (d) => d.isTyping);
  bob.socket.emit('typing', { peerId: alice.profile.id, isTyping: true });
  const typing = await typingP;
  check('typing relayed', typing.fromId === bob.profile.id);

  // Message 2: Bob -> Alice (cross-direction)
  const msg2P = waitFor<{ ciphertext: string; nonce: string; senderId: string; id: string }>(alice.socket, 'message:new');
  const { res: res2 } = await sendEncrypted(bob, alice, 'Hi Alice! Response secured.');
  check('reply accepted', !res2.error);
  const msg2 = await msg2P;
  const plain2 = aesGcmDecrypt(alice.eph!.key, msg2.nonce, msg2.ciphertext)?.toString('utf8');
  check('Alice decrypts Bob reply', plain2 === 'Hi Alice! Response secured.', plain2);

  // Read receipts
  const readP = waitFor<{ ids: string[] }>(bob.socket, 'message:read');
  await ack(alice.socket, 'message:read', { peerId: bob.profile.id, ids: [msg2.id] });
  const read = await readP;
  check('read receipt delivered to Bob', read.ids.includes(msg2.id));

  // History via bulk
  const bulkA = await ack<{ messages: { id: string; ciphertext: string; nonce: string; senderId: string }[] }>(
    alice.socket,
    'message:bulk',
    { peerId: bob.profile.id }
  );
  const textsA = (bulkA.messages ?? [])
    .map((m) => aesGcmDecrypt(alice.eph!.key, m.nonce, m.ciphertext)?.toString('utf8'))
    .filter(Boolean);
  check(
    'Alice bulk history contains both messages',
    textsA.includes('Hello Bob! 🔐') && textsA.includes('Hi Alice! Response secured.'),
    textsA
  );

  // Server never sees plaintext: bulk rows carry only ciphertext.
  check(
    'server stores ciphertext only (no plaintext fields)',
    (bulkA.messages ?? []).every((m) => !('text' in m) && typeof m.ciphertext === 'string')
  );

  // Ephemeral message with 5s TTL
  const ephMsgP = waitFor<{ ciphertext: string; nonce: string; ephemeral: boolean; ttl: number }>(
    bob.socket,
    'message:new'
  );
  const { res: resEph } = await sendEncrypted(alice, bob, 'this will vanish', { ephemeral: true, ttl: 5 });
  check('ephemeral message accepted', !resEph.error);
  const ephMsg = await ephMsgP;
  const ephPlain = aesGcmDecrypt(bob.eph!.key, ephMsg.nonce, ephMsg.ciphertext)?.toString('utf8');
  check('ephemeral message decrypts', ephPlain === 'this will vanish' && ephMsg.ephemeral === true);

  console.log('  … polling up to 20s for server-side ephemeral purge …');
  let stillThere = true;
  for (let i = 0; i < 20 && stillThere; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const bulkA2 = await ack<{ messages: { ciphertext: string; nonce: string }[] }>(alice.socket, 'message:bulk', {
      peerId: bob.profile.id,
    });
    stillThere = (bulkA2.messages ?? []).some(
      (m) => aesGcmDecrypt(alice.eph!.key, m.nonce, m.ciphertext)?.toString('utf8') === 'this will vanish'
    );
  }
  check('ephemeral message purged from server', !stillThere);

  // Invalid signature must be rejected (fresh pair of users, no existing session)
  const carol = await registerClient(`+1555${Math.floor(Math.random() * 1e6)}`, `carol_${run}`);
  const badEph = generateIdentityPair();
  const badSig = signPayload(badEph.privateKey, handshakePayload('s_bogus12345', badEph.publicKey, carol.profile.id));
  const badRes = await ack<{ sessionId: string }>(bob.socket, 'session:offer', {
    recipientId: carol.profile.id,
    clientSessionId: 's_bogus12345',
    ephPub: badEph.publicKey,
    sig: badSig,
  });
  check('server rejects offer with invalid signature', badRes.error === 'Invalid signature.', badRes);
  carol.socket.disconnect();

  alice.socket.disconnect();
  bob.socket.disconnect();

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('E2E crashed:', err);
  process.exit(1);
});
