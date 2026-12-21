import crypto from 'node:crypto';
import pg from 'pg';

export const INSTANCE_ID = crypto.randomUUID();
const BUS_CHANNEL = 'pairwise_rt_bus';
const MAX_CHUNK_CHARS = 6200; // Safely below PostgreSQL's 8000-byte NOTIFY limit
const CHUNK_TTL_MS = 15_000;

export type BusMessageHandler = (message: BusEnvelope) => void;

export interface BusEnvelope {
  origin: string;
  kind:
    | 'emit_room'
    | 'emit_user'
    | 'emit_room_except'
    | 'presence_upsert'
    | 'presence_remove'
    | 'presence_hello'
    | 'presence_reply'
    | 'yjs_update'
    | 'room_terminate';
  publicId?: string;
  userId?: number;
  event?: string;
  payload?: unknown;
  excludeSocketId?: string;
  participant?: unknown;
  participants?: unknown[];
  socketId?: string;
  sessionId?: number;
  filename?: string;
  updateBase64?: string;
  endedAtIso?: string;
  status?: 'ended' | 'cancelled';
}

interface PendingChunks {
  total: number;
  parts: Map<number, string>;
  createdAt: number;
}

let listenerClient: pg.Client | null = null;
let publisherPool: pg.Pool | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let reconnectAttempts = 0;
let started = false;
let shuttingDown = false;
const handlers = new Set<BusMessageHandler>();
const chunkBuffers = new Map<string, PendingChunks>();

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown (Cloud SQL scale-to-zero / maintenance)
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08006', // connection_failure
  '08003', // connection_does_not_exist
  '08000', // connection_exception
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
]);

function isTransientDisconnect(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  if (e.code && TRANSIENT_PG_CODES.has(e.code)) return true;
  const msg = (e.message || '').toLowerCase();
  return (
    msg.includes('terminating connection due to administrator command') ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('connection ended unexpectedly') ||
    msg.includes('connection reset') ||
    msg.includes('server closed the connection unexpectedly')
  );
}

function hasPostgresConfig(): boolean {
  return Boolean(
    process.env['DATABASE_URL']?.trim() || process.env['SQL_HOST']?.trim(),
  );
}

function buildPgConfig(): pg.ClientConfig {
  const connectionString = process.env['DATABASE_URL']?.trim();
  const sslMode = (process.env['PG_SSL'] || '').trim().toLowerCase();
  const useSsl =
    sslMode === 'true' ||
    sslMode === '1' ||
    sslMode === 'require' ||
    Boolean(connectionString && /sslmode=require/i.test(connectionString));
  const ssl = useSsl ? { rejectUnauthorized: false } : undefined;

  if (connectionString) {
    return {
      connectionString,
      ...(ssl ? { ssl } : {}),
      connectionTimeoutMillis: 15_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 15_000,
    };
  }

  return {
    host: process.env['SQL_HOST'],
    port: process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined,
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    ...(ssl ? { ssl } : {}),
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 15_000,
  };
}

function getPublisherPool(): pg.Pool {
  if (!publisherPool) {
    publisherPool = new pg.Pool({
      ...buildPgConfig(),
      max: 4,
      idleTimeoutMillis: 30_000,
    });
    publisherPool.on('error', (err) => {
      if (isTransientDisconnect(err)) {
        console.warn('[rt-bus] publisher pool reconnecting after DB reset');
      } else {
        console.error('[rt-bus] publisher pool error:', err.message);
      }
    });
  }
  return publisherPool;
}

function cleanupExpiredChunks() {
  const now = Date.now();
  for (const [id, entry] of chunkBuffers.entries()) {
    if (now - entry.createdAt > CHUNK_TTL_MS) {
      chunkBuffers.delete(id);
    }
  }
}

function dispatchEnvelope(raw: string) {
  let env: BusEnvelope;
  try {
    env = JSON.parse(raw) as BusEnvelope;
  } catch {
    return;
  }
  if (!env || env.origin === INSTANCE_ID) return;
  for (const handler of handlers) {
    try {
      handler(env);
    } catch (err) {
      console.error('[rt-bus] handler error:', err);
    }
  }
}

function handleNotificationPayload(payload: string) {
  // Fast path: unchunked single JSON envelope
  if (payload.startsWith('{')) {
    dispatchEnvelope(payload);
    return;
  }

  // Chunked frame format: "C|<msgId>|<index>|<total>|<slice>"
  if (!payload.startsWith('C|')) return;
  const parts = payload.split('|');
  if (parts.length < 5) return;
  const msgId = parts[1]!;
  const index = Number(parts[2]);
  const total = Number(parts[3]);
  const slice = parts.slice(4).join('|');
  if (!msgId || !Number.isInteger(index) || !Number.isInteger(total) || total <= 0) {
    return;
  }

  cleanupExpiredChunks();
  let entry = chunkBuffers.get(msgId);
  if (!entry) {
    entry = { total, parts: new Map(), createdAt: Date.now() };
    chunkBuffers.set(msgId, entry);
  }
  entry.parts.set(index, slice);
  if (entry.parts.size === entry.total) {
    chunkBuffers.delete(msgId);
    let combined = '';
    for (let i = 0; i < entry.total; i++) {
      const p = entry.parts.get(i);
      if (p === undefined) return;
      combined += p;
    }
    dispatchEnvelope(combined);
  }
}

