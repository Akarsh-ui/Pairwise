import * as Y from 'yjs';
import { and, eq, isNull, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { codeDocuments, sessions } from '../db/schema.ts';
import { getStarterCode } from '../lib/languages.ts';

export { getStarterCode };

interface ActiveDoc {
  sessionId: number;
  filename: string;
  doc: Y.Doc;
  persistTimer: NodeJS.Timeout | null;
  dirty: boolean;
  purged: boolean;
}

const activeDocs = new Map<string, ActiveDoc>();
// Deduplicate concurrent cold loads for the same document so two Y.Docs are never created
const loadingDocs = new Map<string, Promise<ActiveDoc | null>>();
// Buffer cross-instance Yjs updates briefly if this instance hasn't loaded the doc yet
const pendingRemoteUpdates = new Map<string, Array<{ bytes: Uint8Array; at: number }>>();
const PENDING_UPDATE_TTL_MS = 60_000;
const MAX_PENDING_UPDATES_PER_DOC = 200;

function docKey(sessionId: number, filename: string): string {
  return `${sessionId}:${filename}`;
}

/**
 * Produces an initial Yjs document state from plain starter code.
 * Persisting this once in PostgreSQL guarantees every server instance and
 * every client share the exact same Yjs clientID/clock history for starter code.
 */
export function encodeInitialYjsStateBase64(content: string): string {
  const doc = new Y.Doc();
  const normalized = (content || '').replace(/\r\n/g, '\n');
  if (normalized) {
    doc.getText('content').insert(0, normalized);
  }
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return Buffer.from(state).toString('base64');
}

function prunePendingUpdates(key: string): Array<{ bytes: Uint8Array; at: number }> {
  const list = pendingRemoteUpdates.get(key);
  if (!list || list.length === 0) {
    pendingRemoteUpdates.delete(key);
    return [];
  }
  const cutoff = Date.now() - PENDING_UPDATE_TTL_MS;
  const fresh = list.filter((item) => item.at >= cutoff);
  if (fresh.length === 0) {
    pendingRemoteUpdates.delete(key);
  } else {
    pendingRemoteUpdates.set(key, fresh);
  }
  return fresh;
}

function applyBufferedUpdates(key: string, entry: ActiveDoc): void {
  const buffered = prunePendingUpdates(key);
  if (buffered.length === 0) return;
  pendingRemoteUpdates.delete(key);
  for (const item of buffered) {
    try {
      Y.applyUpdate(entry.doc, item.bytes, 'bus-remote');
    } catch (err) {
      console.error('[yjs] failed to apply buffered remote bus update:', err);
    }
  }
}

async function loadDocInternal(
  sessionId: number,
  filename: string,
): Promise<ActiveDoc | null> {
  const key = docKey(sessionId, filename);
  const existing = activeDocs.get(key);
  if (existing && !existing.purged) return existing;

  // Never load documents for an already-ended session
  const sessionRow = await db
    .select({ status: sessions.status })
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);
  if (
    !sessionRow[0] ||
    sessionRow[0].status === 'ended' ||
    sessionRow[0].status === 'cancelled'
  ) {
    return null;
  }

  const rows = await db
    .select()
    .from(codeDocuments)
    .where(
      and(
        eq(codeDocuments.sessionId, sessionId),
        eq(codeDocuments.filename, filename),
      ),
    )
    .limit(1);

  let row = rows[0];
  if (!row) return null;

  // Atomically seed yjsStateBase64 once if empty so two Cloud Run instances never
  // invent divergent Y.Doc histories for the same starter code.
  if (!row.yjsStateBase64) {
    const seededBase64 = encodeInitialYjsStateBase64(row.content || '');
    const updatedRows = await db
      .update(codeDocuments)
      .set({
        yjsStateBase64: seededBase64,
        content: (row.content || '').replace(/\r\n/g, '\n'),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(codeDocuments.id, row.id),
          or(
            eq(codeDocuments.yjsStateBase64, ''),
            isNull(codeDocuments.yjsStateBase64),
          ),
        ),
      )
      .returning();

    if (updatedRows[0]) {
      row = updatedRows[0];
    } else {
      // Another instance won the atomic seed race — re-read the canonical state!
      const refetched = await db
        .select()
        .from(codeDocuments)
        .where(eq(codeDocuments.id, row.id))
        .limit(1);
      if (refetched[0]) {
        row = refetched[0];
      }
    }
  }

  const doc = new Y.Doc();
  if (row.yjsStateBase64) {
    try {
      const update = Buffer.from(row.yjsStateBase64, 'base64');
      if (update.length > 0) {
        Y.applyUpdate(doc, new Uint8Array(update), 'db-hydrate');
      }
    } catch (err) {
      console.error('[yjs] failed to hydrate Yjs state, reseeding from content:', err);
      const fallback = (row.content || '').replace(/\r\n/g, '\n');
      if (fallback) {
        doc.getText('content').insert(0, fallback);
      }
    }
  }

  const entry: ActiveDoc = {
    sessionId,
    filename,
    doc,
    persistTimer: null,
    dirty: false,
    purged: false,
  };
  applyBufferedUpdates(key, entry);
  activeDocs.set(key, entry);
  return entry;
}

