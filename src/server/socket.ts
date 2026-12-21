import type { Server as HttpServer } from 'node:http';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { codeDocuments, messages, sessions } from '../db/schema.ts';
import { resolveUserFromToken, type AuthenticatedUser } from './auth.ts';
import {
  applyClientUpdate,
  applyRemoteBusUpdate,
  encodeFullStateBase64,
  flushSessionDocs,
  purgeSessionDocs,
} from './yjsManager.ts';
import {
  onBusMessage,
  publishBusMessage,
  startRealtimeBus,
  type BusEnvelope,
} from './realtimeBus.ts';
import { normalizeLanguage } from '../lib/languages.ts';
import { purgeSessionExecutions } from './codeRunner.ts';
import type {
  CodeExecutionResult,
  CodeExecutionStartedEvent,
  ParticipantPresence,
  SessionMessage,
  SessionSummary,
} from '../lib/types.ts';

interface SocketData {
  user: AuthenticatedUser;
  joinedSessions: Set<string>;
}

interface InternalPresence extends ParticipantPresence {
  remote?: boolean;
}

interface CachedAwarenessEntry {
  userId: number;
  socketId: string;
  clientIds: number[];
  updateBase64: string;
  updatedAt: number;
}

let ioInstance: SocketIOServer | null = null;
const roomPresence = new Map<string, Map<string, InternalPresence>>();
// Track latest Yjs Awareness frame per room -> filename -> userId for instant reconnect sync
const roomAwareness = new Map<string, Map<string, Map<number, CachedAwarenessEntry>>>();
// Track exact awareness clientIds owned by each socketId for clean disconnect removal
const socketAwarenessClients = new Map<string, Map<string, Set<number>>>();
let busUnsub: (() => void) | null = null;

function roomName(publicId: string): string {
  return `session:${publicId}`;
}

function userRoomName(userId: number): string {
  return `user:${userId}`;
}

function getParticipantColor(role: 'mentor' | 'student'): string {
  return role === 'mentor' ? '#3765F5' : '#FF7139';
}

function stripInternal(p: InternalPresence): ParticipantPresence {
  const { remote: _remote, ...clean } = p;
  return clean;
}

function serializePresence(publicId: string): ParticipantPresence[] {
  const map = roomPresence.get(publicId);
  return map ? Array.from(map.values()).map(stripInternal) : [];
}

function getLocalPresence(publicId: string): ParticipantPresence[] {
  const map = roomPresence.get(publicId);
  if (!map) return [];
  return Array.from(map.values())
    .filter((p) => !p.remote)
    .map(stripInternal);
}

function upsertPresenceEntry(
  publicId: string,
  participant: ParticipantPresence,
  remote: boolean,
): void {
  if (!roomPresence.has(publicId)) {
    roomPresence.set(publicId, new Map());
  }
  const map = roomPresence.get(publicId)!;
  // Remove stale socket entries for the same user (e.g. reconnect or cross-tab refresh)
  for (const [sid, existing] of map.entries()) {
    if (existing.userId === participant.userId && sid !== participant.socketId) {
      map.delete(sid);
    }
  }
  map.set(participant.socketId, { ...participant, remote });
}

function localEmitRoom(publicId: string, event: string, payload: unknown): void {
  ioInstance?.to(roomName(publicId)).emit(event, payload);
}

function localEmitRoomExcept(
  publicId: string,
  event: string,
  payload: unknown,
  excludeSocketId?: string,
): void {
  if (!ioInstance) return;
  const room = roomName(publicId);
  if (excludeSocketId) {
    ioInstance.to(room).except(excludeSocketId).emit(event, payload);
  } else {
    ioInstance.to(room).emit(event, payload);
  }
}

function localEmitUser(userId: number, event: string, payload: unknown): void {
  ioInstance?.to(userRoomName(userId)).emit(event, payload);
}

function emitRoom(publicId: string, event: string, payload: unknown): void {
  localEmitRoom(publicId, event, payload);
  void publishBusMessage({ kind: 'emit_room', publicId, event, payload });
}

function emitRoomExcept(
  publicId: string,
  event: string,
  payload: unknown,
  excludeSocketId: string,
): void {
  localEmitRoomExcept(publicId, event, payload, excludeSocketId);
  void publishBusMessage({
    kind: 'emit_room_except',
    publicId,
    event,
    payload,
    excludeSocketId,
  });
}

export function getIO(): SocketIOServer | null {
  return ioInstance;
}

export function emitToUser(
  userId: number | null | undefined,
  event: string,
  payload: unknown,
): void {
  if (!userId) return;
  localEmitUser(userId, event, payload);
  void publishBusMessage({ kind: 'emit_user', userId, event, payload });
}

