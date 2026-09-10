import type { Profile } from './types';
import type { PublicJwk } from './crypto';

let authToken: string | null = null;
let apiBase = (import.meta.env?.VITE_API_BASE as string | undefined) ?? '';

export function setToken(token: string | null) {
  authToken = token;
}

export function getToken(): string | null {
  return authToken;
}

export function setBase(base: string) {
  apiBase = base.replace(/\/$/, '');
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { 'content-type': 'application/json' } : {}),
    ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };
  const res = await fetch(`${apiBase}${path}`, { ...options, headers });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* no body */
  }
  if (!res.ok) {
    const message =
      (body as { error?: string } | null)?.error ?? `Request failed (${res.status})`;
    throw new Error(message);
  }
  return body as T;
}

export const api = {
  register(input: {
    phone: string;
    username: string;
    password: string;
    identityPub: PublicJwk;
    encIdentityPriv: string;
  }): Promise<{ token: string; profile: Profile }> {
    return request('/api/auth/register', { method: 'POST', body: JSON.stringify(input) });
  },

  login(input: { phone: string; password: string }): Promise<{
    token: string;
    profile: Profile & { encIdentityPriv: string };
  }> {
    return request('/api/auth/login', { method: 'POST', body: JSON.stringify(input) });
  },

  me(): Promise<{ profile: Profile }> {
    return request('/api/me');
  },

  searchUsers(q: string): Promise<{ results: { id: string; username: string; phone: string | null; color: string }[] }> {
    return request(`/api/users/search?q=${encodeURIComponent(q)}`);
  },

  getContacts(): Promise<{
    contacts: { id: string; username: string; phone: string | null; color: string; online: boolean; lastSeen: number }[];
  }> {
    return request('/api/contacts');
  },

  addContact(userId: string): Promise<{ contact: { id: string; username: string; phone: string | null; color: string; online: boolean; lastSeen: number } }> {
    return request('/api/contacts', { method: 'POST', body: JSON.stringify({ userId }) });
  },

  removeContact(userId: string): Promise<{ ok: boolean }> {
    return request(`/api/contacts/${userId}`, { method: 'DELETE' });
  },

  bootstrap(): Promise<{ bot: { id: string; username: string; phone: string; color: string } | null }> {
    return request('/api/bootstrap');
  },
};
