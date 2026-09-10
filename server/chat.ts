import { db } from './db.js';
import { randomSalt, randomToken } from './crypto.js';
import { handshakePayload, verifyPayload } from './nodeCrypto.js';
import type { Server, Socket } from 'socket.io';
import type { Profile } from './auth.js';

type SessionForPeer = {
  sessionId: string;
  peerId: string;
  peerUsername: string;
  peerColor: string;
  peerIdentityPub: { x: string; y: string };
  peerEphPub: string; // the OTHER side's ephemeral public key
  peerSig: string; // the OTHER side's signature over their ephemeral key
  salt: string;
  established: boolean;
  myRole: 'a' | 'b';
};

export function getUserPresence(userId: string): { online: boolean; lastSeen: number } {
  const row = db.prepare('SELECT connected, last_seen FROM presence WHERE user_id = ?').get(userId) as
    | { connected: number; last_seen: number }
    | undefined;
  if (!row) return { online: false, lastSeen: 0 };
  return { online: row.connected > 0, lastSeen: row.last_seen };
}

function emitPresence(io: Server, userId: string) {
  const { online, lastSeen } = getUserPresence(userId);
  const watchers = db
    .prepare('SELECT owner_id FROM contacts WHERE contact_id = ?')
    .all(userId) as { owner_id: string }[];
  for (const w of watchers) {
    io.to(`u:${w.owner_id}`).emit('presence:update', { userId, online, lastSeen });
  }
}

function getSessionsForUser(userId: string): SessionForPeer[] {
  const rows = db
    .prepare(
      `SELECT s.*,
              CASE WHEN s.user_a = ? THEN u2.id ELSE u1.id END AS peer_id,
              CASE WHEN s.user_a = ? THEN u2.username ELSE u1.username END AS peer_username,
              CASE WHEN s.user_a = ? THEN u2.color ELSE u1.color END AS peer_color,
              CASE WHEN s.user_a = ? THEN u2.identity_pub ELSE u1.identity_pub END AS peer_identity_pub
       FROM sessions s
       JOIN users u1 ON u1.id = s.user_a
       JOIN users u2 ON u2.id = s.user_b
       WHERE s.user_a = ? OR s.user_b = ?`
    )
    .all(userId, userId, userId, userId, userId, userId) as {
    id: string;
    user_a: string;
    user_b: string;
    a_eph_pub: string;
    b_eph_pub: string | null;
    a_sig: string;
    b_sig: string | null;
    salt: string;
    established: number;
    peer_id: string;
    peer_username: string;
    peer_color: string;
    peer_identity_pub: string;
  }[];

  return rows
    .filter((r) => (r.user_a === userId ? r.b_eph_pub : r.a_eph_pub))
    .map((r) => {
      const myRole = r.user_a === userId ? 'a' : 'b';
      return {
        sessionId: r.id,
        peerId: r.peer_id,
        peerUsername: r.peer_username,
        peerColor: r.peer_color,
        peerIdentityPub: JSON.parse(r.peer_identity_pub),
        peerEphPub: myRole === 'a' ? (r.b_eph_pub as string) : r.a_eph_pub,
        peerSig: myRole === 'a' ? (r.b_sig as string) : r.a_sig,
        salt: r.salt,
        established: r.established === 1,
        myRole,
      };
    });
}