function handleBusEnvelope(env: BusEnvelope): void {
  if (!ioInstance) return;
  switch (env.kind) {
    case 'emit_room':
      if (env.publicId && env.event) {
        localEmitRoom(env.publicId, env.event, env.payload);
      }
      break;
    case 'emit_room_except':
      if (env.publicId && env.event) {
        localEmitRoomExcept(
          env.publicId,
          env.event,
          env.payload,
          env.excludeSocketId,
        );
      }
      break;
    case 'emit_user':
      if (env.userId && env.event) {
        localEmitUser(env.userId, env.event, env.payload);
      }
      break;
    case 'presence_upsert':
      if (env.publicId && env.participant) {
        const p = env.participant as ParticipantPresence;
        upsertPresenceEntry(env.publicId, p, true);
        localEmitRoom(env.publicId, 'presence:update', {
          publicId: env.publicId,
          participants: serializePresence(env.publicId),
        });
        localEmitRoom(env.publicId, 'webrtc:media-state', {
          publicId: env.publicId,
          userId: p.userId,
          audioEnabled: Boolean(p.audioEnabled),
          videoEnabled: Boolean(p.videoEnabled),
        });
      }
      break;
    case 'presence_hello':
      if (env.publicId && env.participant) {
        const p = env.participant as ParticipantPresence;
        upsertPresenceEntry(env.publicId, p, true);
        localEmitRoom(env.publicId, 'presence:update', {
          publicId: env.publicId,
          participants: serializePresence(env.publicId),
        });
        localEmitRoom(env.publicId, 'webrtc:media-state', {
          publicId: env.publicId,
          userId: p.userId,
          audioEnabled: Boolean(p.audioEnabled),
          videoEnabled: Boolean(p.videoEnabled),
        });
        localEmitRoom(env.publicId, 'webrtc:peer-joined', {
          publicId: env.publicId,
          userId: p.userId,
          role: p.role,
          socketId: p.socketId,
        });
        const localPeers = getLocalPresence(env.publicId);
        if (localPeers.length > 0) {
          void publishBusMessage({
            kind: 'presence_reply',
            publicId: env.publicId,
            participants: localPeers,
          });
        }
      }
      break;
    case 'presence_reply':
      if (env.publicId && Array.isArray(env.participants)) {
        for (const raw of env.participants) {
          upsertPresenceEntry(env.publicId, raw as ParticipantPresence, true);
        }
        localEmitRoom(env.publicId, 'presence:update', {
          publicId: env.publicId,
          participants: serializePresence(env.publicId),
        });
      }
      break;
    case 'presence_remove':
      if (env.publicId && env.socketId) {
        const map = roomPresence.get(env.publicId);
        if (map && map.delete(env.socketId)) {
          localEmitRoom(env.publicId, 'presence:update', {
            publicId: env.publicId,
            participants: serializePresence(env.publicId),
          });
          localEmitRoom(env.publicId, 'webrtc:peer-left', {
            publicId: env.publicId,
            userId: env.userId,
          });
          if (map.size === 0) roomPresence.delete(env.publicId);
        }
      }
      break;
    case 'yjs_update':
      if (env.sessionId && env.filename && env.updateBase64) {
        const bytes = Buffer.from(env.updateBase64, 'base64');
        applyRemoteBusUpdate(env.sessionId, env.filename, new Uint8Array(bytes));
      }
      break;
    case 'room_terminate':
      if (env.publicId) {
        const room = roomName(env.publicId);
        if (env.sessionId) purgeSessionDocs(env.sessionId);
        roomPresence.delete(env.publicId);
        roomAwareness.delete(env.publicId);
        purgeSessionExecutions(env.publicId);
        setTimeout(() => {
          ioInstance?.in(room).socketsLeave(room);
        }, 220);
      }
      break;
  }
}

export function emitSessionUpdated(
  session: SessionSummary,
  mentorId: number,
  studentId: number | null,
): void {
  const payload = {
    publicId: session.publicId,
    status: session.status,
    sharedCodingEnabled: session.sharedCodingEnabled,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    student: session.student,
    session,
  };
  emitRoom(session.publicId, 'session:updated', payload);
  emitRoom(session.publicId, 'session:status-updated', payload);
  emitToUser(mentorId, 'session:updated', payload);
  emitToUser(mentorId, 'session:status-updated', payload);
  if (studentId) {
    emitToUser(studentId, 'session:updated', payload);
    emitToUser(studentId, 'session:status-updated', payload);
  }
}

export function emitSessionUnassigned(
  publicId: string,
  previousStudentId: number,
): void {
  emitToUser(previousStudentId, 'session:unassigned', { publicId });
}

export function emitSessionScheduled(
  session: SessionSummary,
  mentorId: number,
  studentId: number | null,
): void {
  const payload = { session };
  const statusPayload = {
    publicId: session.publicId,
    status: session.status,
    student: session.student,
    session,
  };
  emitToUser(mentorId, 'session:scheduled', payload);
  emitToUser(mentorId, 'session:updated', statusPayload);
  emitToUser(mentorId, 'session:status-updated', statusPayload);
  if (studentId) {
    emitToUser(studentId, 'session:scheduled', payload);
    emitToUser(studentId, 'session:updated', statusPayload);
    emitToUser(studentId, 'session:status-updated', statusPayload);
  }
}

