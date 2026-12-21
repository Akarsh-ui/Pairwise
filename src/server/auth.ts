import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import type { AvatarColor, AvatarStyle, UserRole } from '../lib/types.ts';

const runtimeSecret =
  process.env['SESSION_SECRET'] || crypto.randomBytes(32).toString('hex');

const TOKEN_ISSUER = 'pairwise';
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: UserRole;
  avatarColor: AvatarColor;
  avatarStyle: AvatarStyle;
  createdAt: Date;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

interface CustomTokenPayload {
  iss: string;
  sub: string;
  email: string;
  iat: number;
  exp: number;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string | null,
): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, keyHex] = parts;
  if (!salt || !keyHex) return false;

  const expected = Buffer.from(keyHex, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expected.length, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateOpaqueToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function base64UrlDecode(input: string): string {
  const padded = input.replaceAll('-', '+').replaceAll('_', '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signAuthToken(user: { uid: string; email: string }): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: TOKEN_ISSUER,
      sub: user.uid,
      email: user.email,
      iat: now,
      exp: now + TOKEN_TTL_SECONDS,
    } satisfies CustomTokenPayload),
  );
  const signingInput = `${header}.${payload}`;
  const sig = crypto
    .createHmac('sha256', runtimeSecret)
    .update(signingInput)
    .digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

function verifyCustomAuthToken(token: string): CustomTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  if (!header || !payload || !signature) return null;

  const signingInput = `${header}.${payload}`;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', runtimeSecret).update(signingInput).digest(),
  );
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as CustomTokenPayload;
    if (parsed.iss !== TOKEN_ISSUER) return null;
    if (!parsed.sub || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function verifyFirebaseBearerToken(token: string) {
  return adminAuth.verifyIdToken(token);
}

export async function resolveUserFromToken(
  token: string,
): Promise<AuthenticatedUser | null> {
  if (!token) return null;

  let uid: string | null = null;
  const customPayload = verifyCustomAuthToken(token);
  if (customPayload) {
    uid = customPayload.sub;
  } else {
    try {
      const decoded = await adminAuth.verifyIdToken(token);
      uid = decoded.uid;
    } catch {
      return null;
    }
  }

  if (!uid) return null;
  const rows = await db
    .select({
      id: users.id,
      uid: users.uid,
      email: users.email,
      name: users.name,
      role: users.role,
      avatarColor: users.avatarColor,
      avatarStyle: users.avatarStyle,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.uid, uid))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  if (row.role !== 'mentor' && row.role !== 'student') return null;
  return {
    id: row.id,
    uid: row.uid,
    email: row.email,
    name: row.name,
    role: row.role,
    avatarColor: (row.avatarColor as AvatarColor) || 'cobalt',
    avatarStyle: (row.avatarStyle as AvatarStyle) || 'geometric',
    createdAt: row.createdAt,
  };
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return;
  }

  try {
    const user = await resolveUserFromToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session token.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('Auth verification failed:', err);
    res.status(500).json({ error: 'Authentication service unavailable.' });
  }
}

export function requireRole(role: UserRole) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.authUser.role !== role) {
      res.status(403).json({
        error:
          role === 'mentor'
            ? 'This action requires a mentor account.'
            : 'This action requires a student account.',
      });
      return;
    }
    next();
  };
}
