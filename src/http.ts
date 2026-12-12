import { AppError, Env } from './types';

export function buildSecurityHeaders(env: Env): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
  };
  if ((env.APP_ENV || 'production') === 'production') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

export function getAllowedCorsOrigin(request: Request, env: Env): string | null {
  const origin = request.headers.get('origin');
  if (!origin) return null;

  const configured = (env.CORS_ORIGINS || 'https://voxdarja.online,https://www.voxdarja.online')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => /^https?:\/\/[\w.-]+(?::\d+)?$/.test(o));

  if ((env.APP_ENV || 'production') !== 'production') {
    configured.push('http://localhost:5173', 'http://localhost:8787', 'http://127.0.0.1:8787');
  }

  // Always allow same-origin requests
  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin || configured.includes(origin)) {
    return origin;
  }
  return null;
}

export function applyResponseHeaders(
  response: Response,
  request: Request,
  env: Env,
  extraSetCookies: string[] = [],
): Response {
  const headers = new Headers(response.headers);
  const sec = buildSecurityHeaders(env);
  for (const [k, v] of Object.entries(sec)) {
    if (!headers.has(k)) headers.set(k, v);
  }

  const allowedOrigin = getAllowedCorsOrigin(request, env);
  if (allowedOrigin) {
    headers.set('Access-Control-Allow-Origin', allowedOrigin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Vary', 'Origin');
  }

  for (const cookie of extraSetCookies) {
    headers.append('Set-Cookie', cookie);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  return new Response(JSON.stringify(data), { status, headers });
}

export async function parseJsonBody<T extends object>(request: Request): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new AppError(400, 'Invalid request body.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'Invalid request body.');
  }
  return body as T;
}

export function getRealClientIp(request: Request): string {
  return request.headers.get('cf-connecting-ip') || '127.0.0.1';
}

export function formatTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  );
}

export function formatDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}