export function emitSessionStarted(
  publicId: string,
  mentorId: number,
  studentId: number | null,
  startedAtIso: string,
  summary?: SessionSummary,
): void {
  const payload = {
    publicId,
    status: 'live' as const,
    startedAt: startedAtIso,
    ...(summary ? { session: summary, student: summary.student } : {}),
  };
  emitRoom(publicId, 'session:state', payload);
  emitRoom(publicId, 'session:started', payload);
  emitRoom(publicId, 'session:updated', payload);
  emitRoom(publicId, 'session:status-updated', payload);
  emitToUser(mentorId, 'session:started', payload);
  emitToUser(mentorId, 'session:updated', payload);
  emitToUser(mentorId, 'session:status-updated', payload);
  if (studentId) {
    emitToUser(studentId, 'session:started', payload);
    emitToUser(studentId, 'session:updated', payload);
    emitToUser(studentId, 'session:status-updated', payload);
  }
}

export function emitSessionJoined(
  publicId: string,
  mentorId: number,
  studentId: number | null,
  status: string,
  studentName: string,
  summary?: SessionSummary,
): void {
  const payload = {
    publicId,
    status,
    studentId,
    studentName,
    student: summary?.student ?? null,
    ...(summary ? { session: summary } : {}),
  };
  emitRoom(publicId, 'session:state', { publicId, status });
  emitRoom(publicId, 'session:joined', payload);
  emitRoom(publicId, 'session:updated', payload);
  emitRoom(publicId, 'session:status-updated', payload);
  emitToUser(mentorId, 'session:joined', payload);
  emitToUser(mentorId, 'session:updated', payload);
  emitToUser(mentorId, 'session:status-updated', payload);
  if (studentId) {
    emitToUser(studentId, 'session:joined', payload);
    emitToUser(studentId, 'session:updated', payload);
    emitToUser(studentId, 'session:status-updated', payload);
  }
}

export function emitSessionStateUpdate(
  publicId: string,
  payload: {
    status?: string;
    sharedCodingEnabled?: boolean;
    startedAt?: string | null;
    endedAt?: string | null;
    activeLanguage?: string;
  },
  mentorId?: number,
  studentId?: number | null,
): void {
  const full = { publicId, ...payload };
  emitRoom(publicId, 'session:state', full);
  emitRoom(publicId, 'session:status-updated', full);
  if (mentorId) emitToUser(mentorId, 'session:status-updated', full);
  if (studentId) emitToUser(studentId, 'session:status-updated', full);
}

export function emitSessionEditingChanged(
  publicId: string,
  enabled: boolean,
  mentorId: number,
  studentId: number | null,
  summary?: SessionSummary,
): void {
  const eventName = enabled
    ? 'session:editing-enabled'
    : 'session:editing-disabled';
  const permissionPayload = {
    publicId,
    sharedCodingEnabled: enabled,
  };
  const dashboardPayload = {
    publicId,
    sharedCodingEnabled: enabled,
    ...(summary ? { session: summary, status: summary.status } : {}),
  };
  emitRoom(publicId, eventName, permissionPayload);
  emitToUser(mentorId, 'session:updated', dashboardPayload);
  emitToUser(mentorId, 'session:status-updated', dashboardPayload);
  if (studentId) {
    emitToUser(studentId, 'session:updated', dashboardPayload);
    emitToUser(studentId, 'session:status-updated', dashboardPayload);
  }
}

export function emitLanguageChange(
  publicId: string,
  filename: string,
  language: string,
): void {
  emitRoom(publicId, 'code:language-change', {
    publicId,
    filename,
    language,
  });
}

export function emitSessionMessage(
  publicId: string,
  message: SessionMessage,
): void {
  emitRoom(publicId, 'chat:message', message);
}

export function emitDocumentListChange(publicId: string): void {
  emitRoom(publicId, 'code:files-changed', { publicId });
}

export function emitExecutionStarted(
  publicId: string,
  event: CodeExecutionStartedEvent,
): void {
  emitRoom(publicId, 'code:execution-started', event);
}

export function emitExecutionResult(
  publicId: string,
  result: CodeExecutionResult,
): void {
  emitRoom(publicId, 'code:execution-result', result);
}

function removeSocketAwareness(
  publicId: string,
  socketId: string,
  userId: number,
): void {
  const byRoom = socketAwarenessClients.get(socketId);
  const ownedIds = byRoom?.get(publicId);
  if (byRoom) {
    byRoom.delete(publicId);
    if (byRoom.size === 0) {
      socketAwarenessClients.delete(socketId);
    }
  }

  const clientIds = ownedIds ? Array.from(ownedIds) : [];
  const fileMap = roomAwareness.get(publicId);
  if (fileMap) {
    for (const [filename, userMap] of fileMap.entries()) {
      const cached = userMap.get(userId);
      if (cached && cached.socketId === socketId) {
        for (const cid of cached.clientIds) {
          if (!clientIds.includes(cid)) clientIds.push(cid);
        }
        userMap.delete(userId);
        if (userMap.size === 0) {
          fileMap.delete(filename);
        }
      }
    }
    if (fileMap.size === 0) {
      roomAwareness.delete(publicId);
    }
  }

  if (clientIds.length > 0) {
    emitRoomExcept(
      publicId,
      'code:awareness-remove',
      { publicId, userId, clientIds },
      socketId,
    );
  }
}

