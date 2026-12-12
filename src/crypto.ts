import { AppError, Env } from './types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const ADMIN_COOKIE_NAME = 'darja_admin_session';
export const DEVICE_COOKIE_NAME = 'vox_device_id';
const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < arr.length; i++) {
    out += arr[i].toString(16).padStart(2, '0');
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256(value: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return new Uint8Array(digest);
}

async function hmacSha256(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return new Uint8Array(sig);
}

export async function signMediaReference(secret: string, userId: string, filename: string, expires: number): Promise<string> {
  if (!secret || secret.length < 32) {
    throw new AppError(503, 'Audio links are temporarily unavailable.');
  }
  const sig = await hmacSha256(secret, `${userId}\n${filename}\n${expires}`);
  return toHex(sig);
}

export async function isValidMediaReference(
  secret: string,
  userId: string,
  filename: string,
  expires: number,
  signature: string,
): Promise<boolean> {
  if (!/^[\w-]{1,128}$/.test(userId) || !/^vox_studio_[\w-]+\.(?:wav|mp3)$/.test(filename)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expires) || expires < nowSec || expires > nowSec + 60 * 60) return false;
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;

  const expectedHex = await signMediaReference(secret, userId, filename, expires);
  return timingSafeEqualBytes(encoder.encode(expectedHex.toLowerCase()), encoder.encode(signature.toLowerCase()));
}

export async function buildSignedAudioUrl(secret: string, userId: string, filename: string): Promise<string> {
  const expires = Math.floor(Date.now() / 1000) + 15 * 60;
  const signature = await signMediaReference(secret, userId, filename, expires);
  const query = new URLSearchParams({
    user_id: userId,
    filename,
    expires: String(expires),
    signature,
  });
  return `/api/audio?${query.toString()}`;
}

export function getAdminSecret(env: Env): string {
  const secret = env.COOKIE_SECRET || env.MEDIA_SIGNING_SECRET;
  if (!secret || secret.length < 32) {
    throw new AppError(503, 'Server session secret is not configured.');
  }
  return secret;
}

export async function verifyAdminCredentials(env: Env, username: string, password: string): Promise<boolean> {
  if (typeof username !== 'string' || typeof password !== 'string') return false;
  const expectedUser = env.ADMIN_USERNAME || 'zizoboos';
  const expectedPass = env.ADMIN_PASSWORD;
  if (!expectedPass) return false;

  const [uA, uB, pA, pB] = await Promise.all([
    sha256(username),
    sha256(expectedUser),
    sha256(password),
    sha256(expectedPass),
  ]);
  return timingSafeEqualBytes(uA, uB) && timingSafeEqualBytes(pA, pB);
}

export async function createAdminSessionToken(env: Env): Promise<string> {
  const secret = getAdminSecret(env);
  const expectedUser = env.ADMIN_USERNAME || 'zizoboos';
  const jtiBytes = new Uint8Array(8);
  crypto.getRandomValues(jtiBytes);

  const payload = {
    sub: expectedUser,
    exp: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS,
    jti: toHex(jtiBytes),
  };
  const encoded = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const sig = toBase64Url(await hmacSha256(secret, encoded));
  return `${encoded}.${sig}`;
}

export async function verifyAdminSessionToken(env: Env, token: string | undefined): Promise<string | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const secret = env.COOKIE_SECRET || env.MEDIA_SIGNING_SECRET;
  if (!secret) return null;

  const expectedSig = toBase64Url(await hmacSha256(secret, encoded));
  if (!timingSafeEqualBytes(encoder.encode(sig), encoder.encode(expectedSig))) {
    return null;
  }

  try {
    const parsed = JSON.parse(decoder.decode(fromBase64Url(encoded))) as { sub?: string; exp?: number };
    if (!parsed.sub || !parsed.exp) return null;
    if (Math.floor(Date.now() / 1000) > parsed.exp) return null;
    const expectedUser = env.ADMIN_USERNAME || 'zizoboos';
    const [a, b] = await Promise.all([sha256(parsed.sub), sha256(expectedUser)]);
    if (!timingSafeEqualBytes(a, b)) return null;
    return parsed.sub;
  } catch {
    return null;
  }
}

export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('cookie');
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    path?: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Lax' | 'Strict' | 'None';
    maxAge?: number;
  } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.secure) parts.push('Secure');
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  return parts.join('; ');
}
