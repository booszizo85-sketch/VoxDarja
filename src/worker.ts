import { verifyToken } from '@clerk/backend';
import { handleAdminAndTrackingRoutes } from './adminRoutes';
import { convertToWav, isValidWavHeader, transcodeWavToMp3 } from './audio';
import { cleanupExpiredRecordings } from './cleanup';
import {
  buildSignedAudioUrl,
  DEVICE_COOKIE_NAME,
  isValidMediaReference,
  parseCookies,
  serializeCookie,
} from './crypto';
import { D1DatabaseRepo, DEFAULT_RETENTION_HOURS, evaluateUserAccess } from './db';
import { generateTtsAudio } from './gemini';
import {
  applyResponseHeaders,
  formatDate,
  formatTimestamp,
  getAllowedCorsOrigin,
  getRealClientIp,
  jsonResponse,
  parseJsonBody,
} from './http';
import { VOICE_MAPPING } from './prompts';
import { AppError, Env } from './types';

interface CreditRequestBody {
  user_id: string;
  email: string;
  browser_fingerprint?: string | null;
}

interface TTSRequestBody {
  text: string;
  voice_name: string;
  voice_display_name?: string | null;
  speed?: number;
  user_id: string;
  email: string;
  dialect?: string;
  language?: string;
  browser_fingerprint?: string | null;
  output_format?: string;
}

const PUBLIC_VOICE_PREVIEWS = new Set([
  'Zephyr.wav',
  'schedar.wav',
  'Sadachiba.wav',
  'orus.wav',
  'leda.wav',
  'laomedeia.wav',
  'kore.wav',
  'erinome.wav',
  'Enceladus.wav',
  'charon.wav',
  'callirrhoe.wav',
  'Aoede.wav',
  'Algieba.wav',
  'algenib.wav',
  'achernar.wav',
]);

function validateAccountFields(userId: unknown, email?: unknown): asserts userId is string {
  if (typeof userId !== 'string' || !/^[\w-]{1,128}$/.test(userId)) {
    throw new AppError(400, 'Invalid account identifier.');
  }
  if (email !== undefined && (typeof email !== 'string' || email.length > 320)) {
    throw new AppError(400, 'Invalid email address.');
  }
}