export function terminateSessionRoom(
  publicId: string,
  endedAtIso: string,
  mentorId?: number,
  studentId?: number | null,
): void {
  const io = ioInstance;
  if (!io) return;
  const room = roomName(publicId);
  const payload = {
    publicId,
    status: 'ended' as const,
    sharedCodingEnabled: false,
    endedAt: endedAtIso,
    message: 'This meeting has ended. Temporary chat and code have been cleared.',
  };

  emitRoom(publicId, 'session:ended', payload);
  emitRoom(publicId, 'session:state', payload);
  emitRoom(publicId, 'session:updated', payload);
  emitRoom(publicId, 'session:status-updated', payload);
  if (mentorId) {
    emitToUser(mentorId, 'session:ended', payload);
    emitToUser(mentorId, 'session:updated', payload);
    emitToUser(mentorId, 'session:status-updated', payload);
  }
  if (studentId) {
    emitToUser(studentId, 'session:ended', payload);
    emitToUser(studentId, 'session:updated', payload);
    emitToUser(studentId, 'session:status-updated', payload);
  }
  roomPresence.delete(publicId);
  roomAwareness.delete(publicId);
  purgeSessionExecutions(publicId);
  void publishBusMessage({
    kind: 'room_terminate',
    publicId,
    endedAtIso,
    status: 'ended',
  });

  setTimeout(() => {
    io.in(room).socketsLeave(room);
  }, 220);
}

export function emitSessionCancelled(
  publicId: string,
  cancelledAtIso: string,
  mentorId: number,
  studentId: number | null,
  summary?: SessionSummary,
): void {
  const io = ioInstance;
  if (!io) return;
  const room = roomName(publicId);
  const payload = {
    publicId,
    status: 'cancelled' as const,
    sharedCodingEnabled: false,
    endedAt: cancelledAtIso,
    message: 'This meeting has been cancelled by the mentor.',
    ...(summary ? { session: summary } : {}),
  };

  emitRoom(publicId, 'session:cancelled', payload);
  emitRoom(publicId, 'session:state', payload);
  emitRoom(publicId, 'session:updated', payload);
  emitRoom(publicId, 'session:status-updated', payload);
  emitToUser(mentorId, 'session:cancelled', payload);
  emitToUser(mentorId, 'session:updated', payload);
  emitToUser(mentorId, 'session:status-updated', payload);
  if (studentId) {
    emitToUser(studentId, 'session:cancelled', payload);
    emitToUser(studentId, 'session:updated', payload);
    emitToUser(studentId, 'session:status-updated', payload);
  }
  roomPresence.delete(publicId);
  roomAwareness.delete(publicId);
  purgeSessionExecutions(publicId);
  void publishBusMessage({
    kind: 'room_terminate',
    publicId,
    endedAtIso: cancelledAtIso,
    status: 'cancelled',
  });

  setTimeout(() => {
    io.in(room).socketsLeave(room);
  }, 220);
}

async function fetchAuthorizedSession(publicId: string, userId: number) {
  const rows = await db
    .select()
    .from(sessions)
    .where(eq(sessions.publicId, publicId))
    .limit(1);
  const session = rows[0];
  if (!session) return { error: 'Meeting not found.', session: null };
  const isParticipant =
    session.mentorId === userId || session.studentId === userId;
  if (!isParticipant) {
    return { error: 'Access denied for this meeting.', session: null };
  }
  return { error: null, session };
}

