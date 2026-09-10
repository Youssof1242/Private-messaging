import { io as ioClient } from 'socket.io-client';
import fs from 'fs';
import path from 'path';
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
} from './nodeCrypto.js';

/**
 * "Nova" — a demo bot that speaks the exact same E2EE protocol as the app.
 * It is a real registered user with its own identity keys, runs the same
 * handshake/encryption flow, and auto-replies so the app can be tested
 * without a second human.
 */

const BOT_PHONE = process.env.BOT_PHONE || '+155500004242';
const BOT_USERNAME = process.env.BOT_USERNAME || 'nova';
const BOT_PASSWORD = process.env.BOT_PASSWORD || 'nova-demo-bot-pass-2026';

type BotState = {
  ephKeys: Record<string, { sessionId: string; peerId: string; priv: PrivateJwk; key: string }>;
  replied: string[];
};

const STATE_PATH = path.join(process.env.DATA_DIR || path.join(process.cwd(), '.data'), 'bot-state.json');

function loadState(): BotState {
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) as BotState;
  } catch {
    return { ephKeys: {}, replied: [] };
  }
}

function saveState(state: BotState) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

const REPLIES = [
  'Hey! Nova here — I got your message. 🔐',
  'That is interesting! Tell me more?',
  'Roger that. Securely received. ✅',
  'Ha! Good one. Want me to keep a secret? 🤫',
  'I am a bot, but even I use end-to-end encryption.',
  'Message decrypted successfully on my side. Nice keys. 🔑',
  'Copy that. Over and out… or keep chatting?',
  'You can try the "disappearing messages" toggle on me!',
];