export function registerChatHandlers(io: Server, socket: Socket, profile: Profile) {
  const me = profile.id;
  socket.join(`u:${me}`);

  db.prepare(
    `INSERT INTO presence (user_id, connected, last_seen) VALUES (?, 1, ?)
     ON CONFLICT(user_id) DO UPDATE SET connected = connected + 1, last_seen = ?`
  ).run(me, Date.now(), Date.now());
  emitPresence(io, me);

  socket.on('disconnect', () => {
    const row = db.prepare('SELECT connected FROM presence WHERE user_id = ?').get(me) as
      | { connected: number }
      | undefined;
    if (row && row.connected > 0) {
      db.prepare(
        'UPDATE presence SET connected = connected - 1, last_seen = ? WHERE user_id = ?'
      ).run(Date.now(), me);
    }
    emitPresence(io, me);
  });

  // ---------- Secure session handshake ----------

  socket.on(
    'session:offer',
    (
      data: {
        recipientId: string;
        clientSessionId?: string;
        ephPub: { x: string; y: string };
        sig: string;
      },
      cb
    ) => {
      const respond = (err?: string, payload?: Record<string, unknown>) => cb?.({ error: err, ...(payload ?? {}) });
      if (!data?.recipientId || !data?.ephPub?.x || !data?.sig) return respond('Malformed offer.');

      const recipient = db.prepare('SELECT id FROM users WHERE id = ?').get(data.recipientId);
      if (!recipient) return respond('Recipient not found.');

      // The client generates the session id so it can sign the handshake payload
      // before the session exists server-side.
      const clientSessionId =
        typeof data.clientSessionId === 'string' && /^s_[A-Za-z0-9_-]{4,40}$/.test(data.clientSessionId)
          ? data.clientSessionId
          : null;

      const existing = db
        .prepare('SELECT * FROM sessions WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)')
        .get(me, data.recipientId, data.recipientId, me) as
        | { id: string; user_a: string; user_b: string; established: number }
        | undefined;

      if (existing) {
        if (existing.established === 1) return respond('SESSION_EXISTS', { sessionId: existing.id });
        if (existing.user_a === data.recipientId) {
          // They already offered us; the client should accept instead.
          return respond('PENDING_REVERSE', { sessionId: existing.id });
        }
        // Stale pending offer of ours — replace it with this fresh one.
        db.prepare('DELETE FROM sessions WHERE id = ?').run(existing.id);
      }

      const sessionId = clientSessionId ?? `s_${randomToken(10)}`;
      if (db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId)) {
        return respond('Session id collision, please retry.');
      }
      const salt = randomSalt();
      const payload = handshakePayload(sessionId, data.ephPub, data.recipientId);
      if (!verifyUserSig(me, payload, data.sig)) return respond('Invalid signature.');

      db.prepare(
        `INSERT INTO sessions (id, user_a, user_b, a_eph_pub, b_eph_pub, a_sig, b_sig, salt, established, accepted, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, NULL, ?, 0, 0, ?)`
      ).run(sessionId, me, data.recipientId, JSON.stringify(data.ephPub), data.sig, salt, Date.now());

      io.to(`u:${data.recipientId}`).emit('session:invite', {
        sessionId,
        fromId: me,
        fromUsername: profile.username,
        fromColor: profile.color,
        identityPub: profile.identityPub,
        ephPub: data.ephPub,
        sig: data.sig,
        salt,
        sentAt: Date.now(),
      });
      respond(undefined, { sessionId, salt });
    }
  );

  socket.on('session:accept', (data: { sessionId: string; ephPub: { x: string; y: string }; sig: string }, cb) => {
    const respond = (err?: string, payload?: Record<string, unknown>) => cb?.({ error: err, ...(payload ?? {}) });
    if (!data?.sessionId || !data?.ephPub?.x || !data?.sig) return respond('Malformed accept.');

    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(data.sessionId) as
      | { id: string; user_a: string; user_b: string; salt: string; established: number }
      | undefined;
    if (!session || session.user_b !== me) return respond('Session not found.');
    if (session.established === 1) return respond(undefined, { sessionId: session.id, already: true });

    // The accepter signs (sessionId, their ephPub, the OFFERER's id).
    const payload = handshakePayload(session.id, data.ephPub, session.user_a);
    if (!verifyUserSig(me, payload, data.sig)) return respond('Invalid signature.');

    db.prepare('UPDATE sessions SET b_eph_pub = ?, b_sig = ?, established = 1, accepted = 1 WHERE id = ?').run(
      JSON.stringify(data.ephPub),
      data.sig,
      session.id
    );

    io.to(`u:${session.user_a}`).emit('session:established', {
      sessionId: session.id,
      withId: me,
      withUsername: profile.username,
      withColor: profile.color,
      identityPub: profile.identityPub,
      ephPub: data.ephPub,
      sig: data.sig,
      salt: session.salt,
    });
    respond(undefined, { sessionId: session.id });
  });

  socket.on('session:reset', (data: { peerId: string }, cb) => {
    if (!data?.peerId) return cb?.({ error: 'Missing peerId.' });
    db.prepare('DELETE FROM sessions WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)').run(
      me,
      data.peerId,
      data.peerId,
      me
    );
    io.to(`u:${data.peerId}`).emit('session:reset', { withId: me });
    cb?.({ ok: true });
  });

  socket.on('session:list', (data, cb) => {
    const fn = typeof cb === 'function' ? cb : typeof data === 'function' ? data : undefined;
    fn?.({ sessions: getSessionsForUser(me) });
  });

  // ---------- Messaging ----------

  socket.on(
    'message:send',
    (
      data: {
        recipientId: string;
        nonce: string;
        ciphertext: string;
        ephemeral?: boolean;
        ttl?: number;
        clientId: string;
        sentAt: number;
      },
      cb
    ) => {
      const respond = (err?: string, payload?: Record<string, unknown>) => cb?.({ error: err, ...(payload ?? {}) });
      if (!data?.recipientId || !data?.nonce || !data?.ciphertext || !data?.clientId)
        return respond('Malformed message.');

      const session = db
        .prepare('SELECT id FROM sessions WHERE ((user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)) AND established = 1')
        .get(me, data.recipientId, data.recipientId, me) as { id: string } | undefined;
      if (!session) return respond('NO_SESSION');

      const ephemeral = data.ephemeral ? 1 : 0;
      const ttl = ephemeral ? Math.max(5, Math.min(86400, data.ttl ?? 300)) : 0;
      const createdAt = Date.now();
      const sentAt = typeof data.sentAt === 'number' ? data.sentAt : createdAt;

      db.prepare(
        `INSERT OR IGNORE INTO messages (id, sender_id, recipient_id, ciphertext, nonce, sent_at, delivered_at, read_at, ephemeral, ttl, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
      ).run(data.clientId, me, data.recipientId, data.ciphertext, data.nonce, sentAt, ephemeral, ttl, createdAt);

      const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(data.clientId) as {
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

      const recipientSockets = io.sockets.adapter.rooms.get(`u:${data.recipientId}`);
      if (recipientSockets && recipientSockets.size > 0) {
        const deliveredAt = Date.now();
        db.prepare('UPDATE messages SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL').run(deliveredAt, row.id);
        row.delivered_at = deliveredAt;
      }

      io.to(`u:${data.recipientId}`).emit('message:new', {
        id: row.id,
        senderId: me,
        senderUsername: profile.username,
        recipientId: data.recipientId,
        ciphertext: row.ciphertext,
        nonce: row.nonce,
        sentAt: row.sent_at,
        deliveredAt: row.delivered_at,
        readAt: row.read_at,
        ephemeral: row.ephemeral === 1,
        ttl: row.ttl,
        createdAt: row.created_at,
      });

      if (row.delivered_at) {
        io.to(`u:${me}`).emit('message:receipt', {
          messageId: row.id,
          recipientId: data.recipientId,
          kind: 'delivered',
          at: row.delivered_at,
        });
      }
      respond(undefined, { messageId: row.id, createdAt: row.created_at, deliveredAt: row.delivered_at });
    }
  );

  socket.on('message:ack', (data: { ids: string[] }, cb) => {
    if (!Array.isArray(data?.ids)) return cb?.({ error: 'Malformed ack.' });
    const stmt = db.prepare(
      'UPDATE messages SET delivered_at = ? WHERE id = ? AND recipient_id = ? AND delivered_at IS NULL'
    );
    for (const id of data.ids.slice(0, 200)) {
      const res = stmt.run(Date.now(), id, me);
      if (res.changes > 0) {
        const msg = db.prepare('SELECT sender_id FROM messages WHERE id = ?').get(id) as { sender_id: string };
        io.to(`u:${msg.sender_id}`).emit('message:receipt', {
          messageId: id,
          recipientId: me,
          kind: 'delivered',
          at: Date.now(),
        });
      }
    }
    cb?.({ ok: true });
  });

  socket.on('message:read', (data: { peerId: string; ids: string[] }, cb) => {
    if (!data?.peerId || !Array.isArray(data.ids)) return cb?.({ error: 'Malformed read.' });
    const stmt = db.prepare(
      'UPDATE messages SET read_at = ? WHERE id = ? AND sender_id = ? AND recipient_id = ? AND read_at IS NULL'
    );
    const readIds: string[] = [];
    for (const id of data.ids.slice(0, 500)) {
      const res = stmt.run(Date.now(), id, data.peerId, me);
      if (res.changes > 0) readIds.push(id);
    }
    if (readIds.length > 0) {
      io.to(`u:${data.peerId}`).emit('message:read', { recipientId: me, ids: readIds, at: Date.now() });
    }
    cb?.({ ok: true });
  });

  socket.on('message:bulk', (data: { peerId: string }, cb) => {
    if (!data?.peerId) return cb?.({ error: 'Missing peerId.' });
    const rows = db
      .prepare(
        `SELECT * FROM messages
         WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
         ORDER BY created_at ASC, id ASC
         LIMIT 1000`
      )
      .all(me, data.peerId, data.peerId, me) as {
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
    }[];
    cb?.({
      messages: rows.map((r) => ({
        id: r.id,
        senderId: r.sender_id,
        recipientId: r.recipient_id,
        ciphertext: r.ciphertext,
        nonce: r.nonce,
        sentAt: r.sent_at,
        deliveredAt: r.delivered_at,
        readAt: r.read_at,
        ephemeral: r.ephemeral === 1,
        ttl: r.ttl,
        createdAt: r.created_at,
      })),
    });
  });

  socket.on('typing', (data: { peerId: string; isTyping: boolean }) => {
    if (!data?.peerId) return;
    io.to(`u:${data.peerId}`).emit('typing', { fromId: me, isTyping: !!data.isTyping });
  });
}

function verifyUserSig(userId: string, payload: string, sig: string): boolean {
  const row = db.prepare('SELECT identity_pub FROM users WHERE id = ?').get(userId) as
    | { identity_pub: string }
    | undefined;
  if (!row) return false;
  try {
    return verifyPayload(JSON.parse(row.identity_pub), payload, sig);
  } catch {
    return false;
  }
}
