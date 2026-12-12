import crypto from 'crypto';
import { FastifyRequest, FastifyReply } from 'fastify';

export const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'zizoboos';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ddkjhyeyvkvydDe@2GhL35@$$shfgyd';

export const ADMIN_COOKIE_NAME = 'darja_admin_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function verifyAdminCredentials(username: string, password: string): boolean {
  if (typeof username !== 'string' || typeof password !== 'string') return false;
  const userMatch = crypto.timingSafeEqual(sha256(username), sha256(ADMIN_USERNAME));
  const passMatch = crypto.timingSafeEqual(sha256(password), sha256(ADMIN_PASSWORD));
  return userMatch && passMatch;
}

export function createAdminSessionToken(secret: string): string {
  const payload = {
    sub: ADMIN_USERNAME,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined, secret: string): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const actualBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as { sub?: string; exp?: number };
    if (!parsed.sub || !parsed.exp) return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    if (!crypto.timingSafeEqual(sha256(parsed.sub), sha256(ADMIN_USERNAME))) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

export function setAdminSessionCookie(reply: FastifyReply, secret: string): void {
  const token = createAdminSessionToken(secret);
  reply.setCookie(ADMIN_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearAdminSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(ADMIN_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  });
}

export function requireAdminSession(request: FastifyRequest, secret: string): string | null {
  const token = request.cookies?.[ADMIN_COOKIE_NAME];
  return verifyAdminSessionToken(token, secret);
}
