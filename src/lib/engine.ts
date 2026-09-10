import { io, Socket } from 'socket.io-client';
import { api, setBase, setToken } from './api';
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
  type PrivateJwk,
  type PublicJwk,
} from './crypto';
import { store, type QueuedMessage } from './storage';
import type {
  ChatMessage,
  Contact,
  Conversation,
  EngineStatus,
  Invite,
  Profile,
  SessionInfo,
  Settings,
  Toast,
} from './types';

export type { ChatMessage, Contact, Conversation, EngineStatus, Profile, Toast };

export type ChatRow = {
  peerId: string;
  username: string;
  color: string;
  online: boolean;
  lastSeen: number;
  isContact: boolean;
  verified: string | null;
  sessionEstablished: boolean;
  handshaking: boolean;
  invite: Invite | null;
  lastMessage: ChatMessage | null;
  lastActivity: number;
  unread: number;
};

type EngineState = {
  status: EngineStatus;
  profile: Profile | null;
  connected: boolean;
  conversations: Record<string, Conversation>;
  contacts: Contact[];
  typing: Record<string, boolean>;
  settings: Settings;
  toasts: Toast[];
  activePeerId: string | null;
};

function randomId(prefix: string): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += b.toString(36).padStart(2, '0');
  return `${prefix}_${s}`;
}

const EMPTY_STATE: EngineState = {
  status: 'unauthenticated',
  profile: null,
  connected: false,
  conversations: {},
  contacts: [],
  typing: {},
  settings: store.getSettings(),
  toasts: [],
  activePeerId: null,
};

export class MessengerEngine {
  private state: EngineState = { ...EMPTY_STATE, settings: store.getSettings() };
  private snap: EngineState = this.state;
  private listeners = new Set<() => void>();
  private socket: Socket | null = null;
  private started = false;
  private identityPriv: PrivateJwk | null = null;
  private toastSeq = 0;
  private ephWaiters = new Map<string, { resolve: (k: CryptoKey | null) => void; timer: ReturnType<typeof setTimeout> }>();
  private inflightHandshakes = new Map<string, Promise<CryptoKey | null>>();
  private typingSentAt = new Map<string, number>();
  private ephemeralTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private loggedOut = false;
  private serverUrl?: string;

  constructor(serverUrl?: string) {
    const resolved = serverUrl ?? ((import.meta.env as { VITE_API_BASE?: string } | undefined)?.VITE_API_BASE);
    if (resolved) {
      this.serverUrl = resolved;
      setBase(resolved);
    }
  }