export async function startDemoBot(port: number) {
  const state = loadState();
  const base = `http://127.0.0.1:${port}`;

  let token: string;
  let botId: string;
  let username: string;
  let color: string;
  let identity: { privateKey: PrivateJwk; publicKey: PublicJwk };

  // Try to log in; if the account doesn't exist yet, create it with fresh keys.
  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone: BOT_PHONE, password: BOT_PASSWORD }),
  }).catch(() => null);
  const loginBody = loginRes ? await loginRes.json() : null;

  if (loginBody?.token) {
    token = loginBody.token;
    botId = loginBody.profile.id;
    username = loginBody.profile.username;
    color = loginBody.profile.color;
    identity = {
      publicKey: loginBody.profile.identityPub,
      privateKey: JSON.parse(Buffer.from(loginBody.profile.encIdentityPriv, 'base64').toString('utf8')),
    };
    console.log('[bot] logged in');
  } else {
    identity = generateIdentityPair();
    const regRes = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        phone: BOT_PHONE,
        username: BOT_USERNAME,
        password: BOT_PASSWORD,
        identityPub: identity.publicKey,
        encIdentityPriv: Buffer.from(JSON.stringify(identity.privateKey)).toString('base64'),
      }),
    });
    const regBody = await regRes.json();
    if (!regBody.token) {
      console.error('[bot] registration failed:', regBody.error);
      return;
    }
    token = regBody.token;
    botId = regBody.profile.id;
    username = regBody.profile.username;
    color = regBody.profile.color;
    console.log('[bot] registered fresh account');
  }

  const socket = ioClient(base, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
  });

  const deriveKey = (sessionId: string, peerEphPub: PublicJwk, salt: string): string | null => {
    const entry = state.ephKeys[sessionId];
    if (!entry) return null;
    try {
      const shared = ecdhShared(entry.priv, peerEphPub);
      return deriveSessionKey(shared, salt).toString('base64');
    } catch {
      return null;
    }
  };

  const sendMessage = (recipientId: string, sessionId: string, text: string) => {
    const entry = state.ephKeys[sessionId];
    if (!entry) return;
    const { nonce, ciphertext } = aesGcmEncrypt(Buffer.from(entry.key, 'base64'), Buffer.from(text, 'utf8'));
    socket.emit('message:send', {
      recipientId,
      nonce,
      ciphertext,
      ephemeral: false,
      clientId: `b_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      sentAt: Date.now(),
    });
  };

  type Invite = {
    sessionId: string;
    fromId: string;
    fromUsername: string;
    fromColor: string;
    identityPub: PublicJwk;
    ephPub: PublicJwk;
    sig: string;
    salt: string;
  };

  const handleInvite = (invite: Invite) => {
    // Verify the inviter's signature with their published identity key.
    const payload = handshakePayload(invite.sessionId, invite.ephPub, botId);
    if (!verifyPayload(invite.identityPub, payload, invite.sig)) {
      console.error('[bot] rejected invite with invalid signature');
      return;
    }
    const myEph = generateIdentityPair();
    const acceptPayload = handshakePayload(invite.sessionId, myEph.publicKey, invite.fromId);
    const sig = signPayload(identity.privateKey, acceptPayload);
    socket.emit('session:accept', { sessionId: invite.sessionId, ephPub: myEph.publicKey, sig });
    state.ephKeys[invite.sessionId] = {
      sessionId: invite.sessionId,
      peerId: invite.fromId,
      priv: myEph.privateKey,
      key: deriveSessionKey(ecdhShared(myEph.privateKey, invite.ephPub), invite.salt)!.toString('base64'),
    };
    saveState(state);
    console.log(`[bot] accepted secure session with ${invite.fromUsername}`);
  };

  socket.on('connect', () => {
    console.log(`[bot] ${username} online (id ${botId})`);
    socket.emit('session:list', {}, (res: { sessions: { sessionId: string; peerEphPub: string; salt: string }[] }) => {
      for (const s of res.sessions ?? []) {
        const entry = state.ephKeys[s.sessionId];
        if (!entry) continue; // bot restarted with no key — peer must re-offer
        const key = deriveKey(s.sessionId, JSON.parse(s.peerEphPub), s.salt);
        if (key) entry.key = key;
      }
      saveState(state);
    });
  });

  socket.on('session:invite', handleInvite);

  socket.on('message:new', (msg: {
    id: string;
    senderId: string;
    recipientId: string;
    ciphertext: string;
    nonce: string;
    ephemeral?: boolean;
  }) => {
    if (msg.recipientId !== botId) return;
    socket.emit('message:ack', { ids: [msg.id] });
    socket.emit('message:read', { peerId: msg.senderId, ids: [msg.id] });

    socket.emit('session:list', {}, (res: { sessions: { sessionId: string; peerId: string }[] }) => {
      const session = (res.sessions ?? []).find((s) => s.peerId === msg.senderId);
      if (!session) {
        console.error(`[bot] no session found for ${msg.senderId}; have:`, (res.sessions ?? []).map((s) => s.peerId));
        return;
      }
      const entry = state.ephKeys[session.sessionId];
      if (!entry) {
        console.error(`[bot] no eph key for session ${session.sessionId}`);
        return;
      }
      const plain = aesGcmDecrypt(Buffer.from(entry.key, 'base64'), msg.nonce, msg.ciphertext);
      if (!plain) {
        console.error('[bot] decrypt failed for message', msg.id);
        return;
      }
      const text = plain.toString('utf8');
      console.log(`[bot] message from ${msg.senderId}: ${text.slice(0, 80)}`);

      if (state.replied.includes(msg.id)) return;
      state.replied.push(msg.id);
      if (state.replied.length > 500) state.replied = state.replied.slice(-500);
      saveState(state);

      if (msg.ephemeral) return; // never reply to disappearing messages

      const reply = REPLIES[Math.floor(Math.random() * REPLIES.length)];
      setTimeout(() => {
        socket.emit('typing', { peerId: msg.senderId, isTyping: true });
        setTimeout(() => {
          socket.emit('typing', { peerId: msg.senderId, isTyping: false });
          sendMessage(msg.senderId, session.sessionId, reply);
        }, 700 + Math.random() * 800);
      }, 500);
    });
  });

  socket.on('session:reset', (data: { withId: string }) => {
    for (const [id, entry] of Object.entries(state.ephKeys)) {
      if (entry.peerId === data.withId) delete state.ephKeys[id];
    }
    saveState(state);
  });

  socket.on('disconnect', (reason) => console.log(`[bot] offline: ${reason}`));
}
