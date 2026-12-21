# Pairwise — 1-on-1 Mentor–Student Collaboration Platform

Pairwise connects a mentor and a student inside a focused workspace combining **mentor-controlled session scheduling and entry gating**, **real-time collaborative coding across 8 executable languages (Monaco + Yjs CRDT + Yjs Awareness)**, **sandboxed Run Code with a shared resizable Output Console**, **1-on-1 WebRTC video/audio with independent track controls**, and **ephemeral in-session chat**.

## Tech Stack

- **Frontend**: React 19, Vite 8, TypeScript, Tailwind CSS v4, Framer Motion, Lucide React, Monaco Editor (`@monaco-editor/react`), Yjs (`yjs` + `y-protocols/awareness`), Socket.IO Client
- **Backend**: Node.js 20+, Express 4, Socket.IO 4 (single HTTP server serves both `/api/*`, WebSockets, and the Vite SPA in dev / `dist/` in production), PostgreSQL `LISTEN/NOTIFY` cross-instance realtime bus (`src/server/realtimeBus.ts`)
- **Database & ORM**: PostgreSQL (Cloud SQL or any PostgreSQL host via `DATABASE_URL`) + Drizzle ORM (`src/db/schema.ts`, `src/db/drizzle.config.ts`)
- **Authentication**: Firebase Authentication (Google Sign-In verified server-side via `firebase-admin`) + email/password accounts (`scrypt` password hashing + HS256 JWTs signed with `SESSION_SECRET`)
- **Code Execution**: External sandboxes only (zero local execution) — **Wandbox** (Python, C, C++, Java, JavaScript, TypeScript, PHP) and **Go Playground** (Go) by default, or optional dedicated **Judge0** (`JUDGE0_API_URL`)
- **Video / Audio**: Native WebRTC with `STUN_URLS` + optional `TURN_URL` relay served by `GET /api/config/rtc`

## Supported Executable Languages (8)

1. **Python** (`main.py` — `cpython-3.13.18`)
2. **C** (`main.c` — `gcc-13.2.0-c`)
3. **C++** (`main.cpp` — `gcc-13.2.0`)
4. **Java** (`Main.java` — `openjdk-jdk-21+35`)
5. **JavaScript** (`main.js` — `nodejs-20.17.0`)
6. **TypeScript** (`main.ts` — `typescript-5.6.2`)
7. **Go** (`main.go` — Go Playground `v2`)
8. **PHP** (`main.php` — `php-8.3.12`)

## Local Development (Windows + VS Code)

### Prerequisites
- **Node.js 20+** (22 LTS recommended) and **npm 10+**
- **PostgreSQL database** (either your existing Cloud SQL instance via Cloud SQL Auth Proxy / authorized public IP, or a local/hosted Postgres database such as Render Postgres or Neon)

### Setup Steps
1. **Install dependencies:**
   ```powershell
   npm install
   ```
2. **Create your `.env` file from `.env.example`:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Fill in at minimum:
   - `SESSION_SECRET` — generate via:
     ```powershell
     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
     ```
   - `DATABASE_URL` (or `SQL_HOST`, `SQL_PORT`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`)
   - `PG_SSL=true` if connecting to a hosted Postgres instance over SSL
   - `APP_URL=http://localhost:3000`
   - `CORS_ORIGIN=http://localhost:3000`
3. **Push schema migrations (ONLY on a fresh database or after schema changes — safe/non-destructive with existing tables matching `schema.ts`):**
   ```powershell
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   ```
4. **Start the app (frontend + backend run together in ONE process on port 3000):**
   ```powershell
   npm run dev
   ```
5. Open `http://localhost:3000` in your browser and verify:
   - Health check: `http://localhost:3000/api/health` returns `{"status":"ok"}`
   - Sign in, schedule a session, open in two browser windows (mentor & student) to test Socket.IO, Yjs typing, Yjs Awareness cursors, Run Code, and WebRTC.

## Production Build & Render Deployment

Pairwise is designed to deploy as a **single Render Web Service** (serving both the React frontend from `dist/` and the Express + Socket.IO backend on `PORT`).

- **Runtime**: Node.js (`>=20`)
- **Build Command**: `npm install && npm run build`
- **Start Command**: `npm run start` *(runs `tsx server.ts`)*
- **Health Check Path**: `/api/health`
- **Required Render Environment Variables**:
  - `NODE_ENV=production`
  - `APP_URL=https://your-service.onrender.com`
  - `CORS_ORIGIN=https://your-service.onrender.com`
  - `SESSION_SECRET=<random 64-char hex>`
  - `DATABASE_URL=<postgres connection string>` (or `SQL_HOST` / `SQL_DB_NAME` / `SQL_USER` / `SQL_PASSWORD`)
  - `PG_SSL=true` (when using Render Postgres, Neon, Supabase, or Cloud SQL SSL)
- **Recommended for reliable multi-network video/audio**:
  - `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL`
- **Optional for dedicated high-throughput code execution**:
  - `JUDGE0_API_URL`, `JUDGE0_API_KEY`, `JUDGE0_API_HOST`
- **Optional if migrating to a new Firebase project**:
  - `FIREBASE_PROJECT_ID` (backend) and `VITE_FIREBASE_*` (frontend — must be set before `npm run build`)

### Firebase Authorized Domains
In Firebase Console -> **Authentication -> Settings -> Authorized domains**, add:
- `localhost` (for local VS Code development)
- `your-service.onrender.com` (and any custom domain you attach to Render)

## Privacy & Ephemeral Session Data

When a mentor ends or cancels a session (`POST /api/sessions/:publicId/end` or `/cancel`):
- In-memory Yjs documents, Awareness cursors, and code execution history are purged immediately.
- Database rows in `messages` and `code_documents` for that session are deleted inside a transaction.
- Only minimal session metadata (`title`, `mentorId`, `studentId`, `status`, timestamps, duration) is retained.

## Key Note on Password Reset Emails
`POST /api/auth/forgot-password` generates and stores a hashed reset token in PostgreSQL, but no outbound email provider (SMTP / Resend / SendGrid) is wired into the project yet. Add an email service before enabling self-service password resets in production.