  // ---------- React binding ----------
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): EngineState => this.snap;

  private emit() {
    this.snap = { ...this.state, conversations: this.state.conversations, contacts: this.state.contacts };
    for (const fn of this.listeners) fn();
  }

  notify(kind: Toast['kind'], text: string) {
    const id = ++this.toastSeq;
    this.state = { ...this.state, toasts: [...this.state.toasts, { id, kind, text }] };
    this.emit();
    setTimeout(() => {
      this.state = { ...this.state, toasts: this.state.toasts.filter((t) => t.id !== id) };
      this.emit();
    }, 4200);
  }

  private upsertConversation(peerId: string, patch: Partial<Conversation>): Conversation {
    const prev = this.state.conversations[peerId];
    const conv: Conversation = prev
      ? { ...prev, ...patch }
      : {
          peerId,
          peerUsername: 'Unknown',
          peerColor: '#6366f1',
          peerIdentityPub: null,
          online: false,
          lastSeen: 0,
          sessionId: null,
          sessionEstablished: false,
          sessionKey: null,
          ephPriv: null,
          salt: null,
          invite: null,
          handshaking: false,
          messages: [],
          unread: 0,
          verified: null,
          ttl: 0,
          ...patch,
        };
    this.state = {
      ...this.state,
      conversations: { ...this.state.conversations, [peerId]: conv },
    };
    this.emit();
    return conv;
  }

  private getConv(peerId: string): Conversation | undefined {
    return this.state.conversations[peerId];
  }

  private setMessages(peerId: string, messages: ChatMessage[]) {
    const conv = this.getConv(peerId);
    if (!conv) return;
    const merged = mergeMessages(conv.messages, messages);
    this.upsertConversation(peerId, { messages: merged });
    store.setMessages(peerId, merged);
  }

  /** Replace the whole message list (used by ephemeral purge). */
  private replaceMessages(peerId: string, messages: ChatMessage[]) {
    this.upsertConversation(peerId, { messages });
    store.setMessages(peerId, messages);
  }

  private persistQueue(queue: Record<string, QueuedMessage[]>) {
    store.setPendingQueue(queue);
  }

  // ---------- Socket plumbing ----------
  private emitAck<T = Record<string, unknown>>(event: string, payload?: unknown, timeoutMs = 15000): Promise<T & { error?: string }> {
    return new Promise((resolve) => {
      const socket = this.socket;
      if (!socket) return resolve({} as T & { error: string });
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve({} as T & { error: string });
        }
      }, timeoutMs);
      socket.emit(event, payload ?? {}, (res: T & { error?: string }) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(res ?? ({} as T & { error: string }));
        }
      });
    });
  }

  // ---------- Lifecycle ----------
  async init() {
    if (this.started) return;
    this.started = true;

    const token = store.getToken();
    const profile = store.getProfile();
    const cachedPriv = store.getIdentityPriv();
    this.identityPriv = cachedPriv;

    if (!token || !profile) {
      this.state = { ...this.state, status: 'unauthenticated' };
      this.emit();
      return;
    }

    this.state = {
      ...this.state,
      status: cachedPriv ? 'ready' : 'locked',
      profile,
      conversations: loadConversations(store.getMessages()),
    };
    this.emit();

    setToken(token);
    this.connectSocket();

    try {
      const { profile: serverProfile } = await api.me();
      if (serverProfile.id !== profile.id) throw new Error('stale');
      this.state = { ...this.state, profile: serverProfile };
      store.setProfile(serverProfile);
      this.emit();
    } catch {
      this.logout();
      this.notify('error', 'Session expired — please log in again.');
      return;
    }

    await this.loadContacts();
    await this.reconcileSessions();
    await this.loadBulkForAll();
    await this.flushAllQueues();
    this.state = { ...this.state, status: cachedPriv ? 'ready' : 'locked' };
    this.emit();
  }

  private connectSocket() {
    const socket = io(this.serverUrl, {
      auth: { token: store.getToken() },
      reconnection: true,
      reconnectionDelay: 800,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.state = { ...this.state, connected: true };
      this.emit();
      this.reconcileSessions();
    });
    socket.on('disconnect', () => {
      this.state = { ...this.state, connected: false };
      this.emit();
    });

    socket.on('presence:update', (data: { userId: string; online: boolean; lastSeen: number }) => {
      const conv = this.getConv(data.userId);
      this.upsertConversation(data.userId, {
        online: data.online,
        lastSeen: data.lastSeen,
        ...(conv ? {} : {}),
      });
      this.state = {
        ...this.state,
        contacts: this.state.contacts.map((c) =>
          c.id === data.userId ? { ...c, online: data.online, lastSeen: data.lastSeen } : c
        ),
      };
      this.emit();
    });

    socket.on(
      'session:invite',
      (invite: Invite) => {
        void this.onInvite(invite);
      }
    );

    socket.on(
      'session:established',
      (data: { sessionId: string; withId: string; withUsername: string; withColor: string; identityPub: PublicJwk; ephPub: PublicJwk; sig: string; salt: string }) => {
        void this.onEstablished(data);
      }
    );

    socket.on('session:reset', (data: { withId: string }) => {
      void this.onPeerReset(data.withId);
    });

    socket.on(
      'message:new',
      (msg: {
        id: string;
        senderId: string;
        senderUsername: string;
        recipientId: string;
        ciphertext: string;
        nonce: string;
        sentAt: number;
        deliveredAt: number | null;
        readAt: number | null;
        ephemeral: boolean;
        ttl: number;
        createdAt: number;
      }) => {
        void this.onIncoming(msg);
      }
    );

    socket.on(
      'message:receipt',
      (data: { messageId: string; recipientId: string; kind: 'delivered'; at: number }) => {
        this.applyReceipt(data.messageId, 'delivered');
      }
    );

    socket.on('message:read', (data: { recipientId: string; ids: string[]; at: number }) => {
      for (const id of data.ids) this.applyReceipt(id, 'read');
    });

    socket.on('typing', (data: { fromId: string; isTyping: boolean }) => {
      this.state = { ...this.state, typing: { ...this.state.typing, [data.fromId]: data.isTyping } };
      this.emit();
      if (data.isTyping) {
        setTimeout(() => {
          if (this.state.typing[data.fromId]) {
            this.state = { ...this.state, typing: { ...this.state.typing, [data.fromId]: false } };
            this.emit();
          }
        }, 4000);
      }
    });
  }

  // ---------- Auth ----------
  async register(phone: string, username: string, password: string): Promise<string | null> {
    const keys = await generateIdentityPair();
    const encIdentityPriv = await wrapPrivateKey(keys.privateKey, password);
    const { token, profile } = await api.register({ phone, username, password, identityPub: keys.publicKey, encIdentityPriv });

    this.identityPriv = keys.privateKey;
    store.setToken(token);
    store.setProfile(profile);
    store.setIdentityPriv(keys.privateKey);
    store.setWrappedPriv(encIdentityPriv);
    setToken(token);

    this.state = { ...this.state, status: 'ready', profile, conversations: loadConversations(store.getMessages()) };
    this.emit();
    this.connectSocket();
    await this.loadContacts();
    await this.reconcileSessions();
    await this.loadBulkForAll();
    await this.flushAllQueues();
    return null;
  }

  async login(phone: string, password: string): Promise<string | null> {
    const { token, profile } = await api.login({ phone, password });
    const identityPriv = await unwrapPrivateKey(profile.encIdentityPriv, password);
    if (!identityPriv) return 'Could not unlock your identity key with that password.';

    this.identityPriv = identityPriv;
    store.setToken(token);
    store.setProfile(profile);
    store.setIdentityPriv(identityPriv);
    store.setWrappedPriv(profile.encIdentityPriv);
    setToken(token);

    this.state = { ...this.state, status: 'ready', profile, conversations: loadConversations(store.getMessages()) };
    this.emit();
    this.connectSocket();
    await this.loadContacts();
    await this.reconcileSessions();
    await this.loadBulkForAll();
    await this.flushAllQueues();
    return null;
  }

  async unlock(password: string): Promise<string | null> {
    const wrapped = store.getWrappedPriv();
    if (!wrapped) return 'No key material on this device. Log out and in again.';
    const identityPriv = await unwrapPrivateKey(wrapped, password);
    if (!identityPriv) return 'Incorrect password.';
    this.identityPriv = identityPriv;
    store.setIdentityPriv(identityPriv);
    this.state = { ...this.state, status: 'ready' };
    this.emit();
    return null;
  }

  lock() {
    this.identityPriv = null;
    store.setIdentityPriv(null);
    this.state = { ...this.state, status: 'locked', activePeerId: null };
    this.emit();
  }

  logout() {
    this.loggedOut = true;
    this.socket?.disconnect();
    this.socket = null;
    this.identityPriv = null;
    store.clearAll();
    setToken(null);
    this.state = { ...EMPTY_STATE, settings: this.state.settings };
    this.emit();
  }

  // ---------- Data loading ----------
  private async loadContacts() {
    try {
      const { contacts } = await api.getContacts();
      for (const c of contacts) {
        const existing = this.getConv(c.id);
        this.upsertConversation(c.id, {
          peerUsername: c.username,
          peerColor: c.color,
          online: c.online,
          lastSeen: c.lastSeen,
          ...(existing ? {} : {}),
        });
      }
      this.state = { ...this.state, contacts };
      this.emit();
    } catch {
      /* offline */
    }
  }

  private async reconcileSessions() {
    const res = await this.emitAck<{ sessions: SessionInfo[] }>('session:list');
    const sessions = res.sessions ?? [];
    const ephKeys = store.getEphKeys();

    for (const s of sessions) {
      const conv = this.upsertConversation(s.peerId, {
        peerUsername: s.peerUsername || this.getConv(s.peerId)?.peerUsername || 'Unknown',
        peerColor: s.peerColor || this.getConv(s.peerId)?.peerColor || '#6366f1',
        peerIdentityPub: s.peerIdentityPub ?? this.getConv(s.peerId)?.peerIdentityPub ?? null,
        sessionId: s.sessionId,
        salt: s.salt,
      });

      if (conv.sessionKey) continue; // already usable

      const eph = ephKeys[s.sessionId];
      if (!eph) {
        // We lost our ephemeral key (device cleared). Re-key so new messages work.
        if (s.established) {
          await this.resetSession(s.peerId, true);
          void this.ensureSession(s.peerId);
        }
        continue;
      }

      // Verify the peer's handshake signature with their identity key.
      const payload = handshakePayload(s.sessionId, s.peerEphPub, this.state.profile!.id);
      const ok = s.peerIdentityPub ? await verifyPayload(s.peerIdentityPub, payload, s.peerSig) : false;
      if (!ok) {
        this.notify('error', `Security check failed for ${conv.peerUsername}.`);
        this.upsertConversation(s.peerId, { sessionId: null, sessionEstablished: false, handshaking: false });
        continue;
      }

      if (s.established) {
        const key = await deriveSessionKey(eph.ephPriv, s.peerEphPub, s.salt);
        this.upsertConversation(s.peerId, {
          sessionKey: key,
          sessionEstablished: true,
          ephPriv: eph.ephPriv,
          peerIdentityPub: s.peerIdentityPub,
        });
      } else if (s.myRole === 'b') {
        // An invite we haven't accepted yet (we were offline).
        const invite: Invite = {
          sessionId: s.sessionId,
          fromId: s.peerId,
          fromUsername: s.peerUsername,
          fromColor: s.peerColor,
          identityPub: s.peerIdentityPub!,
          ephPub: s.peerEphPub,
          sig: s.peerSig,
          salt: s.salt,
          sentAt: Date.now(),
        };
        if (this.state.settings.autoAccept) void this.acceptInvite(invite);
        else this.upsertConversation(s.peerId, { invite });
      }
      // role 'a' pending: keep waiting for the accept.
    }
  }

  private async loadBulkForAll() {
    for (const conv of Object.values(this.state.conversations)) {
      await this.loadBulk(conv.peerId);
    }
  }

  async refreshConversation(peerId: string) {
    await this.loadBulk(peerId);
  }

  private async loadBulk(peerId: string) {
    const res = await this.emitAck<{
      messages: {
        id: string;
        senderId: string;
        recipientId: string;
        ciphertext: string;
        nonce: string;
        sentAt: number;
        deliveredAt: number | null;
        readAt: number | null;
        ephemeral: boolean;
        ttl: number;
        createdAt: number;
      }[];
    }>('message:bulk', { peerId });
    const conv = this.getConv(peerId);
    const me = this.state.profile?.id;
    if (!conv || !me || !res.messages) return;

    const decrypted: ChatMessage[] = [];
    const toAck: string[] = [];
    let failures = 0;

    for (const m of res.messages) {
      // Skip ephemeral messages that already expired (server may lag on purge).
      if (m.ephemeral && m.ttl > 0 && m.createdAt + m.ttl * 1000 < Date.now()) continue;
      const status = statusFromFields(m, me);
      let text: string | null = null;
      let decryptedOk = false;
      if (conv.sessionKey) {
        text = await decryptMessage(conv.sessionKey, m.nonce, m.ciphertext);
        decryptedOk = text !== null;
      }
      if (!decryptedOk) failures++;
      decrypted.push({
        id: m.id,
        senderId: m.senderId,
        recipientId: m.recipientId,
        text,
        sentAt: m.sentAt,
        createdAt: m.createdAt,
        status,
        ephemeral: m.ephemeral,
        ttl: m.ttl,
        readAt: m.readAt,
        decrypted: decryptedOk,
      });
      if (m.recipientId === me && m.deliveredAt == null) toAck.push(m.id);
    }

    this.setMessages(peerId, decrypted);
    if (toAck.length) this.socket?.emit('message:ack', { ids: toAck });

    if (failures > 0 && conv.sessionKey) {
      // Key is broken — silently re-establish so new messages work.
      await this.resetSession(peerId, true);
      void this.ensureSession(peerId);
    }
    this.scheduleEphemeralPurges(peerId);
  }

  private scheduleEphemeralPurges(peerId: string) {
    const conv = this.getConv(peerId);
    if (!conv) return;
    for (const m of conv.messages) {
      if (m.ephemeral && m.ttl > 0) this.scheduleEphemeralPurge(peerId, m.id, m.createdAt + m.ttl * 1000);
    }
  }

  private scheduleEphemeralPurge(peerId: string, messageId: string, expiresAt: number) {
    const key = `${peerId}:${messageId}`;
    if (this.ephemeralTimers.has(key)) return;
    const delay = Math.max(800, expiresAt - Date.now());
    const timer = setTimeout(() => {
      this.ephemeralTimers.delete(key);
      const conv = this.getConv(peerId);
      if (!conv) return;
      const messages = conv.messages.filter((m) => m.id !== messageId);
      this.replaceMessages(peerId, messages);
    }, delay);
    this.ephemeralTimers.set(key, timer);
  }

  // ---------- Sessions / handshake ----------
  private async onInvite(invite: Invite) {
    const conv = this.upsertConversation(invite.fromId, {
      peerUsername: invite.fromUsername,
      peerColor: invite.fromColor,
      peerIdentityPub: invite.identityPub,
      sessionId: invite.sessionId,
      salt: invite.salt,
    });
    if (conv.sessionKey) return; // already have a session with this peer

    if (this.state.settings.autoAccept) {
      await this.acceptInvite(invite);
    } else {
      this.upsertConversation(invite.fromId, { invite });
      this.notify('info', `${invite.fromUsername} wants to start a secure chat.`);
    }
  }

  async acceptInvite(invite: Invite) {
    const me = this.state.profile;
    if (!me || !this.identityPriv) return false;

    const payload = handshakePayload(invite.sessionId, invite.ephPub, me.id);
    const ok = await verifyPayload(invite.identityPub, payload, invite.sig);
    if (!ok) {
      this.notify('error', 'Could not verify the sender. Conversation blocked.');
      this.upsertConversation(invite.fromId, { invite: null, sessionId: null });
      return false;
    }

    const eph = await generateEphemeralPair();
    const acceptPayload = handshakePayload(invite.sessionId, eph.publicKey, invite.fromId);
    const sig = await signPayload(this.identityPriv, acceptPayload);
    const res = await this.emitAck('session:accept', { sessionId: invite.sessionId, ephPub: eph.publicKey, sig });
    if (res.error) {
      this.notify('error', 'Could not complete the secure handshake.');
      return false;
    }

    store.setEphKey({ sessionId: invite.sessionId, peerId: invite.fromId, ephPriv: eph.privateKey });
    const key = await deriveSessionKey(eph.privateKey, invite.ephPub, invite.salt);
    this.upsertConversation(invite.fromId, {
      sessionKey: key,
      sessionEstablished: true,
      ephPriv: eph.privateKey,
      invite: null,
      handshaking: false,
    });
    this.notify('success', `Secure chat with ${invite.fromUsername} established.`);
    await this.loadBulk(invite.fromId);
    await this.flushQueue(invite.fromId);
    return true;
  }

  async declineInvite(peerId: string) {
    await this.resetSession(peerId, true);
    this.notify('info', 'Secure chat request declined.');
  }

  private async onEstablished(data: {
    sessionId: string;
    withId: string;
    withUsername: string;
    withColor: string;
    identityPub: PublicJwk;
    ephPub: PublicJwk;
    sig: string;
    salt: string;
  }) {
    const me = this.state.profile;
    const eph = store.getEphKeys()[data.sessionId];
    if (!me || !eph) return;

    const payload = handshakePayload(data.sessionId, data.ephPub, me.id);
    const ok = await verifyPayload(data.identityPub, payload, data.sig);
    if (!ok) {
      this.notify('error', 'Security check failed while establishing the channel.');
      await this.resetSession(data.withId, true);
      return;
    }

    const key = await deriveSessionKey(eph.ephPriv, data.ephPub, data.salt);
    this.upsertConversation(data.withId, {
      peerUsername: data.withUsername,
      peerColor: data.withColor,
      peerIdentityPub: data.identityPub,
      sessionId: data.sessionId,
      sessionKey: key,
      sessionEstablished: true,
      ephPriv: eph.ephPriv,
      handshaking: false,
      invite: null,
    });

    const waiter = this.ephWaiters.get(data.withId);
    if (waiter) {
      clearTimeout(waiter.timer);
      this.ephWaiters.delete(data.withId);
      waiter.resolve(key);
    }
    this.notify('success', `Secure chat with ${data.withUsername} established.`);
    await this.loadBulk(data.withId);
    await this.flushQueue(data.withId);
  }

  private async onPeerReset(peerId: string) {
    const conv = this.getConv(peerId);
    if (!conv) return;
    if (conv.sessionId) store.removeEphKey(conv.sessionId);
    this.upsertConversation(peerId, {
      sessionId: null,
      sessionEstablished: false,
      sessionKey: null,
      ephPriv: null,
      handshaking: false,
      invite: null,
    });
    // Fail any messages we were holding for this peer.
    const queue = store.getPendingQueue();
    if (queue[peerId]?.length) {
      const failed = queue[peerId].map((q) => ({
        ...q,
        status: 'failed' as const,
      }));
      const messages = this.getConv(peerId)?.messages ?? [];
      this.setMessages(peerId, [
        ...messages,
        ...failed.map((q) => ({
          id: q.clientId,
          senderId: this.state.profile!.id,
          recipientId: peerId,
          text: q.text,
          sentAt: q.queuedAt,
          createdAt: q.queuedAt,
          status: 'failed' as const,
          ephemeral: false,
          ttl: 0,
          readAt: null,
          decrypted: true,
        })),
      ]);
      delete queue[peerId];
      this.persistQueue(queue);
      this.notify('error', 'Secure channel was closed by the other side.');
    }
  }

  async resetSession(peerId: string, silent: boolean) {
    const conv = this.getConv(peerId);
    if (conv?.sessionId) {
      store.removeEphKey(conv.sessionId);
      await this.emitAck('session:reset', { peerId });
    }
    this.upsertConversation(peerId, {
      sessionId: null,
      sessionEstablished: false,
      sessionKey: null,
      ephPriv: null,
      handshaking: false,
      invite: null,
    });
    if (!silent) this.notify('info', 'Secure channel reset.');
  }

  private waitForEstablish(peerId: string, timeoutMs = 20000): Promise<CryptoKey | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.ephWaiters.delete(peerId);
        resolve(null);
      }, timeoutMs);
      this.ephWaiters.set(peerId, { resolve, timer });
    });
  }

  async ensureSession(peerId: string): Promise<CryptoKey | null> {
    const existing = this.inflightHandshakes.get(peerId);
    if (existing) return existing;
    const promise = this.doHandshake(peerId);
    this.inflightHandshakes.set(peerId, promise);
    promise.finally(() => this.inflightHandshakes.delete(peerId));
    return promise;
  }

  private async doHandshake(peerId: string): Promise<CryptoKey | null> {
    const me = this.state.profile;
    if (!me || !this.identityPriv) return null;
    let conv = this.getConv(peerId);
    if (!conv) conv = this.upsertConversation(peerId, {});

    if (conv.sessionKey) return conv.sessionKey;
    if (conv.invite) {
      await this.acceptInvite(conv.invite);
      return this.getConv(peerId)?.sessionKey ?? null;
    }

    // Sync with the server: maybe the session is already established there.
    const list = await this.emitAck<{ sessions: SessionInfo[] }>('session:list');
    const existing = (list.sessions ?? []).find((s) => s.peerId === peerId);
    if (existing) {
      if (existing.established) {
        const eph = store.getEphKeys()[existing.sessionId];
        if (eph) {
          const payload = handshakePayload(existing.sessionId, existing.peerEphPub, me.id);
          const ok = await verifyPayload(existing.peerIdentityPub, payload, existing.peerSig);
          if (ok) {
            const key = await deriveSessionKey(eph.ephPriv, existing.peerEphPub, existing.salt);
            this.upsertConversation(peerId, {
              sessionId: existing.sessionId,
              sessionKey: key,
              sessionEstablished: true,
              ephPriv: eph.ephPriv,
              peerIdentityPub: existing.peerIdentityPub,
              handshaking: false,
            });
            return key;
          }
        }
        await this.resetSession(peerId, true);
      } else if (existing.myRole === 'b') {
        // They offered while we were away — accept now.
        const invite: Invite = {
          sessionId: existing.sessionId,
          fromId: peerId,
          fromUsername: existing.peerUsername,
          fromColor: existing.peerColor,
          identityPub: existing.peerIdentityPub,
          ephPub: existing.peerEphPub,
          sig: existing.peerSig,
          salt: existing.salt,
          sentAt: Date.now(),
        };
        await this.acceptInvite(invite);
        return this.getConv(peerId)?.sessionKey ?? null;
      } else {
        // Our own offer is still pending: just wait.
        this.upsertConversation(peerId, { handshaking: true });
        return this.waitForEstablish(peerId);
      }
    }

    // Fresh offer.
    this.upsertConversation(peerId, { handshaking: true });
    const eph = await generateEphemeralPair();
    const sessionId = randomId('s');
    const sig = await signPayload(this.identityPriv, handshakePayload(sessionId, eph.publicKey, peerId));
    const res = await this.emitAck<{ sessionId: string; salt: string }>('session:offer', {
      recipientId: peerId,
      clientSessionId: sessionId,
      ephPub: eph.publicKey,
      sig,
    });
    if (res.error === 'SESSION_EXISTS') {
      // A session already exists server-side but we have no key: reset and try once more.
      await this.resetSession(peerId, true);
      return this.doHandshake(peerId);
    }
    if (res.error === 'PENDING_REVERSE') {
      return this.doHandshake(peerId);
    }
    if (res.error || !res.sessionId) return null;

    store.setEphKey({ sessionId: res.sessionId, peerId, ephPriv: eph.privateKey });
    this.upsertConversation(peerId, {
      sessionId: res.sessionId,
      salt: res.salt,
      ephPriv: eph.privateKey,
      sessionEstablished: false,
    });
    return this.waitForEstablish(peerId);
  }

  // ---------- Messaging ----------
  async sendMessage(peerId: string, text: string) {
    const me = this.state.profile;
    if (!me) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    const conv = this.getConv(peerId) ?? this.upsertConversation(peerId, {});
    const ttl = conv.ttl;

    const message: ChatMessage = {
      id: randomId('m'),
      senderId: me.id,
      recipientId: peerId,
      text: trimmed,
      sentAt: Date.now(),
      createdAt: Date.now(),
      status: 'sending',
      ephemeral: ttl > 0,
      ttl,
      readAt: null,
      decrypted: true,
    };
    this.setMessages(peerId, [message]);

    if (!conv.sessionKey) {
      // Queue until the secure channel is ready.
      const queue = store.getPendingQueue();
      queue[peerId] = [...(queue[peerId] ?? []), { clientId: message.id, text: trimmed, queuedAt: message.sentAt }];
      this.persistQueue(queue);
      const key = await this.ensureSession(peerId);
      if (!key) {
        await this.failQueued(peerId);
      }
      return;
    }

    await this.deliverMessage(peerId, message);
  }

  private async flushQueue(peerId: string) {
    const queue = store.getPendingQueue();
    const entries = queue[peerId];
    if (!entries?.length) return;

    let conv = this.getConv(peerId);
    if (!conv?.sessionKey) {
      const key = await this.ensureSession(peerId);
      if (!key) return; // keep messages queued for later
      conv = this.getConv(peerId);
    }
    if (!conv?.sessionKey) return;

    delete queue[peerId];
    this.persistQueue(queue);
    for (const entry of entries) {
      const message = conv.messages.find((m) => m.id === entry.clientId);
      if (message) await this.deliverMessage(peerId, message);
    }
  }

  private async flushAllQueues() {
    const queue = store.getPendingQueue();
    for (const peerId of Object.keys(queue)) {
      await this.flushQueue(peerId);
    }
  }

  private async failQueued(peerId: string) {
    const queue = store.getPendingQueue();
    const entries = queue[peerId] ?? [];
    if (!entries.length) return;
    delete queue[peerId];
    this.persistQueue(queue);
    const conv = this.getConv(peerId);
    if (!conv) return;
    this.setMessages(
      peerId,
      conv.messages.map((m) => (entries.some((e) => e.clientId === m.id) ? { ...m, status: 'failed' } : m))
    );
    this.notify('error', "Couldn't secure the channel. Tap to try again.");
  }

  async retrySend(peerId: string, messageId: string) {
    const conv = this.getConv(peerId);
    const message = conv?.messages.find((m) => m.id === messageId);
    if (!conv || !message || message.text == null) return;
    this.setMessages(peerId, [
      ...conv.messages.map((m) => (m.id === messageId ? { ...m, status: 'sending' as const } : m)),
    ]);
    if (!conv.sessionKey) {
      const queue = store.getPendingQueue();
      queue[peerId] = [...(queue[peerId] ?? []), { clientId: messageId, text: message.text, queuedAt: Date.now() }];
      this.persistQueue(queue);
      const key = await this.ensureSession(peerId);
      if (!key) await this.failQueued(peerId);
      return;
    }
    await this.deliverMessage(peerId, { ...message, status: 'sending' });
  }

  private async deliverMessage(peerId: string, message: ChatMessage) {
    const conv = this.getConv(peerId);
    if (!conv?.sessionKey || message.text == null) return;

    let encrypted;
    try {
      encrypted = await encryptMessage(conv.sessionKey, message.text);
    } catch {
      this.setStatus(peerId, message.id, 'failed');
      return;
    }

    const res = await this.emitAck<{ messageId: string; createdAt: number; deliveredAt: number | null }>(
      'message:send',
      {
        recipientId: peerId,
        nonce: encrypted.nonce,
        ciphertext: encrypted.ciphertext,
        ephemeral: message.ephemeral,
        ttl: message.ttl,
        clientId: message.id,
        sentAt: message.sentAt,
      }
    );

    if (res.error) {
      if (res.error === 'NO_SESSION') {
        await this.resetSession(peerId, true);
        const key = await this.ensureSession(peerId);
        if (key) {
          await this.deliverMessage(peerId, message);
          return;
        }
      }
      this.setStatus(peerId, message.id, 'failed');
      this.notify('error', 'Message failed to send.');
      return;
    }

    this.setStatus(peerId, message.id, res.deliveredAt ? 'delivered' : 'sent');
    if (message.ephemeral && message.ttl > 0) {
      this.scheduleEphemeralPurge(peerId, message.id, Date.now() + message.ttl * 1000);
    }
  }

  private setStatus(peerId: string, messageId: string, status: ChatMessage['status']) {
    const conv = this.getConv(peerId);
    if (!conv) return;
    const messages = conv.messages.map((m) => (m.id === messageId ? { ...m, status } : m));
    this.setMessages(peerId, messages);
  }

  private applyReceipt(messageId: string, kind: 'delivered' | 'read') {
    for (const [peerId, conv] of Object.entries(this.state.conversations)) {
      let changed = false;
      const messages = conv.messages.map((m) => {
        if (m.id !== messageId) return m;
        changed = true;
        const rank = { sending: 0, sent: 1, delivered: 2, read: 3, failed: 0 } as const;
        return rank[kind] > rank[m.status] ? { ...m, status: kind, ...(kind === 'read' ? { readAt: Date.now() } : {}) } : m;
      });
      if (changed) this.setMessages(peerId, messages);
    }
  }

  private async onIncoming(msg: {
    id: string;
    senderId: string;
    senderUsername: string;
    recipientId: string;
    ciphertext: string;
    nonce: string;
    sentAt: number;
    deliveredAt: number | null;
    readAt: number | null;
    ephemeral: boolean;
    ttl: number;
    createdAt: number;
  }) {
    const me = this.state.profile;
    if (!me) return;
    const peerId = msg.senderId === me.id ? msg.recipientId : msg.senderId;
    const conv = this.getConv(peerId);
    this.upsertConversation(peerId, {});
    this.socket?.emit('message:ack', { ids: [msg.id] });

    let text: string | null = null;
    let decryptedOk = false;
    const key = this.getConv(peerId)?.sessionKey;
    if (key) {
      text = await decryptMessage(key, msg.nonce, msg.ciphertext);
      decryptedOk = text !== null;
    }

    const message: ChatMessage = {
      id: msg.id,
      senderId: msg.senderId,
      recipientId: msg.recipientId,
      text,
      sentAt: msg.sentAt,
      createdAt: msg.createdAt,
      status: statusFromFields(msg, me.id),
      ephemeral: msg.ephemeral,
      ttl: msg.ttl,
      readAt: msg.readAt,
      decrypted: decryptedOk,
    };
    this.setMessages(peerId, [message]);

    if (!decryptedOk && key) {
      await this.resetSession(peerId, true);
      void this.ensureSession(peerId);
    }
    if (msg.ephemeral && msg.ttl > 0) {
      this.scheduleEphemeralPurge(peerId, msg.id, msg.createdAt + msg.ttl * 1000);
    }

    if (msg.senderId !== me.id) {
      const active = this.state.activePeerId === peerId && document.visibilityState === 'visible';
      if (active) {
        this.markRead(peerId);
      }
    }
  }

  markRead(peerId: string) {
    const conv = this.getConv(peerId);
    const me = this.state.profile;
    if (!conv || !me) return;
    const toMark = conv.messages.filter((m) => m.senderId !== me.id && m.readAt == null);
    if (!toMark.length) return;
    this.setMessages(peerId, toMark.map((m) => ({ ...m, readAt: Date.now(), status: 'read' as const })));
    this.socket?.emit('message:read', { peerId, ids: toMark.map((m) => m.id) });
  }

  sendTyping(peerId: string, isTyping: boolean) {
    const last = this.typingSentAt.get(peerId) ?? 0;
    const now = Date.now();
    if (isTyping && now - last < 2500) return;
    if (!isTyping && now - last < 800) return;
    this.typingSentAt.set(peerId, now);
    this.socket?.emit('typing', { peerId, isTyping });
  }

  // ---------- Contacts ----------
  async addContact(userId: string, username: string, color: string) {
    await api.addContact(userId);
    const { contacts } = await api.getContacts();
    this.state = { ...this.state, contacts };
    this.upsertConversation(userId, { peerUsername: username, peerColor: color });
    this.emit();
  }

  async removeContact(userId: string) {
    await api.removeContact(userId);
    this.state = { ...this.state, contacts: this.state.contacts.filter((c) => c.id !== userId) };
    this.emit();
  }

  async searchUsers(q: string) {
    return api.searchUsers(q);
  }

  // ---------- Settings ----------
  setAutoAccept(value: boolean) {
    const settings = { ...this.state.settings, autoAccept: value };
    this.state = { ...this.state, settings };
    store.setSettings(settings);
    this.emit();
  }

  setTtl(peerId: string, seconds: number) {
    this.upsertConversation(peerId, { ttl: seconds });
  }

  async getFingerprint(peerId: string): Promise<string | null> {
    const me = this.state.profile;
    const conv = this.getConv(peerId);
    if (!me || !conv?.peerIdentityPub) return null;
    return fingerprint(me.identityPub, conv.peerIdentityPub);
  }

  setVerified(peerId: string, fp: string | null) {
    store.setVerified(peerId, fp);
    this.upsertConversation(peerId, { verified: fp });
  }

  // ---------- UI state ----------
  openConversation(peerId: string) {
    this.state = { ...this.state, activePeerId: peerId };
    this.emit();
    this.markRead(peerId);
  }

  closeConversation() {
    this.state = { ...this.state, activePeerId: null };
    this.emit();
  }

  // ---------- Selectors ----------
  getChatRows(): ChatRow[] {
    const me = this.state.profile?.id;
    const contactIds = new Set(this.state.contacts.map((c) => c.id));
    const rows: ChatRow[] = [];
    for (const conv of Object.values(this.state.conversations)) {
      const lastMessage = conv.messages[conv.messages.length - 1] ?? null;
      const unread = me
        ? conv.messages.filter((m) => m.senderId !== me && m.readAt == null).length
        : 0;
      rows.push({
        peerId: conv.peerId,
        username: conv.peerUsername,
        color: conv.peerColor,
        online: conv.online,
        lastSeen: conv.lastSeen,
        isContact: contactIds.has(conv.peerId),
        verified: conv.verified,
        sessionEstablished: conv.sessionEstablished,
        handshaking: conv.handshaking,
        invite: conv.invite,
        lastMessage,
        lastActivity: Math.max(lastMessage?.createdAt ?? 0, 0),
        unread,
      });
    }
    return rows.sort((a, b) => b.lastActivity - a.lastActivity);
  }

  getTotalUnread(): number {
    return this.getChatRows().reduce((sum, r) => sum + r.unread, 0);
  }
}

// ---------- helpers ----------

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

function statusFromFields(
  m: { senderId: string; recipientId: string; deliveredAt: number | null; readAt: number | null },
  me: string
): ChatMessage['status'] {
  if (m.senderId !== me) return 'delivered'; // inbound: we track read locally
  if (m.readAt) return 'read';
  if (m.deliveredAt) return 'delivered';
  return 'sent';
}

function loadConversations(stored: Record<string, ChatMessage[]>): Record<string, Conversation> {
  const out: Record<string, Conversation> = {};
  const verified = store.getVerified();
  for (const [peerId, messages] of Object.entries(stored)) {
    out[peerId] = {
      peerId,
      peerUsername: 'Unknown',
      peerColor: '#6366f1',
      peerIdentityPub: null,
      online: false,
      lastSeen: 0,
      sessionId: null,
      sessionEstablished: false,
      sessionKey: null,
      ephPriv: null,
      salt: null,
      invite: null,
      handshaking: false,
      messages,
      unread: 0,
      verified: verified[peerId] ?? null,
      ttl: 0,
    };
  }
  return out;
}

export { groupFingerprint };