function getRetentionHours(env: Env): number {
  const parsed = Number.parseInt(env.AUDIO_RETENTION_HOURS || String(DEFAULT_RETENTION_HOURS), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_RETENTION_HOURS;
}

async function verifyClerkToken(
  request: Request,
  claimedUserId: string,
  env: Env,
  repo: D1DatabaseRepo,
): Promise<void> {
  validateAccountFields(claimedUserId);
  const authHeader = request.headers.get('authorization');
  const bearerMatch = typeof authHeader === 'string' ? /^Bearer\s+(\S+)$/i.exec(authHeader) : null;
  if (!bearerMatch) {
    throw new AppError(401, 'Authentication required via Clerk (Missing Token).');
  }
  if (!env.CLERK_SECRET_KEY || !env.CLERK_SECRET_KEY.trim()) {
    throw new AppError(503, 'Authentication is temporarily unavailable.');
  }

  const token = bearerMatch[1];
  if (token === 'null' || token === 'undefined' || token.split('.').length !== 3) {
    throw new AppError(401, 'Invalid or Expired Clerk Token (missing_jwt).');
  }

  try {
    const verified = await verifyToken(token, { secretKey: env.CLERK_SECRET_KEY.trim() });
    if (!verified || !verified.sub) {
      throw new AppError(401, 'Invalid Clerk Token.');
    }
    if (verified.sub !== claimedUserId) {
      throw new AppError(403, 'User ID mismatch. Spoofing detected.');
    }
    const existingUser = await repo.getUser(claimedUserId);
    if (existingUser?.session_revoked_at && typeof verified.iat === 'number') {
      const revokedMs = Date.parse(existingUser.session_revoked_at);
      if (!Number.isNaN(revokedMs) && verified.iat * 1000 < revokedMs) {
        throw new AppError(401, 'SESSION_REVOKED: تم إنهاء جلستك من قبل الإدارة.');
      }
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    const reasonRaw =
      (err && typeof err === 'object' && 'reason' in err && (err as { reason?: unknown }).reason) ||
      (err instanceof Error ? err.message : err);
    const reason = String(reasonRaw || 'unknown');
    console.warn('Clerk verifyToken failed:', reason);
    throw new AppError(401, `Invalid or Expired Clerk Token (${reason.slice(0, 60)}).`);
  }
}

function getOrCreateDeviceCookie(
  request: Request,
  env: Env,
): { cookieId: string; setCookieHeader: string | null } {
  const cookies = parseCookies(request);
  const existing = cookies[DEVICE_COOKIE_NAME];
  if (existing) {
    return { cookieId: existing, setCookieHeader: null };
  }
  const cookieId = crypto.randomUUID();
  const isProd = (env.APP_ENV || 'production') === 'production';
  const setCookieHeader = serializeCookie(DEVICE_COOKIE_NAME, cookieId, {
    path: '/',
    httpOnly: true,
    secure: isProd,
    sameSite: 'Lax',
    maxAge: 60 * 60 * 24 * 365,
  });
  return { cookieId, setCookieHeader };
}

async function handleSignedAudio(
  url: URL,
  env: Env,
  repo: D1DatabaseRepo,
  disposition: 'inline' | 'attachment',
): Promise<Response> {
  const userId = url.searchParams.get('user_id');
  const filename = url.searchParams.get('filename');
  const expiresStr = url.searchParams.get('expires');
  const signature = url.searchParams.get('signature');
  const format = (url.searchParams.get('format') || 'wav').toLowerCase();

  if (!userId || !filename || !expiresStr || !signature) {
    throw new AppError(403, 'رابط الملف غير صالح أو انتهت صلاحيته.');
  }
  if (format !== 'wav' && format !== 'mp3') {
    throw new AppError(400, 'صيغة التنزيل غير مدعومة.');
  }

  const expires = Number(expiresStr);
  const validSig = await isValidMediaReference(env.MEDIA_SIGNING_SECRET, userId, filename, expires, signature);
  if (!validSig) {
    throw new AppError(403, 'رابط الملف غير صالح أو انتهت صلاحيته.');
  }

  // Enforce ownership, non-deleted state, and 72-hour retention window in D1
  const gen = await repo.getActiveGenerationForFile(userId, filename);
  if (!gen) {
    throw new AppError(404, 'الملف الصوتي غير متاح أو انتهت صلاحيته (72 ساعة).');
  }

  const r2Key = gen.r2_key || `users/${userId}/${filename}`;
  const object = await env.R2_BUCKET.get(r2Key);
  if (!object) {
    throw new AppError(404, 'الملف الصوتي غير متاح.');
  }

  const wavBytes = new Uint8Array(await object.arrayBuffer());
  if (wavBytes.byteLength < 44 || wavBytes.byteLength > 25 * 1024 * 1024) {
    throw new AppError(404, 'الملف الصوتي غير متاح.');
  }
  if (!isValidWavHeader(wavBytes)) {
    throw new AppError(415, 'صيغة الملف الصوتي غير صالحة.');
  }

  const audioBytes = format === 'mp3' ? transcodeWavToMp3(wavBytes) : wavBytes;
  const responseName = filename.replace(/\.(?:wav|mp3)$/i, `.${format}`);

  return new Response(audioBytes, {
    status: 200,
    headers: {
      'Content-Type': format === 'mp3' ? 'audio/mpeg' : 'audio/wav',
      'Content-Disposition': `${disposition}; filename="${responseName}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

async function routeRequest(
  request: Request,
  env: Env,
  extraCookies: string[],
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    const allowedOrigin = getAllowedCorsOrigin(request, env);
    if (!allowedOrigin) {
      return new Response(null, { status: 204 });
    }
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': allowedOrigin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
        Vary: 'Origin',
      },
    });
  }

  // Health check
  if (method === 'GET' && path === '/health') {
    return jsonResponse({
      status: 'ok',
      runtime: 'cloudflare-workers',
      timestamp: new Date().toISOString(),
      retention_hours: getRetentionHours(env),
    });
  }

  // Public voice previews from Static Assets
  if (method === 'GET' && path.startsWith('/voice/')) {
    const filename = path.slice('/voice/'.length);
    if (!filename || !PUBLIC_VOICE_PREVIEWS.has(filename)) {
      throw new AppError(404, 'Voice preview not found.');
    }
    const assetRes = await env.ASSETS.fetch(new Request(url.toString(), request));
    if (!assetRes.ok) {
      throw new AppError(404, 'Voice preview not found.');
    }
    const headers = new Headers(assetRes.headers);
    headers.set('Content-Type', 'audio/wav');
    headers.set('Cache-Control', 'public, max-age=86400');
    return new Response(assetRes.body, { status: 200, headers });
  }

  // Dashboard HTML route
  if (method === 'GET' && (path === '/dashboard' || path === '/dashboard/')) {
    let assetRes = await env.ASSETS.fetch(new Request(new URL('/dashboard', url.origin).toString(), request));
    if (!assetRes.ok) {
      assetRes = await env.ASSETS.fetch(new Request(new URL('/dashboard.html', url.origin).toString(), request));
    }
    if (!assetRes.ok) {
      throw new AppError(404, 'Dashboard not found.');
    }
    const headers = new Headers(assetRes.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Cache-Control', 'no-cache');
    return new Response(assetRes.body, { status: 200, headers });
  }

  const repo = new D1DatabaseRepo(env.DB);

  // Admin & visit tracking routes
  const adminOrTrackingRes = await handleAdminAndTrackingRoutes(request, url, env, repo);
  if (adminOrTrackingRes) {
    return adminOrTrackingRes;
  }

  // POST /api/user-credits
  if (method === 'POST' && path === '/api/user-credits') {
    const body = await parseJsonBody<CreditRequestBody>(request);
    validateAccountFields(body.user_id, body.email);
    if (
      body.browser_fingerprint != null &&
      (typeof body.browser_fingerprint !== 'string' || body.browser_fingerprint.length > 256)
    ) {
      throw new AppError(400, 'Invalid device fingerprint.');
    }
    await verifyClerkToken(request, body.user_id, env, repo);

    const ip = getRealClientIp(request);
    const { cookieId, setCookieHeader } = getOrCreateDeviceCookie(request, env);
    if (setCookieHeader) extraCookies.push(setCookieHeader);

    let user = await repo.getUser(body.user_id);
    if (user) {
      await repo.trackAntiFraud(body.user_id, body.browser_fingerprint, cookieId);
      const res = await repo.createOrGetUser({
        user_id: body.user_id,
        email: body.email,
        ip,
        browser_fingerprint: body.browser_fingerprint,
      });
      user = res.user;
    } else {
      const [dupGuard, dupFp] = await Promise.all([
        repo.isDuplicateAntiFraud(body.user_id, body.browser_fingerprint, cookieId),
        body.browser_fingerprint ? repo.hasFingerprintElsewhere(body.browser_fingerprint, body.user_id) : false,
      ]);
      const isFraud = dupGuard || dupFp;
      await repo.trackAntiFraud(body.user_id, body.browser_fingerprint, cookieId);
      const res = await repo.createOrGetUser({
        user_id: body.user_id,
        email: body.email,
        ip,
        browser_fingerprint: body.browser_fingerprint,
        isFraud,
      });
      user = res.user;
    }

    const ev = evaluateUserAccess(user);
    if (ev.status === 'fraud') {
      throw new AppError(403, 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.');
    }

    return jsonResponse({
      used_credit_tts: ev.effectiveRemainingCredits === 0 ? user.total_credit_tts : user.used_credit_tts,
      total_credit_tts: user.total_credit_tts,
      effective_remaining_tts: ev.effectiveRemainingCredits,
      account_status: ev.status,
      ban_reason: user.ban_reason || undefined,
      expires_at: user.subscription.expires_at,
    });
  }

  // POST /api/user-history (strictly 72-hour active recordings)
  if (method === 'POST' && path === '/api/user-history') {
    const body = await parseJsonBody<CreditRequestBody>(request);
    validateAccountFields(body.user_id, body.email);
    await verifyClerkToken(request, body.user_id, env, repo);

    try {
      const activeGens = await repo.getActiveUserHistory(body.user_id);
      const history = await Promise.all(
        activeGens.map(async (g) => ({
          filename: g.filename,
          voice_name: g.voice_name,
          audio_url: await buildSignedAudioUrl(env.MEDIA_SIGNING_SECRET, body.user_id, g.filename),
          created_at: formatTimestamp(new Date(Date.parse(g.created_at) || Date.now())),
          expires_at: g.expires_at,
        })),
      );
      return jsonResponse({ history });
    } catch (err) {
      console.error('❌ Error getting history:', err instanceof Error ? err.message : String(err));
      return jsonResponse({ history: [] });
    }
  }

  // POST /api/tts
  if (method === 'POST' && path === '/api/tts') {
    const body = await parseJsonBody<TTSRequestBody>(request);

    if (typeof body.text !== 'string') throw new AppError(400, 'Invalid text.');
    if (body.text.length > 770) {
      throw new AppError(400, 'تجاوز النص الحد الأقصى المسموح به (770 حرفًا). يرجى تقليص النص لإتمام عملية التوليد.');
    }
    if (!body.text.trim()) {
      throw new AppError(400, 'الرجاء إدخال النص');
    }
    validateAccountFields(body.user_id, body.email);
    if (body.output_format != null && (typeof body.output_format !== 'string' || body.output_format.toLowerCase() !== 'wav')) {
      throw new AppError(400, 'يرجى اختيار صيغة WAV؛ التحويل إلى MP3 متاح عند التنزيل.');
    }
    if (
      typeof body.voice_name !== 'string' ||
      ![...Object.keys(VOICE_MAPPING), ...Object.values(VOICE_MAPPING)].includes(body.voice_name)
    ) {
      throw new AppError(400, 'الصوت المحدد غير صالح.');
    }
    if (
      body.browser_fingerprint != null &&
      (typeof body.browser_fingerprint !== 'string' || body.browser_fingerprint.length > 256)
    ) {
      throw new AppError(400, 'Invalid device fingerprint.');
    }

    await verifyClerkToken(request, body.user_id, env, repo);

    const ip = getRealClientIp(request);
    const { cookieId, setCookieHeader } = getOrCreateDeviceCookie(request, env);
    if (setCookieHeader) extraCookies.push(setCookieHeader);

    let user = await repo.getUser(body.user_id);
    if (user) {
      await repo.trackAntiFraud(body.user_id, body.browser_fingerprint, cookieId);
      const res = await repo.createOrGetUser({
        user_id: body.user_id,
        email: body.email,
        ip,
        browser_fingerprint: body.browser_fingerprint,
      });
      user = res.user;
    } else {
      const [dupGuard, dupFp] = await Promise.all([
        repo.isDuplicateAntiFraud(body.user_id, body.browser_fingerprint, cookieId),
        body.browser_fingerprint ? repo.hasFingerprintElsewhere(body.browser_fingerprint, body.user_id) : false,
      ]);
      const isFraud = dupGuard || dupFp;
      await repo.trackAntiFraud(body.user_id, body.browser_fingerprint, cookieId);
      const res = await repo.createOrGetUser({
        user_id: body.user_id,
        email: body.email,
        ip,
        browser_fingerprint: body.browser_fingerprint,
        isFraud,
      });
      user = res.user;
    }

    const accessCheck = evaluateUserAccess(user);
    if (!accessCheck.canGenerate) {
      throw new AppError(403, accessCheck.reason || 'active your account');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error('Request timeout (115s)')), 115_000);
    request.signal?.addEventListener('abort', () => controller.abort(new Error('Client disconnected')), { once: true });

    let audioPcm: Uint8Array;
    let mimeType: string;

    try {
      const result = await generateTtsAudio({
        apiKeys: env.GEMINI_API_KEYS,
        text: body.text,
        voiceName: body.voice_name,
        dialect: body.dialect,
        language: body.language,
        signal: controller.signal,
      });
      audioPcm = result.audio;
      mimeType = result.mimeType;
    } catch (err) {
      clearTimeout(timeoutId);
      if (controller.signal.aborted) {
        return new Response(null, { status: 499 });
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('TTS generation failed:', errMsg);
      await repo.recordGeneration({
        user_id: body.user_id,
        email: body.email,
        filename: '',
        r2_key: '',
        voice_name: body.voice_display_name || body.voice_name,
        dialect: body.dialect || 'الجزائرية',
        language: body.language || 'العربية',
        text_preview: body.text.slice(0, 120),
        char_count: body.text.length,
        credits_deducted: 0,
        duration_seconds: 0,
        status: 'failed',
        error_message: errMsg.slice(0, 200),
        created_at: new Date().toISOString(),
      });
      throw new AppError(502, 'تعذر إنشاء الصوت حالياً. يرجى المحاولة مرة أخرى لاحقاً.');
    } finally {
      clearTimeout(timeoutId);
    }

    if (!audioPcm || audioPcm.byteLength < 100) {
      throw new AppError(500, 'خطأ غير متوقع في جلب الصوت من الخادم. يرجى المحاولة مرة أخرى.');
    }

    const finalWavData = convertToWav(audioPcm, mimeType);
    const filename = `vox_studio_${crypto.randomUUID()}.wav`;
    const r2Key = `users/${body.user_id}/${filename}`;
    const retentionHours = getRetentionHours(env);
    const nowIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + retentionHours * 3600 * 1000).toISOString();
    const voiceLabel =
      (body.voice_display_name && String(body.voice_display_name).trim()) ||
      (body.voice_name && String(body.voice_name).trim()) ||
      'Zephyr';

    try {
      await env.R2_BUCKET.put(r2Key, finalWavData, {
        httpMetadata: {
          contentType: 'audio/wav',
          contentDisposition: `attachment; filename="${filename}"`,
        },
        customMetadata: {
          user_id: body.user_id,
          created_at: nowIso,
          expires_at: expiresAtIso,
        },
      });

      const signedUrl = await buildSignedAudioUrl(env.MEDIA_SIGNING_SECRET, body.user_id, filename);
      const updatedUsed = await repo.incrementUserCreditsUsed(body.user_id);
      const durationSeconds = Math.max(1, Math.round((finalWavData.byteLength - 44) / 48000));

      await repo.recordGeneration(
        {
          user_id: body.user_id,
          email: body.email,
          filename,
          r2_key: r2Key,
          voice_name: voiceLabel,
          dialect: body.dialect || 'الجزائرية',
          language: body.language || 'العربية',
          text_preview: body.text.slice(0, 120),
          char_count: body.text.length,
          credits_deducted: 1,
          duration_seconds: durationSeconds,
          status: 'success',
          created_at: nowIso,
        },
        retentionHours,
      );

      return jsonResponse({
        audio_url: signedUrl,
        filename,
        used_credit_tts: updatedUsed,
        total_credit_tts: user.total_credit_tts,
        expires_at: expiresAtIso,
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      console.error('❌ Critical error during R2/D1 storage pipeline:', err instanceof Error ? err.message : String(err));
      throw new AppError(500, 'حدث خطأ في حفظ ملفك الصوتي سحابياً. لم يتم خصم الرصيد. يرجى إعادة المحاولة.');
    }
  }

  // GET /api/audio & GET /api/download
  if (method === 'GET' && path === '/api/audio') {
    return handleSignedAudio(url, env, repo, 'inline');
  }
  if (method === 'GET' && path === '/api/download') {
    return handleSignedAudio(url, env, repo, 'attachment');
  }

  // POST /api/welcome-check
  if (method === 'POST' && path === '/api/welcome-check') {
    const body = await parseJsonBody<CreditRequestBody>(request);
    validateAccountFields(body.user_id, body.email);
    await verifyClerkToken(request, body.user_id, env, repo);

    const todayStr = formatDate(new Date());
    const user = await repo.getUser(body.user_id);
    if (user && user.last_welcome_shown_date === todayStr) {
      return jsonResponse({ show_welcome: false });
    }
    return jsonResponse({ show_welcome: true });
  }

  // Fallback to Static Assets (index.html, favicon.ico, etc.)
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const extraCookies: string[] = [];
    try {
      const response = await routeRequest(request, env, extraCookies);
      return applyResponseHeaders(response, request, env, extraCookies);
    } catch (err) {
      if (err instanceof AppError) {
        return applyResponseHeaders(
          jsonResponse({ detail: err.message }, err.statusCode),
          request,
          env,
          extraCookies,
        );
      }
      console.error('❌ Unhandled Worker error:', err instanceof Error ? err.stack || err.message : String(err));
      return applyResponseHeaders(
        jsonResponse({ detail: 'Internal server error.' }, 500),
        request,
        env,
        extraCookies,
      );
    }
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(cleanupExpiredRecordings(env));
  },
};
