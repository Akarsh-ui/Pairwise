import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  codeDocuments,
  mentorStudents,
  messages,
  profiles,
  sessions,
  users,
} from '../db/schema.ts';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  requireAuth,
  requireRole,
  signAuthToken,
  verifyFirebaseBearerToken,
  verifyPassword,
  type AuthRequest,
} from './auth.ts';
import {
  encodeInitialYjsStateBase64,
  getStarterCode,
  purgeSessionDocs,
} from './yjsManager.ts';
import {
  emitDocumentListChange,
  emitExecutionResult,
  emitExecutionStarted,
  emitLanguageChange,
  emitSessionCancelled,
  emitSessionEditingChanged,
  emitSessionJoined,
  emitSessionMessage,
  emitSessionScheduled,
  emitSessionStarted,
  emitSessionStateUpdate,
  emitSessionUnassigned,
  emitSessionUpdated,
  terminateSessionRoom,
} from './socket.ts';
import {
  executeInSandbox,
  getSessionExecutionHistory,
  purgeSessionExecutions,
  recordSessionExecution,
} from './codeRunner.ts';
import {
  EXECUTABLE_LANGUAGES,
  LANGUAGE_CATALOG,
  SUPPORTED_LANGUAGES,
  normalizeLanguage,
} from '../lib/languages.ts';
import {
  AVATAR_COLORS,
  AVATAR_STYLES,
  EMAIL_REGEX,
  NAME_REGEX,
  evaluatePassword,
} from '../lib/validation.ts';
import type {
  AvatarColor,
  AvatarStyle,
  SessionMessage,
  SessionStatus,
  SessionSummary,
  SupportedLanguage,
  UserRole,
} from '../lib/types.ts';

const nameSchema = z
  .string()
  .trim()
  .min(2, 'Name must be at least 2 characters.')
  .max(50, 'Name cannot exceed 50 characters.')
  .regex(
    NAME_REGEX,
    'Use letters, spaces, apostrophes, or hyphens only (no numbers).',
  );

const emailSchema = z
  .string()
  .trim()
  .max(120, 'Email address is too long.')
  .regex(EMAIL_REGEX, 'Enter a valid email address.');

const strongPasswordSchema = z
  .string()
  .max(128, 'Password cannot exceed 128 characters.')
  .superRefine((val, ctx) => {
    const check = evaluatePassword(val);
    if (check.error) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: check.error });
    }
  });

const registerSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: strongPasswordSchema,
    confirmPassword: z.string().optional(),
    role: z.enum(['mentor', 'student']),
    acceptedTerms: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.confirmPassword !== undefined &&
      data.password !== data.confirmPassword
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Passwords do not match.',
      });
    }
    if (data.acceptedTerms === false) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['acceptedTerms'],
        message: 'Please acknowledge the terms and privacy notice.',
      });
    }
  });

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required.').max(128),
});

const googleSyncSchema = z.object({
  role: z.enum(['mentor', 'student']).optional(),
  name: z.string().trim().min(2).max(50).optional(),
});

const forgotSchema = z.object({
  email: emailSchema,
});

const resetSchema = z.object({
  token: z.string().min(10),
  password: strongPasswordSchema,
});

const profileSchema = z.object({
  name: nameSchema.optional(),
  headline: z.string().trim().max(120).optional(),
  bio: z.string().trim().max(1000).optional(),
  expertise: z.string().trim().max(240).optional(),
  timezone: z.string().trim().max(64).optional(),
  avatarColor: z.enum(AVATAR_COLORS).optional(),
  avatarStyle: z.enum(AVATAR_STYLES).optional(),
  githubUrl: z
    .string()
    .trim()
    .max(200)
    .refine(
      (val) => !val || /^https?:\/\//i.test(val),
      'URL must start with http:// or https://',
    )
    .optional(),
});

const createSessionSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(120),
  description: z.string().trim().max(600).optional().default(''),
  studentId: z.number().int().positive().nullable().optional(),
  studentEmail: z
    .string()
    .trim()
    .refine((v) => !v || EMAIL_REGEX.test(v), 'Enter a valid student email.')
    .optional()
    .default(''),
  scheduledAt: z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date'),
  durationMinutes: z.number().int().min(15).max(180).default(45),
  language: z.enum(SUPPORTED_LANGUAGES).default('javascript'),
});

const linkStudentSchema = z.object({
  email: emailSchema,
  notes: z.string().trim().max(400).optional().default(''),
});

const assignStudentSchema = z.object({
  studentId: z.number().int().positive().nullable().optional(),
  studentEmail: z
    .string()
    .trim()
    .refine((v) => !v || EMAIL_REGEX.test(v), 'Enter a valid student email.')
    .optional()
    .default(''),
});

const createDocSchema = z.object({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      'Use letters, numbers, dots, underscores, or hyphens.',
    ),
  language: z.enum(SUPPORTED_LANGUAGES).default('javascript'),
});

const toggleSharedSchema = z.object({
  enabled: z.boolean(),
});

function buildInviteUrl(req: AuthRequest, rawToken: string): string {
  const configured = process.env['APP_URL'];
  const base =
    configured && /^https?:\/\//.test(configured)
      ? configured.replace(/\/$/, '')
      : `${req.protocol}://${req.get('host')}`;
  return `${base}/join/${rawToken}`;
}

function handleDbError(res: Response, err: unknown, fallback: string) {
  console.error(fallback, err);
  res.status(500).json({ error: 'Unable to complete request right now.' });
}

/**
 * Crash-recovery cleanup: permanently deletes any ephemeral messages or code
 * documents that might remain for sessions already marked 'ended'.
 */
export async function purgeOrphanedEndedSessionData(): Promise<void> {
  try {
    const endedRows = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(inArray(sessions.status, ['ended', 'cancelled']));
    if (endedRows.length === 0) return;
    const endedIds = endedRows.map((r) => r.id);
    await db.transaction(async (tx) => {
      await tx.delete(messages).where(inArray(messages.sessionId, endedIds));
      await tx
        .delete(codeDocuments)
        .where(inArray(codeDocuments.sessionId, endedIds));
    });
    for (const id of endedIds) {
      purgeSessionDocs(id);
    }
  } catch (err) {
    console.error('Orphaned ended-session cleanup warning:', err);
  }
}

async function addSystemMessage(
  sessionId: number,
  publicId: string,
  content: string,
): Promise<SessionMessage> {
  const [inserted] = await db
    .insert(messages)
    .values({
      sessionId,
      senderId: null,
      type: 'system',
      content,
    })
    .returning();
  const msg: SessionMessage = {
    id: inserted!.id,
    sessionPublicId: publicId,
    senderId: null,
    senderName: 'Pairwise',
    senderRole: null,
    type: 'system',
    content: inserted!.content,
    createdAt: inserted!.createdAt.toISOString(),
  };
  emitSessionMessage(publicId, msg);
  return msg;
}

