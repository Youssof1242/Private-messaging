import type { PrivateJwk, PublicJwk } from './crypto';

export type Profile = {
  id: string;
  username: string;
  phone: string;
  color: string;
  identityPub: PublicJwk;
  createdAt?: number;
};

export type Contact = {
  id: string;
  username: string;
  phone: string | null;
  color: string;
  online: boolean;
  lastSeen: number;
};

export type ChatMessage = {
  id: string;
  senderId: string;
  recipientId: string;
  text: string | null; // null = undecryptable
  sentAt: number;
  createdAt: number;
  status: 'sending' | 'sent' | 'delivered' | 'read' | 'failed';
  ephemeral: boolean;
  ttl: number;
  readAt: number | null;
  decrypted: boolean;
};

export type SessionInfo = {
  sessionId: string;
  peerId: string;
  peerUsername: string;
  peerColor: string;
  peerIdentityPub: PublicJwk;
  peerEphPub: PublicJwk;
  peerSig: string;
  salt: string;
  established: boolean;
  myRole: 'a' | 'b';
};

export type Invite = {
  sessionId: string;
  fromId: string;
  fromUsername: string;
  fromColor: string;
  identityPub: PublicJwk;
  ephPub: PublicJwk;
  sig: string;
  salt: string;
  sentAt: number;
};

export type Conversation = {
  peerId: string;
  peerUsername: string;
  peerColor: string;
  peerIdentityPub: PublicJwk | null;
  online: boolean;
  lastSeen: number;
  sessionId: string | null;
  sessionEstablished: boolean;
  sessionKey: CryptoKey | null;
  ephPriv: PrivateJwk | null;
  salt: string | null;
  invite: Invite | null;
  handshaking: boolean;
  messages: ChatMessage[];
  unread: number;
  verified: string | null; // verified fingerprint
  ttl: number; // 0 = off
};

export type Settings = {
  autoAccept: boolean;
};

export type Toast = {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
};

export type EngineStatus = 'unauthenticated' | 'locked' | 'ready';