function scheduleReconnect() {
  if (!started || shuttingDown || reconnectTimer) return;
  const delay = Math.min(1500 * Math.pow(2, reconnectAttempts), 30_000);
  reconnectAttempts = Math.min(reconnectAttempts + 1, 6);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectListener();
  }, delay);
  reconnectTimer.unref();
}

async function teardownListenerClient(client: pg.Client | null) {
  if (!client) return;
  client.removeAllListeners();
  // Prevent Node from throwing if the socket emits an error while closing
  client.on('error', () => undefined);
  try {
    await client.end();
  } catch {
    // Already closed by server
  }
}

async function connectListener(): Promise<void> {
  if (!started || shuttingDown) return;

  const prev = listenerClient;
  listenerClient = null;
  await teardownListenerClient(prev);

  const client = new pg.Client(buildPgConfig());
  listenerClient = client;

  client.on('notification', (msg) => {
    if (listenerClient !== client) return;
    if (msg.channel === BUS_CHANNEL && msg.payload) {
      handleNotificationPayload(msg.payload);
    }
  });

  client.on('error', (err) => {
    if (listenerClient !== client || shuttingDown) return;
    if (isTransientDisconnect(err)) {
      console.warn('[rt-bus] listener connection reset; reconnecting...');
    } else {
      console.warn('[rt-bus] listener error:', err.message);
    }
    listenerClient = null;
    void teardownListenerClient(client);
    scheduleReconnect();
  });

  client.on('end', () => {
    if (listenerClient !== client || shuttingDown) return;
    listenerClient = null;
    scheduleReconnect();
  });

  try {
    await client.connect();
    if (listenerClient !== client || shuttingDown) {
      await teardownListenerClient(client);
      return;
    }
    await client.query(`LISTEN ${BUS_CHANNEL}`);
    reconnectAttempts = 0;
    console.log(`[rt-bus] cross-instance bus listening (instance=${INSTANCE_ID.slice(0, 8)})`);
  } catch (err) {
    if (listenerClient === client) {
      listenerClient = null;
    }
    await teardownListenerClient(client);
    if (!shuttingDown) {
      if (isTransientDisconnect(err)) {
        console.warn('[rt-bus] listener connect delayed by DB reset; retrying...');
      } else {
        console.warn(
          '[rt-bus] failed to connect listener:',
          err instanceof Error ? err.message : err,
        );
      }
      scheduleReconnect();
    }
  }
}

export function onBusMessage(handler: BusMessageHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export function stopRealtimeBus(): void {
  shuttingDown = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const client = listenerClient;
  listenerClient = null;
  void teardownListenerClient(client);
  if (publisherPool) {
    const pool = publisherPool;
    publisherPool = null;
    void pool.end().catch(() => undefined);
  }
}

export function startRealtimeBus(): void {
  if (started) return;
  started = true;
  shuttingDown = false;
  if (!hasPostgresConfig()) {
    console.warn('[rt-bus] DATABASE_URL / SQL_HOST not set; running single-instance mode.');
    return;
  }
  process.once('SIGTERM', stopRealtimeBus);
  process.once('SIGINT', stopRealtimeBus);
  void connectListener();
}

async function notifyWithRetry(pool: pg.Pool, payload: string): Promise<void> {
  try {
    await pool.query('SELECT pg_notify($1, $2)', [BUS_CHANNEL, payload]);
  } catch (err) {
    if (!isTransientDisconnect(err)) throw err;
    await pool.query('SELECT pg_notify($1, $2)', [BUS_CHANNEL, payload]);
  }
}

export async function publishBusMessage(
  msg: Omit<BusEnvelope, 'origin'>,
): Promise<void> {
  if (!hasPostgresConfig() || shuttingDown) return;
  const full: BusEnvelope = { ...msg, origin: INSTANCE_ID };
  const serialized = JSON.stringify(full);
  const pool = getPublisherPool();

  try {
    if (Buffer.byteLength(serialized, 'utf8') <= MAX_CHUNK_CHARS) {
      await notifyWithRetry(pool, serialized);
      return;
    }

    // Split large payloads (e.g., WebRTC SDPs or bulk Yjs updates) safely under 8KB per NOTIFY
    const msgId = crypto.randomBytes(6).toString('hex');
    const chunks: string[] = [];
    let current = '';
    let currentBytes = 0;
    for (const ch of serialized) {
      const chBytes = Buffer.byteLength(ch, 'utf8');
      if (currentBytes + chBytes > MAX_CHUNK_CHARS && current.length > 0) {
        chunks.push(current);
        current = ch;
        currentBytes = chBytes;
      } else {
        current += ch;
        currentBytes += chBytes;
      }
    }
    if (current.length > 0) {
      chunks.push(current);
    }
    const total = chunks.length;
    for (let i = 0; i < total; i++) {
      const frame = `C|${msgId}|${i}|${total}|${chunks[i]}`;
      await notifyWithRetry(pool, frame);
    }
  } catch (err) {
    if (isTransientDisconnect(err)) {
      console.warn('[rt-bus] publish skipped during transient DB reset');
    } else {
      console.error(
        '[rt-bus] publish error:',
        err instanceof Error ? err.message : err,
      );
    }
  }
}