async function hydrateSessions(
  rows: Array<typeof sessions.$inferSelect>,
): Promise<SessionSummary[]> {
  if (rows.length === 0) return [];
  const userIds = new Set<number>();
  for (const r of rows) {
    userIds.add(r.mentorId);
    if (r.studentId) userIds.add(r.studentId);
  }
  const userRows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      avatarColor: users.avatarColor,
      avatarStyle: users.avatarStyle,
      headline: profiles.headline,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(inArray(users.id, Array.from(userIds)));

  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const now = Date.now();

  return rows.map((r) => {
    const mentor = userMap.get(r.mentorId);
    const student = r.studentId ? userMap.get(r.studentId) : null;
    let status = r.status as SessionStatus;
    if (
      status === 'scheduled' &&
      r.invitationExpiresAt &&
      r.invitationExpiresAt.getTime() < now
    ) {
      status = 'expired';
    }
    const isClosed = status === 'ended' || status === 'cancelled';
    return {
      publicId: r.publicId,
      title: r.title,
      description: isClosed ? '' : r.description,
      scheduledAt: r.scheduledAt.toISOString(),
      durationMinutes: r.durationMinutes,
      status,
      sharedCodingEnabled: isClosed ? false : r.sharedCodingEnabled,
      activeLanguage: normalizeLanguage(r.activeLanguage),
      startedAt: r.startedAt ? r.startedAt.toISOString() : null,
      endedAt: r.endedAt ? r.endedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      mentor: {
        id: r.mentorId,
        name: mentor?.name ?? 'Mentor',
        email: mentor?.email ?? '',
        avatarColor: (mentor?.avatarColor as AvatarColor) || 'cobalt',
        avatarStyle: (mentor?.avatarStyle as AvatarStyle) || 'geometric',
        headline: mentor?.headline ?? '',
      },
      student: student
        ? {
            id: student.id,
            name: student.name,
            email: student.email,
            avatarColor: (student.avatarColor as AvatarColor) || 'tangerine',
            avatarStyle: (student.avatarStyle as AvatarStyle) || 'geometric',
          }
        : null,
      hasInviteLink: !isClosed && Boolean(r.invitationTokenHash),
      inviteExpiresAt:
        !isClosed && r.invitationExpiresAt
          ? r.invitationExpiresAt.toISOString()
          : null,
    };
  });
}

