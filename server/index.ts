import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs';
import { db } from './db.js';
import { getUserByToken, getPublicProfile, loginUser, registerUser, toProfile } from './auth.js';
import { registerChatHandlers, getUserPresence } from './chat.js';

const PORT = Number(process.env.PORT || 3000);
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: true, credentials: true } });

app.use(express.json({ limit: '1mb' }));

// ---------- Health ----------
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: Date.now() });
});

// ---------- Bootstrap / demo bot info (public) ----------
app.get('/api/bootstrap', (_req, res) => {
  const bot = db
    .prepare("SELECT id, username, phone, color FROM users WHERE username_lower = ?")
    .get(process.env.BOT_USERNAME?.toLowerCase() || 'nova');
  res.json({ bot: bot || null });
});

// ---------- Auth ----------
app.post('/api/auth/register', (req, res) => {
  const { phone, username, password, identityPub, encIdentityPriv } = req.body ?? {};
  if (!identityPub || typeof encIdentityPriv !== 'string') {
    return res.status(400).json({ error: 'Missing identity key material.' });
  }
  const result = registerUser({ phone, username, password, identityPub, encIdentityPriv });
  if (!result.ok) return res.status(400).json({ error: result.error });
  res.json({ token: result.token, profile: result.profile });
});

app.post('/api/auth/login', (req, res) => {
  const { phone, password } = req.body ?? {};
  const result = loginUser({ phone, password });
  if (!result.ok) return res.status(401).json({ error: result.error });
  res.json({ token: result.token, profile: result.profile });
});

app.get('/api/me', (req, res) => {
  const token = bearer(req);
  const profile = token ? getUserByToken(token) : null;
  if (!profile) return res.status(401).json({ error: 'Invalid session.' });
  res.json({ profile });
});

// ---------- Directory & contacts ----------
app.get('/api/users/search', (req, res) => {
  const token = bearer(req);
  const me = token ? getUserByToken(token) : null;
  if (!me) return res.status(401).json({ error: 'Invalid session.' });
  const q = String(req.query.q ?? '').trim().toLowerCase();
  if (q.length < 1) return res.json({ results: [] });

  const byUsername = db
    .prepare(
      `SELECT id, username, phone, color FROM users WHERE username_lower LIKE ? AND id != ? ORDER BY username_lower LIMIT 10`
    )
    .all(`%${q}%`, me.id) as { id: string; username: string; phone: string; color: string }[];

  const exactPhone = db
    .prepare(`SELECT id, username, phone, color FROM users WHERE phone = ? AND id != ? LIMIT 5`)
    .all(q, me.id) as { id: string; username: string; phone: string; color: string }[];

  const map = new Map<string, { id: string; username: string; phone: string | null; color: string }>();
  for (const u of byUsername) map.set(u.id, { ...u, phone: null });
  for (const u of exactPhone) map.set(u.id, { ...u, phone: u.phone });
  res.json({ results: [...map.values()] });
});

app.get('/api/contacts', (req, res) => {
  const token = bearer(req);
  const me = token ? getUserByToken(token) : null;
  if (!me) return res.status(401).json({ error: 'Invalid session.' });
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.phone, u.color, c.created_at
       FROM contacts c JOIN users u ON u.id = c.contact_id
       WHERE c.owner_id = ? ORDER BY u.username_lower`
    )
    .all(me.id) as { id: string; username: string; phone: string; color: string; created_at: number }[];
  const results = rows.map((r) => ({ ...r, ...getUserPresence(r.id) }));
  res.json({ contacts: results });
});

app.post('/api/contacts', (req, res) => {
  const token = bearer(req);
  const me = token ? getUserByToken(token) : null;
  if (!me) return res.status(401).json({ error: 'Invalid session.' });
  const { userId } = req.body ?? {};
  if (!userId || userId === me.id) return res.status(400).json({ error: 'Invalid user.' });
  const target = getPublicProfile(userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  db.prepare('INSERT OR IGNORE INTO contacts (owner_id, contact_id, created_at) VALUES (?, ?, ?)').run(
    me.id,
    userId,
    Date.now()
  );
  res.json({ contact: { ...target, ...getUserPresence(userId) } });
});

app.delete('/api/contacts/:userId', (req, res) => {
  const token = bearer(req);
  const me = token ? getUserByToken(token) : null;
  if (!me) return res.status(401).json({ error: 'Invalid session.' });
  db.prepare('DELETE FROM contacts WHERE owner_id = ? AND contact_id = ?').run(me.id, req.params.userId);
  res.json({ ok: true });
});

// ---------- Static & SPA ----------
const isProd = process.env.NODE_ENV === 'production';
if (isProd) {
  const dist = path.join(process.cwd(), 'dist');
  app.use(express.static(dist, { maxAge: '1h', index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) return next();
    res.sendFile(path.join(dist, 'index.html'));
  });
} else {
  const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

// ---------- Socket.io ----------
io.use((socket, next) => {
  const token = (socket.handshake.auth?.token as string) || '';
  const profile = token ? getUserByToken(token) : null;
  if (!profile) return next(new Error('unauthorized'));
  socket.data.profile = profile;
  next();
});

io.on('connection', (socket) => {
  const profile = socket.data.profile;
  registerChatHandlers(io, socket, profile);
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`[messenger] listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
});

function bearer(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  const token = req.query.token;
  return typeof token === 'string' ? token : null;
}

// ---------- Demo bot ----------
import('./bots.js')
  .then(({ startDemoBot }) => {
    if (process.env.DISABLE_BOT === 'true') {
      console.log('[bot] disabled via DISABLE_BOT');
      return;
    }
    setTimeout(() => startDemoBot(PORT), 1500);
  })
  .catch((err) => console.error('[bot] failed to start:', err));

// Ensure the data dir is not accidentally git-ignored surprises; it is git-ignored intentionally.
if (!fs.existsSync(path.join(process.cwd(), '.data'))) {
  fs.mkdirSync(path.join(process.cwd(), '.data'), { recursive: true });
}

export { toProfile };