export async function getOrLoadDoc(
  sessionId: number,
  filename: string,
): Promise<ActiveDoc | null> {
  const key = docKey(sessionId, filename);
  const existing = activeDocs.get(key);
  if (existing && !existing.purged) return existing;

  const inflight = loadingDocs.get(key);
  if (inflight) return inflight;

  const promise = loadDocInternal(sessionId, filename).finally(() => {
    loadingDocs.delete(key);
  });
  loadingDocs.set(key, promise);
  return promise;
}

async function persistDoc(entry: ActiveDoc): Promise<void> {
  if (entry.purged) return;
  const state = Y.encodeStateAsUpdate(entry.doc);
  const yjsStateBase64 = Buffer.from(state).toString('base64');
  const content = entry.doc.getText('content').toString();
  entry.dirty = false;

  try {
    // Re-check session isn't ended before persisting live buffer
    const sRows = await db
      .select({ status: sessions.status })
      .from(sessions)
      .where(eq(sessions.id, entry.sessionId))
      .limit(1);
    if (
      !sRows[0] ||
      sRows[0].status === 'ended' ||
      sRows[0].status === 'cancelled' ||
      entry.purged
    ) {
      return;
    }

    await db
      .update(codeDocuments)
      .set({
        yjsStateBase64,
        content,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(codeDocuments.sessionId, entry.sessionId),
          eq(codeDocuments.filename, entry.filename),
        ),
      );
  } catch (err) {
    entry.dirty = true;
    console.error('[yjs] failed to persist active Yjs document:', err);
  }
}

function schedulePersist(entry: ActiveDoc): void {
  if (entry.purged) return;
  entry.dirty = true;
  if (entry.persistTimer) return;
  entry.persistTimer = setTimeout(() => {
    entry.persistTimer = null;
    void persistDoc(entry);
  }, 250);
}

export async function applyClientUpdate(
  sessionId: number,
  filename: string,
  updateBytes: Uint8Array,
): Promise<boolean> {
  const entry = await getOrLoadDoc(sessionId, filename);
  if (!entry || entry.purged) return false;
  Y.applyUpdate(entry.doc, updateBytes, 'client-edit');
  schedulePersist(entry);
  return true;
}

/**
 * Apply a Yjs delta received from another server instance via the real-time bus.
 * Buffers updates for cold docs so late joiners on this instance never miss edits
 * written on the other instance before its debounced DB flush completes.
 * Does not schedule a duplicate DB write because the origin instance persists it.
 */
export function applyRemoteBusUpdate(
  sessionId: number,
  filename: string,
  updateBytes: Uint8Array,
): void {
  const key = docKey(sessionId, filename);
  const entry = activeDocs.get(key);
  if (!entry) {
    const existing = prunePendingUpdates(key);
    existing.push({ bytes: updateBytes, at: Date.now() });
    if (existing.length > MAX_PENDING_UPDATES_PER_DOC) {
      existing.splice(0, existing.length - MAX_PENDING_UPDATES_PER_DOC);
    }
    pendingRemoteUpdates.set(key, existing);
    return;
  }
  if (entry.purged) return;
  try {
    Y.applyUpdate(entry.doc, updateBytes, 'bus-remote');
  } catch (err) {
    console.error('[yjs] failed to apply remote bus Yjs update:', err);
  }
}

export async function encodeFullStateBase64(
  sessionId: number,
  filename: string,
): Promise<string | null> {
  const entry = await getOrLoadDoc(sessionId, filename);
  if (!entry || entry.purged) return null;
  return Buffer.from(Y.encodeStateAsUpdate(entry.doc)).toString('base64');
}

export async function flushSessionDocs(sessionId: number): Promise<void> {
  const tasks: Promise<void>[] = [];
  for (const [, entry] of activeDocs) {
    if (entry.sessionId === sessionId && !entry.purged) {
      if (entry.persistTimer) {
        clearTimeout(entry.persistTimer);
        entry.persistTimer = null;
      }
      if (entry.dirty) {
        tasks.push(persistDoc(entry));
      }
    }
  }
  await Promise.all(tasks);
}

/**
 * Permanently destroys all in-memory Y.Docs, buffered remote updates, and pending
 * timers for an ended session so zero code snapshots linger after privacy cleanup.
 */
export function purgeSessionDocs(sessionId: number): void {
  const prefix = `${sessionId}:`;
  for (const key of Array.from(pendingRemoteUpdates.keys())) {
    if (key.startsWith(prefix)) {
      pendingRemoteUpdates.delete(key);
    }
  }
  for (const [key, entry] of activeDocs) {
    if (entry.sessionId === sessionId) {
      entry.purged = true;
      entry.dirty = false;
      if (entry.persistTimer) {
        clearTimeout(entry.persistTimer);
        entry.persistTimer = null;
      }
      entry.doc.destroy();
      activeDocs.delete(key);
    }
  }
}