export function createApiRouter(): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  router.get('/config/rtc', requireAuth, (_req, res) => {
    const stunList = (
      process.env['STUN_URLS'] ||
      'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'
    )
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const iceServers: Array<{
      urls: string | string[];
      username?: string;
      credential?: string;
    }> = [{ urls: stunList }];

    const turnUrl = process.env['TURN_URL'];
    const turnUser = process.env['TURN_USERNAME'];
    const turnCred = process.env['TURN_CREDENTIAL'];
    if (turnUrl && turnUser && turnCred) {
      iceServers.push({
        urls: turnUrl.split(',').map((s) => s.trim()),
        username: turnUser,
        credential: turnCred,
      });
    }
    res.json({ iceServers });
  });

  // ---------- Authentication ----------

  router.post('/auth/register', async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' });
      return;
    }
    try {
      const email = parsed.data.email.toLowerCase();
      const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (existing.length > 0) {
        res
          .status(409)
          .json({ error: 'An account with this email is already registered.' });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const uid = `local:${crypto.randomUUID()}`;
      const avatarColor: AvatarColor =
        parsed.data.role === 'mentor' ? 'cobalt' : 'tangerine';

      const [created] = await db
        .insert(users)
        .values({
          uid,
          email,
          name: parsed.data.name,
          role: parsed.data.role,
          passwordHash,
          avatarUrl: null,
          avatarColor,
          avatarStyle: 'geometric',
        })
        .returning({
          id: users.id,
          uid: users.uid,
          email: users.email,
          name: users.name,
          role: users.role,
          avatarColor: users.avatarColor,
          avatarStyle: users.avatarStyle,
          createdAt: users.createdAt,
        });

      await db.insert(profiles).values({
        userId: created!.id,
        headline: '',
        bio: '',
        expertise: '',
        timezone: 'UTC',
        githubUrl: '',
      });

      const token = signAuthToken({ uid: created!.uid, email: created!.email });
      res.status(201).json({
        token,
        user: {
          ...created!,
          role: created!.role as UserRole,
          avatarColor: created!.avatarColor as AvatarColor,
          avatarStyle: created!.avatarStyle as AvatarStyle,
          createdAt: created!.createdAt.toISOString(),
        },
      });
    } catch (err) {
      handleDbError(res, err, 'Register error:');
    }
  });

  router.post('/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' });
      return;
    }
    try {
      const email = parsed.data.email.toLowerCase();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      const user = rows[0];
      if (!user || !user.passwordHash) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const valid = await verifyPassword(parsed.data.password, user.passwordHash);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const token = signAuthToken({ uid: user.uid, email: user.email });
      res.json({
        token,
        user: {
          id: user.id,
          uid: user.uid,
          email: user.email,
          name: user.name,
          role: user.role as UserRole,
          avatarColor: (user.avatarColor as AvatarColor) || 'cobalt',
          avatarStyle: (user.avatarStyle as AvatarStyle) || 'geometric',
          createdAt: user.createdAt.toISOString(),
        },
      });
    } catch (err) {
      handleDbError(res, err, 'Login error:');
    }
  });

  router.post('/auth/google-sync', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Firebase token.' });
      return;
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    const parsed = googleSyncSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile details.' });
      return;
    }
    try {
      const decoded = await verifyFirebaseBearerToken(idToken);
      const uid = decoded.uid;
      const email = (decoded.email || '').toLowerCase();
      if (!email) {
        res.status(400).json({ error: 'Google account has no verified email.' });
        return;
      }

      const existingRows = await db
        .select()
        .from(users)
        .where(or(eq(users.uid, uid), eq(users.email, email)))
        .limit(1);

      if (existingRows[0]) {
        const u = existingRows[0];
        if (u.uid !== uid) {
          res.status(409).json({
            error: 'An account with this email already exists using email sign-in.',
          });
          return;
        }
        res.json({
          needsRoleSelection: false,
          user: {
            id: u.id,
            uid: u.uid,
            email: u.email,
            name: u.name,
            role: u.role as UserRole,
            avatarColor: (u.avatarColor as AvatarColor) || 'cobalt',
            avatarStyle: (u.avatarStyle as AvatarStyle) || 'geometric',
            createdAt: u.createdAt.toISOString(),
          },
        });
        return;
      }

      if (!parsed.data.role) {
        res.json({
          needsRoleSelection: true,
          email,
          name: decoded.name || email.split('@')[0],
        });
        return;
      }

      const displayName =
        parsed.data.name || decoded.name || email.split('@')[0] || 'Pairwise User';
      const avatarColor: AvatarColor =
        parsed.data.role === 'mentor' ? 'cobalt' : 'tangerine';

      const [created] = await db
        .insert(users)
        .values({
          uid,
          email,
          name: displayName,
          role: parsed.data.role,
          avatarUrl: null,
          avatarColor,
          avatarStyle: 'geometric',
        })
        .returning();

      await db.insert(profiles).values({
        userId: created!.id,
        headline: '',
        bio: '',
        expertise: '',
        timezone: 'UTC',
        githubUrl: '',
      });

      res.status(201).json({
        needsRoleSelection: false,
        user: {
          id: created!.id,
          uid: created!.uid,
          email: created!.email,
          name: created!.name,
          role: created!.role as UserRole,
          avatarColor: created!.avatarColor as AvatarColor,
          avatarStyle: created!.avatarStyle as AvatarStyle,
          createdAt: created!.createdAt.toISOString(),
        },
      });
    } catch (err) {
      console.error('Google sync error:', err);
      res.status(401).json({ error: 'Invalid Google sign-in token.' });
    }
  });

  router.post('/auth/forgot-password', async (req, res) => {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? 'Invalid email.' });
      return;
    }
    try {
      const email = parsed.data.email.toLowerCase();
      const rows = await db
        .select({ id: users.id, passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      if (rows[0]?.passwordHash) {
        const rawReset = generateOpaqueToken(24);
        await db
          .update(users)
          .set({
            resetTokenHash: hashToken(rawReset),
            resetTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          })
          .where(eq(users.id, rows[0].id));
      }
      res.json({
        message:
          'If an email/password account matches that address, a password reset link has been generated.',
      });
    } catch (err) {
      handleDbError(res, err, 'Forgot password error:');
    }
  });

  router.post('/auth/reset-password', async (req, res) => {
    const parsed = resetSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' });
      return;
    }
    try {
      const tokenHash = hashToken(parsed.data.token);
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.resetTokenHash, tokenHash))
        .limit(1);
      const user = rows[0];
      if (
        !user ||
        !user.resetTokenExpiresAt ||
        user.resetTokenExpiresAt.getTime() < Date.now()
      ) {
        res.status(400).json({ error: 'Reset link is invalid or has expired.' });
        return;
      }
      const passwordHash = await hashPassword(parsed.data.password);
      await db
        .update(users)
        .set({
          passwordHash,
          resetTokenHash: null,
          resetTokenExpiresAt: null,
        })
        .where(eq(users.id, user.id));
      res.json({ message: 'Your password has been updated. Please sign in.' });
    } catch (err) {
      handleDbError(res, err, 'Reset password error:');
    }
  });

  router.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const u = req.authUser!;
      const profileRows = await db
        .select()
        .from(profiles)
        .where(eq(profiles.userId, u.id))
        .limit(1);
      const p = profileRows[0];
      res.json({
        user: {
          id: u.id,
          uid: u.uid,
          email: u.email,
          name: u.name,
          role: u.role,
          avatarColor: u.avatarColor,
          avatarStyle: u.avatarStyle,
          createdAt: u.createdAt.toISOString(),
          profile: {
            headline: p?.headline ?? '',
            bio: p?.bio ?? '',
            expertise: p?.expertise ?? '',
            timezone: p?.timezone ?? 'UTC',
            githubUrl: p?.githubUrl ?? '',
          },
        },
      });
    } catch (err) {
      handleDbError(res, err, 'Fetch me error:');
    }
  });

  router.put('/profile', requireAuth, async (req: AuthRequest, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' });
      return;
    }
    try {
      const u = req.authUser!;
      const userUpdates: Partial<typeof users.$inferInsert> = {};
      if (parsed.data.name) userUpdates.name = parsed.data.name;
      if (parsed.data.avatarColor) userUpdates.avatarColor = parsed.data.avatarColor;
      if (parsed.data.avatarStyle) userUpdates.avatarStyle = parsed.data.avatarStyle;

      if (Object.keys(userUpdates).length > 0) {
        await db.update(users).set(userUpdates).where(eq(users.id, u.id));
      }

      await db
        .insert(profiles)
        .values({
          userId: u.id,
          headline: parsed.data.headline ?? '',
          bio: parsed.data.bio ?? '',
          expertise: parsed.data.expertise ?? '',
          timezone: parsed.data.timezone ?? 'UTC',
          githubUrl: parsed.data.githubUrl ?? '',
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: profiles.userId,
          set: {
            ...(parsed.data.headline !== undefined
              ? { headline: parsed.data.headline }
              : {}),
            ...(parsed.data.bio !== undefined ? { bio: parsed.data.bio } : {}),
            ...(parsed.data.expertise !== undefined
              ? { expertise: parsed.data.expertise }
              : {}),
            ...(parsed.data.timezone !== undefined
              ? { timezone: parsed.data.timezone }
              : {}),
            ...(parsed.data.githubUrl !== undefined
              ? { githubUrl: parsed.data.githubUrl }
              : {}),
            updatedAt: new Date(),
          },
        });
      res.json({ ok: true });
    } catch (err) {
      handleDbError(res, err, 'Profile update error:');
    }
  });

  // ---------- Dashboard (Privacy-minimal: NO chat history or code!) ----------

  router.get('/dashboard', requireAuth, async (req: AuthRequest, res) => {
    try {
      const u = req.authUser!;
      const sessionRows = await db
        .select()
        .from(sessions)
        .where(
          u.role === 'mentor'
            ? eq(sessions.mentorId, u.id)
            : eq(sessions.studentId, u.id),
        )
        .orderBy(desc(sessions.scheduledAt));

      const hydrated = await hydrateSessions(sessionRows);
      const upcomingSessions = hydrated
        .filter(
          (s) =>
            s.status === 'live' ||
            s.status === 'waiting' ||
            s.status === 'scheduled',
        )
        .sort(
          (a, b) =>
            new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
        );
      const completedSessions = hydrated
        .filter((s) => s.status === 'ended' || s.status === 'expired')
        .sort(
          (a, b) =>
            new Date(b.endedAt || b.scheduledAt).getTime() -
            new Date(a.endedAt || a.scheduledAt).getTime(),
        );
      const cancelledSessions = hydrated
        .filter((s) => s.status === 'cancelled')
        .sort(
          (a, b) =>
            new Date(b.endedAt || b.scheduledAt).getTime() -
            new Date(a.endedAt || a.scheduledAt).getTime(),
        );

      const totalCompletedMinutes = completedSessions
        .filter((s) => s.status === 'ended')
        .reduce((sum, s) => sum + s.durationMinutes, 0);

      if (u.role === 'mentor') {
        const rosterRows = await db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            avatarColor: users.avatarColor,
            avatarStyle: users.avatarStyle,
            headline: profiles.headline,
            expertise: profiles.expertise,
          })
          .from(mentorStudents)
          .innerJoin(users, eq(users.id, mentorStudents.studentId))
          .leftJoin(profiles, eq(profiles.userId, users.id))
          .where(eq(mentorStudents.mentorId, u.id));

        const linkedIds = new Set(rosterRows.map((st) => st.id));
        const allStudentRows = await db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            avatarColor: users.avatarColor,
            avatarStyle: users.avatarStyle,
          })
          .from(users)
          .where(eq(users.role, 'student'));

        const directoryStudents = allStudentRows
          .map((st) => ({
            id: st.id,
            name: st.name,
            email: st.email,
            avatarColor: (st.avatarColor as AvatarColor) || 'tangerine',
            avatarStyle: (st.avatarStyle as AvatarStyle) || 'geometric',
            linked: linkedIds.has(st.id),
          }))
          .sort((a, b) => {
            if (a.linked !== b.linked) return a.linked ? -1 : 1;
            return a.name.localeCompare(b.name);
          });

        const statsByStudent = new Map<
          number,
          { count: number; lastAt: string | null }
        >();
        for (const s of sessionRows) {
          if (!s.studentId) continue;
          const prev = statsByStudent.get(s.studentId) ?? {
            count: 0,
            lastAt: null,
          };
          const iso = (s.endedAt || s.scheduledAt).toISOString();
          statsByStudent.set(s.studentId, {
            count: prev.count + 1,
            lastAt: !prev.lastAt || iso > prev.lastAt ? iso : prev.lastAt,
          });
        }

        res.json({
          role: 'mentor',
          metrics: {
            upcomingCount: upcomingSessions.length,
            liveCount: hydrated.filter((s) => s.status === 'live').length,
            completedCount: hydrated.filter((s) => s.status === 'ended').length,
            cancelledCount: cancelledSessions.length,
            pendingCount: hydrated.filter(
              (s) => s.status === 'waiting' || s.status === 'scheduled',
            ).length,
            totalStudents: rosterRows.length,
            totalCompletedMinutes,
          },
          upcomingSessions,
          completedSessions,
          cancelledSessions,
          directoryStudents,
          students: rosterRows.map((st) => {
            const info = statsByStudent.get(st.id);
            return {
              id: st.id,
              name: st.name,
              email: st.email,
              avatarColor: (st.avatarColor as AvatarColor) || 'tangerine',
              avatarStyle: (st.avatarStyle as AvatarStyle) || 'geometric',
              headline: st.headline ?? '',
              expertise: st.expertise ?? '',
              sessionCount: info?.count ?? 0,
              lastSessionAt: info?.lastAt ?? null,
            };
          }),
        });
        return;
      }

      const mentorIds = Array.from(new Set(sessionRows.map((s) => s.mentorId)));
      let linkedMentors: Array<{
        id: number;
        name: string;
        email: string;
        avatarColor: AvatarColor;
        avatarStyle: AvatarStyle;
        headline: string;
        bio: string;
        expertise: string;
        sessionCount: number;
      }> = [];
      if (mentorIds.length > 0) {
        const countByMentor = new Map<number, number>();
        for (const s of sessionRows) {
          countByMentor.set(
            s.mentorId,
            (countByMentor.get(s.mentorId) ?? 0) + 1,
          );
        }
        const mRows = await db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            avatarColor: users.avatarColor,
            avatarStyle: users.avatarStyle,
            headline: profiles.headline,
            bio: profiles.bio,
            expertise: profiles.expertise,
          })
          .from(users)
          .leftJoin(profiles, eq(profiles.userId, users.id))
          .where(inArray(users.id, mentorIds));
        linkedMentors = mRows.map((m) => ({
          id: m.id,
          name: m.name,
          email: m.email,
          avatarColor: (m.avatarColor as AvatarColor) || 'cobalt',
          avatarStyle: (m.avatarStyle as AvatarStyle) || 'geometric',
          headline: m.headline ?? '',
          bio: m.bio ?? '',
          expertise: m.expertise ?? '',
          sessionCount: countByMentor.get(m.id) ?? 0,
        }));
      }

      res.json({
        role: 'student',
        metrics: {
          upcomingCount: upcomingSessions.length,
          liveCount: hydrated.filter((s) => s.status === 'live').length,
          completedCount: hydrated.filter((s) => s.status === 'ended').length,
          cancelledCount: cancelledSessions.length,
          pendingCount: hydrated.filter(
            (s) => s.status === 'waiting' || s.status === 'scheduled',
          ).length,
          totalCompletedMinutes,
        },
        upcomingSessions,
        completedSessions,
        cancelledSessions,
        mentors: linkedMentors,
      });
    } catch (err) {
      handleDbError(res, err, 'Dashboard error:');
    }
  });

  // ---------- Mentor Roster (Mentor Only) ----------

  router.get(
    '/students',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      try {
        const mentorId = req.authUser!.id;
        const rows = await db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            avatarColor: users.avatarColor,
            avatarStyle: users.avatarStyle,
            headline: profiles.headline,
            bio: profiles.bio,
            expertise: profiles.expertise,
            notes: mentorStudents.notes,
            linkedAt: mentorStudents.createdAt,
          })
          .from(mentorStudents)
          .innerJoin(users, eq(users.id, mentorStudents.studentId))
          .leftJoin(profiles, eq(profiles.userId, users.id))
          .where(eq(mentorStudents.mentorId, mentorId))
          .orderBy(desc(mentorStudents.createdAt));

        const linkedIds = new Set(rows.map((r) => r.id));
        const includeDirectory = req.query['includeDirectory'] === 'true';
        let directoryStudents: Array<{
          id: number;
          name: string;
          email: string;
          avatarColor: AvatarColor;
          avatarStyle: AvatarStyle;
          linked: boolean;
        }> | undefined;
        if (includeDirectory) {
          const allStudents = await db
            .select({
              id: users.id,
              name: users.name,
              email: users.email,
              avatarColor: users.avatarColor,
              avatarStyle: users.avatarStyle,
            })
            .from(users)
            .where(eq(users.role, 'student'));
          directoryStudents = allStudents
            .map((st) => ({
              id: st.id,
              name: st.name,
              email: st.email,
              avatarColor: (st.avatarColor as AvatarColor) || 'tangerine',
              avatarStyle: (st.avatarStyle as AvatarStyle) || 'geometric',
              linked: linkedIds.has(st.id),
            }))
            .sort((a, b) => {
              if (a.linked !== b.linked) return a.linked ? -1 : 1;
              return a.name.localeCompare(b.name);
            });
        }

        res.json({
          students: rows.map((r) => ({
            ...r,
            avatarColor: (r.avatarColor as AvatarColor) || 'tangerine',
            avatarStyle: (r.avatarStyle as AvatarStyle) || 'geometric',
            linkedAt: r.linkedAt.toISOString(),
          })),
          ...(directoryStudents ? { directoryStudents } : {}),
        });
      } catch (err) {
        handleDbError(res, err, 'List students error:');
      }
    },
  );

  router.post(
    '/students',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      const parsed = linkStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' });
        return;
      }
      try {
        const mentorId = req.authUser!.id;
        const email = parsed.data.email.toLowerCase();
        const found = await db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            role: users.role,
            avatarColor: users.avatarColor,
            avatarStyle: users.avatarStyle,
          })
          .from(users)
          .where(eq(users.email, email))
          .limit(1);

        const student = found[0];
        if (!student || student.role !== 'student') {
          res.status(404).json({
            error:
              'No student account found with that email. Ask them to sign up as a Student first.',
          });
          return;
        }

        await db
          .insert(mentorStudents)
          .values({
            mentorId,
            studentId: student.id,
            notes: parsed.data.notes,
          })
          .onConflictDoUpdate({
            target: [mentorStudents.mentorId, mentorStudents.studentId],
            set: { notes: parsed.data.notes },
          });

        res.status(201).json({ student });
      } catch (err) {
        handleDbError(res, err, 'Add student error:');
      }
    },
  );

  router.delete(
    '/students/:studentId',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      try {
        const mentorId = req.authUser!.id;
        const studentId = Number(req.params['studentId']);
        if (!Number.isInteger(studentId) || studentId <= 0) {
          res.status(400).json({ error: 'Invalid student id.' });
          return;
        }
        await db
          .delete(mentorStudents)
          .where(
            and(
              eq(mentorStudents.mentorId, mentorId),
              eq(mentorStudents.studentId, studentId),
            ),
          );
        res.json({ ok: true });
      } catch (err) {
        handleDbError(res, err, 'Delete student error:');
      }
    },
  );

  router.get('/mentors', requireAuth, async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select({
          id: users.id,
          name: users.name,
          avatarColor: users.avatarColor,
          avatarStyle: users.avatarStyle,
          headline: profiles.headline,
          bio: profiles.bio,
          expertise: profiles.expertise,
        })
        .from(users)
        .leftJoin(profiles, eq(profiles.userId, users.id))
        .where(eq(users.role, 'mentor'))
        .limit(40);
      res.json({
        mentors: rows.map((m) => ({
          ...m,
          avatarColor: (m.avatarColor as AvatarColor) || 'cobalt',
          avatarStyle: (m.avatarStyle as AvatarStyle) || 'geometric',
        })),
      });
    } catch (err) {
      handleDbError(res, err, 'Mentors list error:');
    }
  });

  // ---------- Sessions ----------

  router.get('/sessions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const u = req.authUser!;
      const rows = await db
        .select()
        .from(sessions)
        .where(
          u.role === 'mentor'
            ? eq(sessions.mentorId, u.id)
            : eq(sessions.studentId, u.id),
        )
        .orderBy(desc(sessions.scheduledAt));
      const hydrated = await hydrateSessions(rows);
      res.json({ sessions: hydrated });
    } catch (err) {
      handleDbError(res, err, 'List sessions error:');
    }
  });

  // MENTOR ONLY: Create session + generate unique invitation link
  router.post(
    '/sessions',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      const parsed = createSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid session input.',
        });
        return;
      }
      try {
        const mentor = req.authUser!;
        let studentId: number | null = parsed.data.studentId ?? null;

        if (!studentId && parsed.data.studentEmail) {
          const email = parsed.data.studentEmail.toLowerCase();
          const found = await db
            .select({ id: users.id, role: users.role })
            .from(users)
            .where(eq(users.email, email))
            .limit(1);
          if (!found[0] || found[0].role !== 'student') {
            res.status(404).json({
              error:
                'Student email not found. Leave blank to share an invitation link instead.',
            });
            return;
          }
          studentId = found[0].id;
        }

        if (studentId) {
          const check = await db
            .select({ id: users.id, role: users.role })
            .from(users)
            .where(eq(users.id, studentId))
            .limit(1);
          if (!check[0] || check[0].role !== 'student') {
            res
              .status(400)
              .json({ error: 'Selected participant must be a student.' });
            return;
          }
        }
        const rawInviteToken = generateOpaqueToken(24);
        const scheduledAt = new Date(parsed.data.scheduledAt);
        const inviteExpiry = new Date(
          Math.max(scheduledAt.getTime(), Date.now()) + 1000 * 60 * 60 * 24 * 7,
        );
        const publicId = generateOpaqueToken(12);
        const langConfig = LANGUAGE_CATALOG[parsed.data.language];
        const filename = langConfig.defaultFilename;
        const starter = getStarterCode(parsed.data.language, parsed.data.title);

        const { created, systemMsgRow } = await db.transaction(async (tx) => {
          if (studentId) {
            await tx
              .insert(mentorStudents)
              .values({ mentorId: mentor.id, studentId, notes: '' })
              .onConflictDoNothing();
          }

          const [sess] = await tx
            .insert(sessions)
            .values({
              publicId,
              mentorId: mentor.id,
              studentId,
              title: parsed.data.title,
              description: parsed.data.description,
              scheduledAt,
              durationMinutes: parsed.data.durationMinutes,
              status: 'scheduled',
              sharedCodingEnabled: false,
              activeLanguage: parsed.data.language,
              invitationTokenHash: hashToken(rawInviteToken),
              invitationExpiresAt: inviteExpiry,
            })
            .returning();

          const normalizedStarter = starter.replace(/\r\n/g, '\n');
          await tx.insert(codeDocuments).values({
            sessionId: sess!.id,
            filename,
            language: parsed.data.language,
            content: normalizedStarter,
            yjsStateBase64: encodeInitialYjsStateBase64(normalizedStarter),
          });

          const [sysMsg] = await tx
            .insert(messages)
            .values({
              sessionId: sess!.id,
              senderId: null,
              type: 'system',
              content: `${mentor.name} scheduled this meeting.`,
            })
            .returning();

          return { created: sess!, systemMsgRow: sysMsg! };
        });

        emitSessionMessage(created.publicId, {
          id: systemMsgRow.id,
          sessionPublicId: created.publicId,
          senderId: null,
          senderName: 'Pairwise',
          senderRole: null,
          type: 'system',
          content: systemMsgRow.content,
          createdAt: systemMsgRow.createdAt.toISOString(),
        });

        const [summary] = await hydrateSessions([created]);
        if (summary) {
          emitSessionScheduled(summary, mentor.id, studentId);
        }
        res.status(201).json({
          session: summary,
          inviteToken: rawInviteToken,
          inviteUrl: buildInviteUrl(req, rawInviteToken),
        });
      } catch (err) {
        handleDbError(res, err, 'Create session error:');
      }
    },
  );

  router.post(
    '/sessions/:publicId/invite',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (session.mentorId !== req.authUser!.id) {
          res.status(403).json({
            error: 'Only the session mentor can manage invite links.',
          });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({
            error:
              session.status === 'cancelled'
                ? 'Cannot generate an invite link for a cancelled session.'
                : 'Cannot generate an invite link for a completed session.',
          });
          return;
        }

        const rawToken = generateOpaqueToken(24);
        const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);
        await db
          .update(sessions)
          .set({
            invitationTokenHash: hashToken(rawToken),
            invitationExpiresAt: expiresAt,
            updatedAt: new Date(),
          })
          .where(eq(sessions.id, session.id));

        res.json({
          inviteToken: rawToken,
          inviteUrl: buildInviteUrl(req, rawToken),
          expiresAt: expiresAt.toISOString(),
        });
      } catch (err) {
        handleDbError(res, err, 'Regenerate invite error:');
      }
    },
  );

  router.get('/invitations/:token', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rawToken = String(req.params['token'] || '').trim();
      if (!rawToken || rawToken.length < 16) {
        res.json({ valid: false, reason: 'not_found' });
        return;
      }
      const rows = await db
        .select()
        .from(sessions)
        .where(eq(sessions.invitationTokenHash, hashToken(rawToken)))
        .limit(1);
      const session = rows[0];
      if (!session) {
        res.json({ valid: false, reason: 'not_found' });
        return;
      }
      if (session.status === 'ended' || session.status === 'cancelled') {
        res.json({
          valid: false,
          reason: session.status === 'cancelled' ? 'cancelled' : 'ended',
        });
        return;
      }
      if (
        session.invitationExpiresAt &&
        session.invitationExpiresAt.getTime() < Date.now()
      ) {
        res.json({ valid: false, reason: 'expired' });
        return;
      }
      const user = req.authUser!;
      if (
        session.studentId &&
        session.studentId !== user.id &&
        session.mentorId !== user.id
      ) {
        res.json({ valid: false, reason: 'unauthorized' });
        return;
      }

      const [mentor] = await db
        .select({
          name: users.name,
          avatarColor: users.avatarColor,
          avatarStyle: users.avatarStyle,
        })
        .from(users)
        .where(eq(users.id, session.mentorId))
        .limit(1);

      res.json({
        valid: true,
        session: {
          publicId: session.publicId,
          title: session.title,
          description: session.description,
          scheduledAt: session.scheduledAt.toISOString(),
          durationMinutes: session.durationMinutes,
          status: session.status,
          mentorName: mentor?.name ?? 'Mentor',
          mentorAvatarColor: (mentor?.avatarColor as AvatarColor) || 'cobalt',
          mentorAvatarStyle: (mentor?.avatarStyle as AvatarStyle) || 'geometric',
        },
      });
    } catch (err) {
      handleDbError(res, err, 'Validate invite error:');
    }
  });

  router.post(
    '/invitations/:token/join',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const rawToken = String(req.params['token'] || '').trim();
        const user = req.authUser!;
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.invitationTokenHash, hashToken(rawToken)))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'This invitation link is invalid.' });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({
            error:
              session.status === 'cancelled'
                ? 'This mentoring session has been cancelled.'
                : 'This mentoring session has already ended.',
          });
          return;
        }
        if (
          session.invitationExpiresAt &&
          session.invitationExpiresAt.getTime() < Date.now()
        ) {
          res
            .status(410)
            .json({ error: 'This invitation link has expired.' });
          return;
        }

        if (user.id === session.mentorId) {
          res.json({
            publicId: session.publicId,
            status: session.status,
            canEnter: true,
          });
          return;
        }
        if (user.role !== 'student') {
          res.status(403).json({
            error:
              'Only a student account can accept a meeting invitation link.',
          });
          return;
        }
        if (session.studentId && session.studentId !== user.id) {
          res.status(403).json({
            error: 'This invitation link is reserved for another student.',
          });
          return;
        }

        const nextStatus =
          session.status === 'scheduled' ? 'waiting' : session.status;

        const [updated] = await db
          .update(sessions)
          .set({
            studentId: user.id,
            status: nextStatus,
            updatedAt: new Date(),
          })
          .where(eq(sessions.id, session.id))
          .returning();

        await db
          .insert(mentorStudents)
          .values({ mentorId: session.mentorId, studentId: user.id, notes: '' })
          .onConflictDoNothing();

        if (session.status === 'scheduled' || !session.studentId) {
          await addSystemMessage(
            session.id,
            session.publicId,
            `${user.name} accepted the invitation.`,
          );
        }

        const [summary] = updated ? await hydrateSessions([updated]) : [];
        emitSessionJoined(
          session.publicId,
          session.mentorId,
          user.id,
          nextStatus,
          user.name,
          summary,
        );
        res.json({
          publicId: session.publicId,
          status: nextStatus,
          canEnter: nextStatus === 'live',
          message:
            nextStatus === 'live'
              ? 'Your mentor has started the meeting. You can join now.'
              : 'Waiting for your mentor to start the session.',
        });
      } catch (err) {
        handleDbError(res, err, 'Join invite error:');
      }
    },
  );

  // Get single session (strictly participant only; zero chat/code returned once ended!)
  router.get(
    '/sessions/:publicId',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        const user = req.authUser!;
        if (session.mentorId !== user.id && session.studentId !== user.id) {
          res
            .status(403)
            .json({ error: 'You do not have access to this session.' });
          return;
        }

        const [summary] = await hydrateSessions([session]);

        // Privacy rule: completed and cancelled sessions retain ONLY minimal metadata.
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.json({
            session: summary,
            documents: [],
            messages: [],
            privacyCleared: true,
          });
          return;
        }

        // STRICT MENTOR GATE: Students cannot enter live meeting workspace before mentor starts!
        if (user.id !== session.mentorId && session.status !== 'live') {
          res.status(403).json({
            code: 'NOT_STARTED',
            error: 'Waiting for your mentor to start the session.',
            session: summary,
          });
          return;
        }

        const docs = await db
          .select({
            id: codeDocuments.id,
            filename: codeDocuments.filename,
            language: codeDocuments.language,
            content: codeDocuments.content,
            updatedAt: codeDocuments.updatedAt,
          })
          .from(codeDocuments)
          .where(eq(codeDocuments.sessionId, session.id))
          .orderBy(codeDocuments.id);

        const msgRows = await db
          .select({
            id: messages.id,
            senderId: messages.senderId,
            type: messages.type,
            content: messages.content,
            clientTempId: messages.clientTempId,
            createdAt: messages.createdAt,
            senderName: users.name,
            senderRole: users.role,
            senderAvatarColor: users.avatarColor,
            senderAvatarStyle: users.avatarStyle,
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.senderId))
          .where(eq(messages.sessionId, session.id))
          .orderBy(messages.createdAt);

        res.json({
          session: summary,
          documents: docs.map((d) => ({
            ...d,
            language: normalizeLanguage(d.language),
            updatedAt: d.updatedAt.toISOString(),
          })),
          messages: msgRows.map((m) => ({
            id: m.id,
            sessionPublicId: session.publicId,
            senderId: m.senderId,
            senderName:
              m.type === 'system' ? 'Pairwise' : m.senderName ?? 'Participant',
            senderRole: (m.senderRole as UserRole) ?? null,
            senderAvatarColor:
              (m.senderAvatarColor as AvatarColor) || 'cobalt',
            senderAvatarStyle:
              (m.senderAvatarStyle as AvatarStyle) || 'geometric',
            type: m.type === 'system' ? 'system' : 'chat',
            content: m.content,
            clientTempId: m.clientTempId,
            createdAt: m.createdAt.toISOString(),
          })),
          privacyCleared: false,
        });
      } catch (err) {
        handleDbError(res, err, 'Get session error:');
      }
    },
  );

  // MENTOR ONLY: Start session
  router.post(
    '/sessions/:publicId/start',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (session.mentorId !== req.authUser!.id) {
          res
            .status(403)
            .json({ error: 'Only the owning mentor can start this session.' });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({
            error:
              session.status === 'cancelled'
                ? 'This session has been cancelled.'
                : 'This session has already completed.',
          });
          return;
        }

        const wasLive = session.status === 'live';
        const startedAt = session.startedAt ?? new Date();
        const [updated] = await db
          .update(sessions)
          .set({ status: 'live', startedAt, updatedAt: new Date() })
          .where(eq(sessions.id, session.id))
          .returning();

        if (!wasLive) {
          await addSystemMessage(
            session.id,
            session.publicId,
            `${req.authUser!.name} started the meeting.`,
          );
        }
        const [summary] = updated ? await hydrateSessions([updated]) : [];
        emitSessionStarted(
          session.publicId,
          session.mentorId,
          session.studentId,
          startedAt.toISOString(),
          summary,
        );

        res.json({
          status: 'live',
          startedAt: startedAt.toISOString(),
          session: summary,
        });
      } catch (err) {
        handleDbError(res, err, 'Start session error:');
      }
    },
  );

  // MENTOR ONLY: Toggle shared coding
  router.post(
    '/sessions/:publicId/shared-coding',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      const parsed = toggleSharedSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Boolean enabled flag is required.' });
        return;
      }
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (session.mentorId !== req.authUser!.id) {
          res.status(403).json({
            error:
              'Only the session mentor can enable or disable shared coding.',
          });
          return;
        }
        if (session.status !== 'live') {
          res.status(400).json({
            error: 'Start the session before enabling shared coding.',
          });
          return;
        }

        const [updated] = await db
          .update(sessions)
          .set({
            sharedCodingEnabled: parsed.data.enabled,
            updatedAt: new Date(),
          })
          .where(eq(sessions.id, session.id))
          .returning();

        await addSystemMessage(
          session.id,
          session.publicId,
          parsed.data.enabled
            ? `${req.authUser!.name} enabled shared coding.`
            : `${req.authUser!.name} paused shared coding.`,
        );

        const [summary] = updated ? await hydrateSessions([updated]) : [];
        emitSessionEditingChanged(
          session.publicId,
          parsed.data.enabled,
          session.mentorId,
          session.studentId,
          summary,
        );

        res.json({
          sharedCodingEnabled: parsed.data.enabled,
          session: summary,
        });
      } catch (err) {
        handleDbError(res, err, 'Toggle shared coding error:');
      }
    },
  );

  // MENTOR ONLY: End session + PERMANENTLY PURGE chat messages, code documents, Y.Docs, and invite tokens!
  router.post(
    '/sessions/:publicId/end',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (session.mentorId !== req.authUser!.id) {
          res
            .status(403)
            .json({ error: 'Only the session mentor can end this session.' });
          return;
        }

        const endedAt = new Date();

        // 1. Immediately purge in-memory Yjs CRDT docs, execution history & timers
        purgeSessionDocs(session.id);
        purgeSessionExecutions(session.publicId);

        // 2. Atomically erase chat messages, code snapshots, invite token, and retain minimal metadata only
        await db.transaction(async (tx) => {
          await tx.delete(messages).where(eq(messages.sessionId, session.id));
          await tx
            .delete(codeDocuments)
            .where(eq(codeDocuments.sessionId, session.id));
          await tx
            .update(sessions)
            .set({
              status: 'ended',
              sharedCodingEnabled: false,
              invitationTokenHash: null,
              invitationExpiresAt: null,
              description: '',
              endedAt,
              updatedAt: endedAt,
            })
            .where(eq(sessions.id, session.id));
        });

        // 3. Notify both participants (in-room & dashboards) and terminate room membership
        terminateSessionRoom(
          session.publicId,
          endedAt.toISOString(),
          session.mentorId,
          session.studentId,
        );

        res.json({
          status: 'ended',
          endedAt: endedAt.toISOString(),
          privacyCleared: true,
        });
      } catch (err) {
        handleDbError(res, err, 'End session cleanup error:');
      }
    },
  );

  // MENTOR ONLY: Assign or reassign a student to an existing active session
  router.patch(
    '/sessions/:publicId/assign',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      const parsed = assignStudentSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid student selection.',
        });
        return;
      }
      try {
        const publicId = String(req.params['publicId'] || '');
        const mentor = req.authUser!;
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (session.mentorId !== mentor.id) {
          res.status(403).json({
            error: 'Only the session mentor can assign a student.',
          });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({
            error: 'Cannot assign a student to a closed session.',
          });
          return;
        }

        let targetStudentId: number | null = parsed.data.studentId ?? null;
        if (!targetStudentId && parsed.data.studentEmail) {
          const email = parsed.data.studentEmail.toLowerCase();
          const found = await db
            .select({ id: users.id, role: users.role })
            .from(users)
            .where(eq(users.email, email))
            .limit(1);
          if (!found[0] || found[0].role !== 'student') {
            res.status(404).json({
              error: 'No student account found with that email.',
            });
            return;
          }
          targetStudentId = found[0].id;
        }

        if (targetStudentId) {
          const check = await db
            .select({ id: users.id, role: users.role })
            .from(users)
            .where(eq(users.id, targetStudentId))
            .limit(1);
          if (!check[0] || check[0].role !== 'student') {
            res
              .status(400)
              .json({ error: 'Selected account must be a student.' });
            return;
          }
        }

        const previousStudentId = session.studentId;
        const [updated] = await db.transaction(async (tx) => {
          if (targetStudentId) {
            await tx
              .insert(mentorStudents)
              .values({
                mentorId: mentor.id,
                studentId: targetStudentId,
                notes: '',
              })
              .onConflictDoNothing();
          }
          return tx
            .update(sessions)
            .set({ studentId: targetStudentId, updatedAt: new Date() })
            .where(eq(sessions.id, session.id))
            .returning();
        });

        const [summary] = updated ? await hydrateSessions([updated]) : [];
        if (previousStudentId && previousStudentId !== targetStudentId) {
          emitSessionUnassigned(session.publicId, previousStudentId);
        }
        if (summary) {
          if (targetStudentId && targetStudentId !== previousStudentId) {
            emitSessionScheduled(summary, mentor.id, targetStudentId);
          } else {
            emitSessionUpdated(summary, mentor.id, targetStudentId);
          }
        }

        res.json({ session: summary });
      } catch (err) {
        handleDbError(res, err, 'Assign student error:');
      }
    },
  );

  // MENTOR ONLY: Cancel a session + clear temporary chat/code/invite tokens
  router.post(
    '/sessions/:publicId/cancel',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (session.mentorId !== req.authUser!.id) {
          res.status(403).json({
            error: 'Only the session mentor can cancel this session.',
          });
          return;
        }
        if (session.status === 'ended') {
          res.status(400).json({
            error: 'Completed sessions cannot be cancelled.',
          });
          return;
        }

        const cancelledAt = new Date();
        purgeSessionDocs(session.id);
        purgeSessionExecutions(session.publicId);

        const [updated] = await db.transaction(async (tx) => {
          await tx.delete(messages).where(eq(messages.sessionId, session.id));
          await tx
            .delete(codeDocuments)
            .where(eq(codeDocuments.sessionId, session.id));
          return tx
            .update(sessions)
            .set({
              status: 'cancelled',
              sharedCodingEnabled: false,
              invitationTokenHash: null,
              invitationExpiresAt: null,
              description: '',
              endedAt: cancelledAt,
              updatedAt: cancelledAt,
            })
            .where(eq(sessions.id, session.id))
            .returning();
        });

        const [summary] = updated ? await hydrateSessions([updated]) : [];
        emitSessionCancelled(
          session.publicId,
          cancelledAt.toISOString(),
          session.mentorId,
          session.studentId,
          summary,
        );

        res.json({
          status: 'cancelled',
          endedAt: cancelledAt.toISOString(),
          session: summary,
          privacyCleared: true,
        });
      } catch (err) {
        handleDbError(res, err, 'Cancel session error:');
      }
    },
  );

  // Documents (only accessible during active/scheduled sessions)
  router.get(
    '/sessions/:publicId/documents',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (
          session.mentorId !== req.authUser!.id &&
          session.studentId !== req.authUser!.id
        ) {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({
            error:
              session.status === 'cancelled'
                ? 'Session code was cleared when this session was cancelled.'
                : 'Session code was permanently cleared when the session ended.',
            documents: [],
          });
          return;
        }
        const docs = await db
          .select({
            id: codeDocuments.id,
            filename: codeDocuments.filename,
            language: codeDocuments.language,
            content: codeDocuments.content,
            updatedAt: codeDocuments.updatedAt,
          })
          .from(codeDocuments)
          .where(eq(codeDocuments.sessionId, session.id))
          .orderBy(codeDocuments.id);
        res.json({
          documents: docs.map((d) => ({
            ...d,
            language: normalizeLanguage(d.language),
            updatedAt: d.updatedAt.toISOString(),
          })),
        });
      } catch (err) {
        handleDbError(res, err, 'Get documents error:');
      }
    },
  );

  // Sync active language change reliably over HTTP as well as real-time channel
  router.post(
    '/sessions/:publicId/language',
    requireAuth,
    async (req: AuthRequest, res) => {
      const schema = z.object({
        filename: z.string().trim().min(1).max(64),
        language: z.enum(SUPPORTED_LANGUAGES),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid language selection.' });
        return;
      }
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session || session.status !== 'live') {
          res.status(400).json({ error: 'Meeting must be live.' });
          return;
        }
        const user = req.authUser!;
        if (user.id !== session.mentorId && user.id !== session.studentId) {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
        if (user.id !== session.mentorId && !session.sharedCodingEnabled) {
          res.status(403).json({
            error: 'Only the mentor can change the language right now.',
          });
          return;
        }

        await db
          .update(codeDocuments)
          .set({ language: parsed.data.language, updatedAt: new Date() })
          .where(
            and(
              eq(codeDocuments.sessionId, session.id),
              eq(codeDocuments.filename, parsed.data.filename),
            ),
          );
        await db
          .update(sessions)
          .set({ activeLanguage: parsed.data.language, updatedAt: new Date() })
          .where(eq(sessions.id, session.id));

        emitLanguageChange(publicId, parsed.data.filename, parsed.data.language);
        res.json({ ok: true, language: parsed.data.language });
      } catch (err) {
        handleDbError(res, err, 'Language update error:');
      }
    },
  );

  router.post(
    '/sessions/:publicId/documents',
    requireAuth,
    async (req: AuthRequest, res) => {
      const parsed = createDocSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: parsed.error.issues[0]?.message ?? 'Invalid file name.' });
        return;
      }
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({
            error:
              session.status === 'cancelled'
                ? 'This session has been cancelled.'
                : 'This session has ended.',
          });
          return;
        }
        const user = req.authUser!;
        if (user.id !== session.mentorId && user.id !== session.studentId) {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
        if (user.id !== session.mentorId && !session.sharedCodingEnabled) {
          res.status(403).json({
            error:
              'Shared coding must be enabled by the mentor before creating files.',
          });
          return;
        }

        const starter = getStarterCode(
          parsed.data.language,
          session.title || parsed.data.filename,
        );
        const normalizedStarter = starter.replace(/\r\n/g, '\n');
        const [created] = await db
          .insert(codeDocuments)
          .values({
            sessionId: session.id,
            filename: parsed.data.filename,
            language: parsed.data.language,
            content: normalizedStarter,
            yjsStateBase64: encodeInitialYjsStateBase64(normalizedStarter),
          })
          .onConflictDoNothing()
          .returning();

        if (!created) {
          res
            .status(409)
            .json({ error: 'A file with this name already exists.' });
          return;
        }
        emitDocumentListChange(publicId);
        res.status(201).json({
          document: {
            id: created.id,
            filename: created.filename,
            language: created.language,
            content: created.content,
            updatedAt: created.updatedAt.toISOString(),
          },
        });
      } catch (err) {
        handleDbError(res, err, 'Create document error:');
      }
    },
  );

  router.delete(
    '/sessions/:publicId/documents/:docId',
    requireAuth,
    requireRole('mentor'),
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const docId = Number(req.params['docId']);
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session || session.mentorId !== req.authUser!.id) {
          res
            .status(403)
            .json({ error: 'Only the session mentor can delete files.' });
          return;
        }
        await db
          .delete(codeDocuments)
          .where(
            and(
              eq(codeDocuments.id, docId),
              eq(codeDocuments.sessionId, session.id),
            ),
          );
        emitDocumentListChange(publicId);
        res.json({ ok: true });
      } catch (err) {
        handleDbError(res, err, 'Delete document error:');
      }
    },
  );

  // Code execution (both mentor & student in a live session; isolated external sandbox only)
  const executeSchema = z.object({
    filename: z.string().trim().min(1).max(64),
    language: z.enum(EXECUTABLE_LANGUAGES),
    sourceCode: z.string().max(64_000, 'Code exceeds the 64 KB limit.'),
    stdin: z.string().max(8_000, 'Input exceeds the 8 KB limit.').optional(),
  });

  const executeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 24,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many code runs. Please wait a few seconds and try again.' },
  });

  router.get(
    '/sessions/:publicId/executions',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        const user = req.authUser!;
        if (user.id !== session.mentorId && user.id !== session.studentId) {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({ error: 'Session execution history was cleared.', executions: [] });
          return;
        }
        res.json({ executions: getSessionExecutionHistory(publicId) });
      } catch (err) {
        handleDbError(res, err, 'Get executions error:');
      }
    },
  );

  router.post(
    '/sessions/:publicId/execute',
    requireAuth,
    executeLimiter,
    async (req: AuthRequest, res) => {
      const parsed = executeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: parsed.error.issues[0]?.message ?? 'Invalid code execution request.',
        });
        return;
      }
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        const user = req.authUser!;
        if (user.id !== session.mentorId && user.id !== session.studentId) {
          res.status(403).json({ error: 'Access denied for this session.' });
          return;
        }
        if (session.status !== 'live') {
          res.status(400).json({ error: 'Start the meeting before running code.' });
          return;
        }

        const runId = crypto.randomUUID();
        const runBy = {
          userId: user.id,
          name: user.name,
          role: user.role,
        };

        emitExecutionStarted(publicId, {
          id: runId,
          publicId,
          filename: parsed.data.filename,
          language: parsed.data.language,
          runBy,
          startedAt: new Date().toISOString(),
        });

        const result = await executeInSandbox({
          runId,
          publicId,
          filename: parsed.data.filename,
          language: parsed.data.language,
          sourceCode: parsed.data.sourceCode,
          stdin: parsed.data.stdin,
          runBy,
        });

        recordSessionExecution(result);
        emitExecutionResult(publicId, result);
        res.json({ result });
      } catch (err) {
        handleDbError(res, err, 'Execute code error:');
      }
    },
  );

  // Ephemeral messages endpoint — blocked with 410 Gone after session ends!
  router.get(
    '/sessions/:publicId/messages',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const publicId = String(req.params['publicId'] || '');
        const rows = await db
          .select()
          .from(sessions)
          .where(eq(sessions.publicId, publicId))
          .limit(1);
        const session = rows[0];
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        if (
          session.mentorId !== req.authUser!.id &&
          session.studentId !== req.authUser!.id
        ) {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
        if (session.status === 'ended' || session.status === 'cancelled') {
          res.status(410).json({
            error:
              session.status === 'cancelled'
                ? 'Chat messages were cleared when this session was cancelled.'
                : 'Chat messages were permanently deleted when this session ended.',
            messages: [],
          });
          return;
        }
        const msgRows = await db
          .select({
            id: messages.id,
            senderId: messages.senderId,
            type: messages.type,
            content: messages.content,
            clientTempId: messages.clientTempId,
            createdAt: messages.createdAt,
            senderName: users.name,
            senderRole: users.role,
            senderAvatarColor: users.avatarColor,
            senderAvatarStyle: users.avatarStyle,
          })
          .from(messages)
          .leftJoin(users, eq(users.id, messages.senderId))
          .where(eq(messages.sessionId, session.id))
          .orderBy(messages.createdAt);

        res.json({
          messages: msgRows.map((m) => ({
            id: m.id,
            sessionPublicId: session.publicId,
            senderId: m.senderId,
            senderName:
              m.type === 'system' ? 'Pairwise' : m.senderName ?? 'Participant',
            senderRole: (m.senderRole as UserRole) ?? null,
            senderAvatarColor:
              (m.senderAvatarColor as AvatarColor) || 'cobalt',
            senderAvatarStyle:
              (m.senderAvatarStyle as AvatarStyle) || 'geometric',
            type: m.type === 'system' ? 'system' : 'chat',
            content: m.content,
            clientTempId: m.clientTempId,
            createdAt: m.createdAt.toISOString(),
          })),
        });
      } catch (err) {
        handleDbError(res, err, 'Get messages error:');
      }
    },
  );

  return router;
}