export function initSocketServer(
  httpServer: HttpServer,
  allowedOrigins: (
    origin: string | undefined,
    cb: (err: Error | null, allow?: boolean) => void,
  ) => void,
): SocketIOServer {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    maxHttpBufferSize: 1_000_000,
    allowEIO3: false,
    pingInterval: 20_000,
    pingTimeout: 25_000,
  });
  ioInstance = io;

  // Start PostgreSQL LISTEN/NOTIFY cross-instance bus so ais-dev, ais-pre, and
  // scaled Cloud Run instances all deliver Socket.IO events in real time.
  startRealtimeBus();
  busUnsub?.();
  busUnsub = onBusMessage(handleBusEnvelope);

  io.use(async (socket, next) => {
    try {
      const token =
        typeof socket.handshake.auth?.['token'] === 'string'
          ? socket.handshake.auth['token']
          : '';
      if (!token) {
        next(new Error('Authentication required'));
        return;
      }
      const user = await resolveUserFromToken(token);
      if (!user) {
        next(new Error('Invalid authentication token'));
        return;
      }
      (socket.data as SocketData).user = user;
      (socket.data as SocketData).joinedSessions = new Set<string>();
      next();
    } catch (err) {
      console.error('Socket auth error:', err);
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    const user = data.user;

    void socket.join(userRoomName(user.id));

    socket.on(
      'session:join',
      async (
        payload: {
          publicId?: string;
          audioEnabled?: boolean;
          videoEnabled?: boolean;
        },
        ack?: (res: {
          ok: boolean;
          code?: string;
          error?: string;
          status?: string;
          sharedCodingEnabled?: boolean;
          activeLanguage?: string;
          startedAt?: string | null;
          participants?: ParticipantPresence[];
        }) => void,
      ) => {
        try {
          const publicId =
            typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
          if (!publicId) {
            ack?.({ ok: false, error: 'Missing meeting identifier.' });
            return;
          }
          const { error, session } = await fetchAuthorizedSession(publicId, user.id);
          if (error || !session) {
            ack?.({ ok: false, code: 'FORBIDDEN', error: error ?? 'Unauthorized.' });
            return;
          }
          if (session.status === 'ended' || session.status === 'cancelled') {
            ack?.({
              ok: false,
              code: session.status === 'cancelled' ? 'CANCELLED' : 'ENDED',
              error:
                session.status === 'cancelled'
                  ? 'This meeting has been cancelled.'
                  : 'This meeting has already completed.',
            });
            return;
          }
          if (user.id !== session.mentorId && session.status !== 'live') {
            ack?.({
              ok: false,
              code: 'NOT_STARTED',
              status: session.status,
              error: 'Waiting for your mentor to start the session.',
            });
            return;
          }

          const room = roomName(publicId);
          await socket.join(room);
          data.joinedSessions.add(publicId);

          const participant: ParticipantPresence = {
            userId: user.id,
            name: user.name,
            role: user.role,
            avatarColor: user.avatarColor,
            avatarStyle: user.avatarStyle,
            color: getParticipantColor(user.role),
            socketId: socket.id,
            audioEnabled:
              typeof payload?.audioEnabled === 'boolean'
                ? payload.audioEnabled
                : false,
            videoEnabled:
              typeof payload?.videoEnabled === 'boolean'
                ? payload.videoEnabled
                : false,
          };
          upsertPresenceEntry(publicId, participant, false);

          const participants = serializePresence(publicId);
          localEmitRoom(publicId, 'presence:update', { publicId, participants });
          localEmitRoomExcept(
            publicId,
            'webrtc:media-state',
            {
              publicId,
              userId: user.id,
              audioEnabled: participant.audioEnabled,
              videoEnabled: participant.videoEnabled,
            },
            socket.id,
          );
          localEmitRoomExcept(
            publicId,
            'webrtc:peer-joined',
            {
              publicId,
              userId: user.id,
              role: user.role,
              socketId: socket.id,
            },
            socket.id,
          );
          void publishBusMessage({
            kind: 'presence_hello',
            publicId,
            participant,
          });

          if (user.id !== session.mentorId) {
            emitToUser(session.mentorId, 'session:joined', {
              publicId,
              status: session.status,
              studentId: user.id,
              studentName: user.name,
            });
          }

          ack?.({
            ok: true,
            status: session.status,
            sharedCodingEnabled: session.sharedCodingEnabled,
            activeLanguage: session.activeLanguage,
            startedAt: session.startedAt ? session.startedAt.toISOString() : null,
            participants,
          });
        } catch (err) {
          console.error('session:join error:', err);
          ack?.({ ok: false, error: 'Could not join meeting room.' });
        }
      },
    );

    socket.on('session:leave', (payload: { publicId?: string }) => {
      const publicId =
        typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
      if (!publicId) return;
      void socket.leave(roomName(publicId));
      data.joinedSessions.delete(publicId);
      removeSocketAwareness(publicId, socket.id, user.id);
      const map = roomPresence.get(publicId);
      if (map) {
        map.delete(socket.id);
        localEmitRoom(publicId, 'presence:update', {
          publicId,
          participants: serializePresence(publicId),
        });
        localEmitRoomExcept(
          publicId,
          'webrtc:peer-left',
          { publicId, userId: user.id },
          socket.id,
        );
        if (map.size === 0) roomPresence.delete(publicId);
      }
      void publishBusMessage({
        kind: 'presence_remove',
        publicId,
        socketId: socket.id,
        userId: user.id,
      });
    });

    socket.on(
      'code:sync-request',
      async (
        payload: { publicId?: string; filename?: string },
        ack?: (res: {
          ok: boolean;
          code?: string;
          stateBase64?: string;
          sharedCodingEnabled?: boolean;
          status?: string;
          error?: string;
        }) => void,
      ) => {
        try {
          const publicId =
            typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
          const filename =
            typeof payload?.filename === 'string' ? payload.filename.trim() : '';
          if (!publicId || !filename) {
            ack?.({ ok: false, code: 'INVALID_PAYLOAD', error: 'Missing document identifier.' });
            return;
          }
          const { error, session } = await fetchAuthorizedSession(publicId, user.id);
          if (
            error ||
            !session ||
            session.status === 'ended' ||
            session.status === 'cancelled'
          ) {
            ack?.({ ok: false, code: 'FORBIDDEN', error: 'Document is unavailable.' });
            return;
          }
          if (user.id !== session.mentorId && session.status !== 'live') {
            ack?.({ ok: false, code: 'NOT_LIVE', error: 'Meeting has not started yet.' });
            return;
          }
          const stateBase64 = await encodeFullStateBase64(session.id, filename);
          if (stateBase64 === null) {
            ack?.({ ok: false, code: 'DOC_NOT_FOUND', error: 'Document not found.' });
            return;
          }
          ack?.({
            ok: true,
            stateBase64,
            sharedCodingEnabled: session.sharedCodingEnabled,
            status: session.status,
          });
        } catch (err) {
          console.error('code:sync-request error:', err);
          ack?.({ ok: false, code: 'SERVER_ERROR', error: 'Sync failed.' });
        }
      },
    );

    socket.on(
      'code:update',
      async (
        payload: { publicId?: string; filename?: string; updateBase64?: string },
        ack?: (res: { ok: boolean; code?: string; error?: string }) => void,
      ) => {
        try {
          const publicId =
            typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
          const filename =
            typeof payload?.filename === 'string' ? payload.filename.trim() : '';
          const updateBase64 =
            typeof payload?.updateBase64 === 'string' ? payload.updateBase64 : '';
          if (!publicId || !filename || !updateBase64) {
            ack?.({ ok: false, code: 'INVALID_PAYLOAD', error: 'Invalid code update.' });
            return;
          }

          const { error, session } = await fetchAuthorizedSession(publicId, user.id);
          if (error || !session) {
            ack?.({ ok: false, code: 'FORBIDDEN', error: error ?? 'Unauthorized.' });
            return;
          }
          if (session.status !== 'live') {
            ack?.({ ok: false, code: 'NOT_LIVE', error: 'Meeting must be live to edit code.' });
            return;
          }
          if (user.id !== session.mentorId && !session.sharedCodingEnabled) {
            ack?.({
              ok: false,
              code: 'EDITING_DISABLED',
              error: 'Shared coding is currently paused by the mentor.',
            });
            return;
          }

          const rawBytes = Buffer.from(updateBase64, 'base64');
          if (rawBytes.length === 0 || rawBytes.length > 500_000) {
            ack?.({ ok: false, code: 'INVALID_PAYLOAD', error: 'Update payload out of bounds.' });
            return;
          }

          const applied = await applyClientUpdate(
            session.id,
            filename,
            new Uint8Array(rawBytes),
          );
          if (!applied) {
            ack?.({ ok: false, code: 'DOC_NOT_FOUND', error: 'Document not found.' });
            return;
          }

          const updatePayload = {
            publicId,
            filename,
            updateBase64,
            fromUserId: user.id,
          };
          void publishBusMessage({
            kind: 'yjs_update',
            sessionId: session.id,
            filename,
            updateBase64,
          });
          emitRoomExcept(publicId, 'code:update', updatePayload, socket.id);
          ack?.({ ok: true });
        } catch (err) {
          console.error('code:update error:', err);
          ack?.({ ok: false, code: 'SERVER_ERROR', error: 'Failed to apply edit.' });
        }
      },
    );

    // Yjs Awareness protocol relay for independent multi-user cursors & selections
    socket.on(
      'code:awareness',
      (payload: {
        publicId?: string;
        filename?: string;
        updateBase64?: string;
        clientIds?: number[];
      }) => {
        const publicId =
          typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
        const filename =
          typeof payload?.filename === 'string' ? payload.filename.trim() : '';
        const updateBase64 =
          typeof payload?.updateBase64 === 'string' ? payload.updateBase64 : '';
        if (!publicId || !filename || !updateBase64) return;
        if (updateBase64.length > 32_000) return;
        if (!data.joinedSessions.has(publicId)) return;

        const cleanClientIds = Array.isArray(payload.clientIds)
          ? payload.clientIds
              .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
              .slice(0, 8)
          : [];

        if (cleanClientIds.length > 0) {
          let byRoom = socketAwarenessClients.get(socket.id);
          if (!byRoom) {
            byRoom = new Map();
            socketAwarenessClients.set(socket.id, byRoom);
          }
          let idSet = byRoom.get(publicId);
          if (!idSet) {
            idSet = new Set();
            byRoom.set(publicId, idSet);
          }
          for (const cid of cleanClientIds) idSet.add(cid);
        }

        let fileMap = roomAwareness.get(publicId);
        if (!fileMap) {
          fileMap = new Map();
          roomAwareness.set(publicId, fileMap);
        }
        let userMap = fileMap.get(filename);
        if (!userMap) {
          userMap = new Map();
          fileMap.set(filename, userMap);
        }
        userMap.set(user.id, {
          userId: user.id,
          socketId: socket.id,
          clientIds: cleanClientIds,
          updateBase64,
          updatedAt: Date.now(),
        });

        emitRoomExcept(
          publicId,
          'code:awareness',
          {
            publicId,
            filename,
            userId: user.id,
            role: user.role,
            name: user.name,
            color: getParticipantColor(user.role),
            updateBase64,
            clientIds: cleanClientIds,
          },
          socket.id,
        );
      },
    );

    socket.on(
      'code:awareness-sync-request',
      (
        payload: { publicId?: string; filename?: string },
        ack?: (res: {
          ok: boolean;
          updates?: Array<{
            userId: number;
            filename: string;
            updateBase64: string;
            clientIds: number[];
          }>;
        }) => void,
      ) => {
        const publicId =
          typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
        const filename =
          typeof payload?.filename === 'string' ? payload.filename.trim() : '';
        if (!publicId || !filename || !data.joinedSessions.has(publicId)) {
          ack?.({ ok: false, updates: [] });
          return;
        }
        const userMap = roomAwareness.get(publicId)?.get(filename);
        const updates: Array<{
          userId: number;
          filename: string;
          updateBase64: string;
          clientIds: number[];
        }> = [];
        if (userMap) {
          for (const entry of userMap.values()) {
            if (entry.userId !== user.id) {
              updates.push({
                userId: entry.userId,
                filename,
                updateBase64: entry.updateBase64,
                clientIds: entry.clientIds,
              });
            }
          }
        }
        ack?.({ ok: true, updates });
      },
    );

    socket.on(
      'code:cursor',
      (payload: {
        publicId?: string;
        filename?: string;
        lineNumber?: number;
        column?: number;
        selectionEndLineNumber?: number;
        selectionEndColumn?: number;
      }) => {
        const publicId =
          typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
        if (!publicId || !data.joinedSessions.has(publicId)) return;
        const map = roomPresence.get(publicId);
        const me = map?.get(socket.id);
        if (!me) return;

        const cursor = {
          filename:
            typeof payload.filename === 'string' ? payload.filename : 'main.js',
          lineNumber: Math.max(1, Number(payload.lineNumber) || 1),
          column: Math.max(1, Number(payload.column) || 1),
          selectionEndLineNumber:
            Number(payload.selectionEndLineNumber) || undefined,
          selectionEndColumn: Number(payload.selectionEndColumn) || undefined,
        };
        me.cursor = cursor;
        emitRoomExcept(
          publicId,
          'code:cursor',
          {
            publicId,
            userId: user.id,
            name: user.name,
            role: user.role,
            color: me.color,
            cursor,
          },
          socket.id,
        );
      },
    );

    socket.on(
      'code:language-change',
      async (
        payload: {
          publicId?: string;
          filename?: string;
          language?: string;
        },
        ack?: (res: { ok: boolean; language?: string; error?: string }) => void,
      ) => {
        try {
          const publicId =
            typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
          const filename =
            typeof payload?.filename === 'string' ? payload.filename.trim() : '';
          const language = normalizeLanguage(payload?.language);
          if (!publicId || !filename) {
            ack?.({ ok: false, error: 'Missing file identifier.' });
            return;
          }
          const { error, session } = await fetchAuthorizedSession(publicId, user.id);
          if (error || !session || session.status !== 'live') {
            ack?.({ ok: false, error: 'Meeting must be live.' });
            return;
          }
          if (user.id !== session.mentorId && !session.sharedCodingEnabled) {
            ack?.({
              ok: false,
              error: 'Only the mentor can change the language right now.',
            });
            return;
          }

          await db
            .update(codeDocuments)
            .set({ language, updatedAt: new Date() })
            .where(
              and(
                eq(codeDocuments.sessionId, session.id),
                eq(codeDocuments.filename, filename),
              ),
            );
          await db
            .update(sessions)
            .set({ activeLanguage: language, updatedAt: new Date() })
            .where(eq(sessions.id, session.id));

          emitLanguageChange(publicId, filename, language);
          ack?.({ ok: true, language });
        } catch (err) {
          console.error('code:language-change error:', err);
          ack?.({ ok: false, error: 'Could not update language.' });
        }
      },
    );

    socket.on(
      'chat:send',
      async (
        payload: { publicId?: string; content?: string; clientTempId?: string },
        ack?: (res: {
          ok: boolean;
          message?: SessionMessage;
          error?: string;
        }) => void,
      ) => {
        try {
          const publicId =
            typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
          const content =
            typeof payload?.content === 'string' ? payload.content.trim() : '';
          const clientTempId =
            typeof payload?.clientTempId === 'string'
              ? payload.clientTempId.trim().slice(0, 64)
              : null;

          if (!publicId || !content) {
            ack?.({ ok: false, error: 'Message cannot be empty.' });
            return;
          }
          if (content.length > 2000) {
            ack?.({ ok: false, error: 'Message is too long (max 2000 chars).' });
            return;
          }
          const { error, session } = await fetchAuthorizedSession(publicId, user.id);
          if (error || !session) {
            ack?.({ ok: false, error: error ?? 'Unauthorized.' });
            return;
          }
          if (session.status === 'ended' || session.status === 'cancelled') {
            ack?.({
              ok: false,
              error:
                session.status === 'cancelled'
                  ? 'This meeting has been cancelled.'
                  : 'This meeting has ended.',
            });
            return;
          }
          if (user.id !== session.mentorId && session.status !== 'live') {
            ack?.({ ok: false, error: 'Waiting for your mentor to start.' });
            return;
          }

          if (clientTempId) {
            const existing = await db
              .select()
              .from(messages)
              .where(
                and(
                  eq(messages.sessionId, session.id),
                  eq(messages.clientTempId, clientTempId),
                ),
              )
              .limit(1);
            if (existing[0]) {
              const dup: SessionMessage = {
                id: existing[0].id,
                sessionPublicId: publicId,
                senderId: user.id,
                senderName: user.name,
                senderRole: user.role,
                senderAvatarColor: user.avatarColor,
                senderAvatarStyle: user.avatarStyle,
                type: 'chat',
                content: existing[0].content,
                clientTempId,
                createdAt: existing[0].createdAt.toISOString(),
              };
              ack?.({ ok: true, message: dup });
              return;
            }
          }

          const inserted = await db
            .insert(messages)
            .values({
              sessionId: session.id,
              senderId: user.id,
              type: 'chat',
              content,
              clientTempId: clientTempId || null,
            })
            .returning();

          const msg: SessionMessage = {
            id: inserted[0]!.id,
            sessionPublicId: publicId,
            senderId: user.id,
            senderName: user.name,
            senderRole: user.role,
            senderAvatarColor: user.avatarColor,
            senderAvatarStyle: user.avatarStyle,
            type: 'chat',
            content: inserted[0]!.content,
            clientTempId,
            createdAt: inserted[0]!.createdAt.toISOString(),
          };
          emitRoom(publicId, 'chat:message', msg);
          ack?.({ ok: true, message: msg });
        } catch (err) {
          console.error('chat:send error:', err);
          ack?.({ ok: false, error: 'Failed to send message.' });
        }
      },
    );

    // 1-on-1 call signaling strictly scoped to authorized room members (cross-instance!)
    socket.on(
      'webrtc:offer',
      (
        payload: { publicId?: string; sdp?: unknown },
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        const publicId =
          typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
        if (!publicId || !data.joinedSessions.has(publicId)) {
          ack?.({ ok: false, error: 'Not joined to this meeting room.' });
          return;
        }
        emitRoomExcept(
          publicId,
          'webrtc:offer',
          { publicId, sdp: payload.sdp, fromUserId: user.id },
          socket.id,
        );
        ack?.({ ok: true });
      },
    );

    socket.on(
      'webrtc:answer',
      (
        payload: { publicId?: string; sdp?: unknown },
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        const publicId =
          typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
        if (!publicId || !data.joinedSessions.has(publicId)) {
          ack?.({ ok: false, error: 'Not joined to this meeting room.' });
          return;
        }
        emitRoomExcept(
          publicId,
          'webrtc:answer',
          { publicId, sdp: payload.sdp, fromUserId: user.id },
          socket.id,
        );
        ack?.({ ok: true });
      },
    );

    socket.on(
      'webrtc:ice-candidate',
      (
        payload: { publicId?: string; candidate?: unknown },
        ack?: (res: { ok: boolean; error?: string }) => void,
      ) => {
        const publicId =
          typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
        if (!publicId || !data.joinedSessions.has(publicId)) {
          ack?.({ ok: false, error: 'Not joined to this meeting room.' });
          return;
        }
        emitRoomExcept(
          publicId,
          'webrtc:ice-candidate',
          { publicId, candidate: payload.candidate, fromUserId: user.id },
          socket.id,
        );
        ack?.({ ok: true });
      },
    );

    socket.on(
      'webrtc:media-state',
      (payload: {
        publicId?: string;
        audioEnabled?: boolean;
        videoEnabled?: boolean;
      }) => {
        const publicId =
          typeof payload?.publicId === 'string' ? payload.publicId.trim() : '';
        if (!publicId || !data.joinedSessions.has(publicId)) return;
        const map = roomPresence.get(publicId);
        const me = map?.get(socket.id);
        if (me) {
          if (typeof payload.audioEnabled === 'boolean') {
            me.audioEnabled = payload.audioEnabled;
          }
          if (typeof payload.videoEnabled === 'boolean') {
            me.videoEnabled = payload.videoEnabled;
          }
          const clean = stripInternal(me);
          emitRoomExcept(
            publicId,
            'webrtc:media-state',
            {
              publicId,
              userId: user.id,
              audioEnabled: clean.audioEnabled,
              videoEnabled: clean.videoEnabled,
            },
            socket.id,
          );
          localEmitRoom(publicId, 'presence:update', {
            publicId,
            participants: serializePresence(publicId),
          });
          void publishBusMessage({
            kind: 'presence_upsert',
            publicId,
            participant: clean,
          });
        }
      },
    );

    socket.on('disconnect', async () => {
      for (const publicId of data.joinedSessions) {
        removeSocketAwareness(publicId, socket.id, user.id);
        const map = roomPresence.get(publicId);
        if (map) {
          map.delete(socket.id);
          localEmitRoom(publicId, 'presence:update', {
            publicId,
            participants: serializePresence(publicId),
          });
          localEmitRoomExcept(
            publicId,
            'webrtc:peer-left',
            { publicId, userId: user.id },
            socket.id,
          );
          void publishBusMessage({
            kind: 'presence_remove',
            publicId,
            socketId: socket.id,
            userId: user.id,
          });
          if (map.size === 0) {
            roomPresence.delete(publicId);
            const row = await db
              .select({ id: sessions.id, status: sessions.status })
              .from(sessions)
              .where(eq(sessions.publicId, publicId))
              .limit(1);
            if (
              row[0] &&
              row[0].status !== 'ended' &&
              row[0].status !== 'cancelled'
            ) {
              await flushSessionDocs(row[0].id);
            }
          }
        }
      }
      data.joinedSessions.clear();
    });
  });

  return io;
}
