import type { PrivateJwk } from './crypto';
import type { ChatMessage, Profile, Settings } from './types';

/**
 * Device-local persistence. The unwrapped identity private key is cached here
 * (standard "stay logged in" behavior) and can be removed by locking the app.
 * Session ephemeral keys and decrypted messages are also cached locally.
 */

const KEYS = {
  token: 'pm:token',
  profile: 'pm:profile',
  identityPriv: 'pm:identityPriv',
  wrappedPriv: 'pm:wrappedPriv',
  ephKeys: 'pm:ephKeys',
  messages: 'pm:messages',
  settings: 'pm:settings',
  onboarding: 'pm:onboarded',
  pendingQueue: 'pm:pendingQueue',
  verified: 'pm:verified',
} as const;

type EphRecord = {
  sessionId: string;
  peerId: string;
  ephPriv: PrivateJwk;
};

export type QueuedMessage = {
  clientId: string;
  text: string;
  queuedAt: number;
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable */
  }
}

export const store = {
  getToken: () => read<string | null>(KEYS.token, null),
  setToken: (t: string | null) => (t ? localStorage.setItem(KEYS.token, JSON.stringify(t)) : localStorage.removeItem(KEYS.token)),

  getProfile: () => read<Profile | null>(KEYS.profile, null),
  setProfile: (p: Profile | null) => (p ? write(KEYS.profile, p) : localStorage.removeItem(KEYS.profile)),

  getIdentityPriv: () => read<PrivateJwk | null>(KEYS.identityPriv, null),
  setIdentityPriv: (k: PrivateJwk | null) => (k ? write(KEYS.identityPriv, k) : localStorage.removeItem(KEYS.identityPriv)),

  getWrappedPriv: () => read<string | null>(KEYS.wrappedPriv, null),
  setWrappedPriv: (w: string | null) => (w ? localStorage.setItem(KEYS.wrappedPriv, JSON.stringify(w)) : localStorage.removeItem(KEYS.wrappedPriv)),

  getEphKeys: (): Record<string, EphRecord> => read(KEYS.ephKeys, {}),
  setEphKey: (rec: EphRecord) => {
    const all = store.getEphKeys();
    all[rec.sessionId] = rec;
    write(KEYS.ephKeys, all);
  },
  removeEphKey: (sessionId: string) => {
    const all = store.getEphKeys();
    delete all[sessionId];
    write(KEYS.ephKeys, all);
  },
  clearEphKeys: () => localStorage.removeItem(KEYS.ephKeys),

  getMessages: (): Record<string, ChatMessage[]> => read(KEYS.messages, {}),
  setMessages: (peerId: string, msgs: ChatMessage[]) => {
    const all = store.getMessages();
    all[peerId] = msgs.slice(-500);
    write(KEYS.messages, all);
  },

  getSettings: (): Settings => read(KEYS.settings, { autoAccept: true }),
  setSettings: (s: Settings) => write(KEYS.settings, s),

  getOnboarded: () => read<boolean>(KEYS.onboarding, false),
  setOnboarded: () => localStorage.setItem(KEYS.onboarding, 'true'),

  getPendingQueue: (): Record<string, QueuedMessage[]> => read(KEYS.pendingQueue, {}),
  setPendingQueue: (q: Record<string, QueuedMessage[]>) => write(KEYS.pendingQueue, q),

  getVerified: (): Record<string, string> => read(KEYS.verified, {}),
  setVerified: (peerId: string, fingerprint: string | null) => {
    const all = store.getVerified();
    if (fingerprint) all[peerId] = fingerprint;
    else delete all[peerId];
    write(KEYS.verified, all);
  },

  clearAll: () => Object.values(KEYS).forEach((k) => localStorage.removeItem(k)),
};
