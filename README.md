<div align="center">
  <h1>🔐 Cipher — Private Messenger</h1>
  <p><b>End-to-end encrypted private messaging that works on Android.</b></p>
  <p>Real-time chat · delivery &amp; read receipts · presence · disappearing messages · verified key exchange</p>
</div>

---

## What is this?

Cipher is a private messaging app: create an account with your phone number, find people by
username, and chat over channels that are **end-to-end encrypted** — the server only ever sees
ciphertext.

It ships in two Android-ready forms:

1. **Installable PWA** — open the app URL in Chrome on Android → *⋮ → Add to Home screen* (or
   "Install app"). Works offline, standalone window, home-screen icon. Zero tooling needed.
2. **Native APK** — the repo includes a complete Capacitor Android project. Build the APK on any
   machine with JDK 17 + the Android SDK (`npm run apk:sync && npm run apk:build`).

## Features

- **End-to-end encryption** — X25519-style flow on P-256: every conversation performs a signed
  ECDH handshake and derives a unique AES-256-GCM session key with HKDF-SHA256. Keys live on the
  devices; the server stores and relays ciphertext only.
- **Signed handshakes** — ephemeral keys are signed with each user's identity key (ECDSA), so a
  malicious relay can't swap keys unnoticed. Safety numbers let you verify identities out-of-band.
- **Real-time messaging** over Socket.IO with queued delivery while offline.
- **Delivery & read receipts** — sent ✓ / delivered ✓✓ / read ✓✓ (blue).
- **Presence & typing indicators** — online dots, last-seen, typing…
- **Disappearing messages** — per-conversation timers (30 s / 5 m / 1 h / 24 h). Messages
  self-destruct on both devices **and** the server.
- **Lock app** — remove the identity key from the device; unlock with your password.
- **Contacts** — search by username or exact phone number (numbers stay masked in results).
- **Demo bot "Nova"** — a real protocol participant (own keys, full handshake) that auto-replies,
  so you can test the whole flow with one account. Search `nova` in the app.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
```

Accounts and messages live in SQLite at `.data/messenger.db` (node:sqlite, zero native deps).
Delete `.data/` to reset the server.

### Demo bot

On startup the server registers/logs in **Nova** (`+155500004242`, username `nova`) and keeps it
online. In the app: tap **+** → search `nova` → Add → message it. Disable with `DISABLE_BOT=true`.

## Android

### Option A — PWA (works today, no toolchain)

1. Deploy the app anywhere HTTPS is available (`npm run build`, then serve `dist/` with
   `npm start`). `APP_URL`/`VITE_API_BASE` are not needed — the client talks to the same origin.
2. On Android Chrome: open the URL → *⋮* → **Add to Home screen** / **Install app**.
3. You get a full-screen standalone app with icon, splash, offline shell, and notifications-ready
   manifest.

### Option B — Native APK via Capacitor

The `android/` project is committed and ready. On a machine with **JDK 17** and the **Android
SDK** (and network access to Google/Maven repos):

```bash
npm install
npm run apk:sync      # vite build + cap sync android
npm run apk:build     # cd android && ./gradlew assembleDebug
# APK at android/app/build/outputs/apk/debug/app-debug.apk
```

Then `adb install android/app/build/outputs/apk/debug/app-debug.apk`.

If the APK should talk to a remote server instead of localhost, build with:

```bash
VITE_API_BASE=https://your-server.example.com npm run apk:sync
```

The webview uses `https://localhost` internally, so the client needs the absolute server URL —
`VITE_API_BASE` wires both the REST API and the socket connection. For LAN testing over plain
HTTP, `usesCleartextTraffic` is already enabled in the manifest.

## Security model (honest version)

- **Registration**: the client generates a P-256 identity keypair. The public key is published;
  the private key is wrapped with your password (PBKDF2 + AES-GCM) and the wrapped blob is stored
  on the server for account recovery on a new device.
- **Session establishment** (per conversation):
  1. Initiator generates an ephemeral ECDH keypair and signs `(sessionId, ephemeralPub, peerId)`
     with their identity key. The server verifies the signature before creating the session.
  2. The peer verifies the signature too, generates its own ephemeral keypair, and signs its
     accept the same way (server verifies again).
  3. Both sides derive the session key: `HKDF(ECDH(ephPrivA, ephPubB), salt)`.
- **Messages**: AES-256-GCM under the session key. The server can verify *who* sent a message but
  can never read it. Database rows contain only ciphertext.
- **Safety numbers**: `SHA-256(identityPubA | identityPubB)` — compare with your contact in person
  or on another channel and mark the conversation *verified*.
- **Caveats**: this is a demo-grade implementation — no forward secrecy per message (ratchets),
  no server rate limiting, and message metadata (timestamps, delivery) is visible to the server.
  For production, layer Signal-style double-ratchet key rotation on top of this handshake.

## Tests

```bash
npm run typecheck                              # tsc across client + server
npm run test:e2e                               # 23 checks: full protocol against a live server
npx tsx scripts/engine-sim.ts                  # 14 checks: real browser engine in Node
npx tsx scripts/webcrypto-compat.ts            # 11 checks: WebCrypto ⟷ Node crypto wire compat
```

The e2e suite registers two real users and verifies the complete flow: signed handshake, key
agreement, encrypted delivery both directions, receipts, typing, bulk history, server-side
ciphertext-only storage, ephemeral purge, and rejection of forged handshake signatures.

## Project structure

```
server/            Express + Socket.IO backend (SQLite via node:sqlite)
  crypto.ts        scrypt password hashing, key wrapping
  nodeCrypto.ts    P-256 ECDH/ECDSA/HKDF/AES-GCM primitives
  chat.ts          session handshake + messaging protocol
  bots.ts          Nova, the demo bot (full protocol participant)
src/
  lib/crypto.ts    WebCrypto mirror of nodeCrypto.ts
  lib/engine.ts    client engine: state, handshakes, encryption, receipts
  screens/         Auth, Home, Chat, Verify, Settings, AddContact, Onboarding
  components/ui.tsx shared UI kit
public/            PWA manifest, service worker, icons
android/           Capacitor Android project (builds the APK)
scripts/           e2e + compatibility + engine simulation tests
```

## Deploying

```bash
npm run build
npm start          # serves dist/ + API on port 3000 (NODE_ENV=production)
```

Deploy anywhere that runs Node 22+. If you put the app behind a domain, `APP_URL` isn't required
(the client is same-origin). The only persistent state is `.data/messenger.db` — mount it as a
volume.
