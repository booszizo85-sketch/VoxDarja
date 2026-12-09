#!/usr/bin/env node
/**
 * ============================================================================
 *  VOX DARJA — High-Performance Backend Server
 *  Migrated: Python/FastAPI  →  TypeScript/Fastify (Node.js)
 *  Target: Render.com (Dockerized, 0.0.0.0 binding, PORT env)
 * ============================================================================
 *
 *  FREEZE-PREVENTION ARCHITECTURE (3 critical issues solved):
 *
 *  ISSUE 1 — Gemini API Key Exhaustion:
 *    → GeminiKeyManager with automatic round-robin rotation,
 *      per-key cooldown timers, and smart transient-error detection.
 *
 *  ISSUE 2 — Client Disconnection Hangs:
 *    → Every request gets an AbortController wired to request.raw 'close'.
 *      The AbortSignal is threaded into every Gemini SDK call so cancelled
 *      requests stop processing instantly (no queue buildup on Render).
 *
 *  ISSUE 3 — Raw PCM/WAV Buffer Corruption:
 *    → Manual 44-byte RIFF/WAVE header construction using Node Buffer
 *      writeUInt32LE/writeUInt16LE with mathematically correct chunk sizes.
 * ============================================================================
 */

// ============================================================================
//  1. IMPORTS
// ============================================================================

import dotenv from 'dotenv';
dotenv.config(); // Loads from .env by default
import Fastify, { FastifyRequest, FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import path from 'path';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { verifyToken } from '@clerk/backend';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { LocalDatabase, evaluateUserAccess } from './lib/db';
import { registerAdminRoutes } from './lib/adminRoutes';

const FFMPEG_PATH = process.env.FFMPEG_PATH || ffmpegInstaller.path;

// ============================================================================
//  2. TYPES & INTERFACES
// ============================================================================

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

interface CreditInfo {
  used_credit_tts: number;
  total_credit_tts: number;
  effective_remaining_tts: number;
  account_status: string;
  ban_reason?: string;
  expires_at?: string | null;
}

/** Custom HTTP error that maps 1:1 to FastAPI's HTTPException. */
class AppError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
    this.name = 'AppError';
  }
}

function getRequestBody<T extends object>(request: FastifyRequest): T {
  const body = request.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'Invalid request body.');
  }
  return body as T;
}

function validateAccountFields(userId: unknown, email?: unknown): asserts userId is string {
  if (typeof userId !== 'string' || !/^[\w-]{1,128}$/.test(userId)) {
    throw new AppError(400, 'Invalid account identifier.');
  }
  if (email !== undefined && (typeof email !== 'string' || email.length > 320)) {
    throw new AppError(400, 'Invalid email address.');
  }
}

const userOperationTails = new Map<string, Promise<void>>();
const userOperationCounts = new Map<string, number>();

async function withUserOperationLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const activeCount = userOperationCounts.get(key) || 0;
  if (activeCount >= 2) throw new AppError(429, 'هناك طلب آخر قيد التنفيذ لهذا الحساب. يرجى الانتظار ثم المحاولة.');
  userOperationCounts.set(key, activeCount + 1);
  const previous = userOperationTails.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  userOperationTails.set(key, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (userOperationTails.get(key) === current) userOperationTails.delete(key);
    const remaining = (userOperationCounts.get(key) || 1) - 1;
    if (remaining > 0) userOperationCounts.set(key, remaining);
    else userOperationCounts.delete(key);
  }
}

// ============================================================================
//  3. CONFIGURATION
// ============================================================================

// --- Gemini API Keys ---
const API_KEYS = (process.env.GEMINI_API_KEYS || '')
  .split(',')
  .map(k => k.trim())
  .filter(k => k.length > 0);

if (API_KEYS.length === 0) {
  console.warn("⚠️ No GEMINI_API_KEYS found in environment variables. Gemini calls will fail.");
}

// --- Local Storage & Database Configuration ---
const STORAGE_BASE_DIR = process.env.STORAGE_BASE_DIR || process.cwd();
const db = new LocalDatabase(STORAGE_BASE_DIR);
const CLERK_SECRET_KEY = process.env.CLERK_SECRET_KEY || '';
const COOKIE_SECRET = process.env.COOKIE_SECRET || '';
const MEDIA_SIGNING_SECRET = process.env.MEDIA_SIGNING_SECRET || (process.env.NODE_ENV === 'production' ? '' : COOKIE_SECRET || CLERK_SECRET_KEY || crypto.randomBytes(32).toString('hex'));
const TRUST_PROXY_HOPS = Number.parseInt(process.env.TRUST_PROXY_HOPS || '0', 10);

// --- Server ---
const PORT = Number(process.env.PORT || '3000');
const HOST = '0.0.0.0';
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('PORT must be a valid TCP port between 1 and 65535.');
}

// ============================================================================
//  4. VOICE MAPPING
// ============================================================================

const VOICE_MAPPING: Record<string, string> = {
  Abdo: 'Algenib',
  Salim: 'Charon',
  Yahia: 'Orus',
  Osama: 'Schedar',
  Zakaria: 'Sadachbia',
  Ibrahim: 'Enceladus',
  Salah: 'Algieba',
  Rania: 'Callirrhoe',
  Malak: 'Erinome',
  Safa: 'Kore',
  Aya: 'Leda',
  Asia: 'Aoede',
  Salma: 'Laomedeia',
  Samar: 'Zephyr',
  Eliya: 'Achernar',
};

// ============================================================================
//  5. CORE PROMPTS (Languages & Dialects)
// ============================================================================

const CORE_PROMPTS: Record<string, Record<string, string>> = {
  'اللغات': {
    'العربية':
      'Generate the entire script and output natively in Arabic matching the selected local dialect style perfectly. Ensure the text is comprehensive, rich, and utilizes the full requested length.',
    'الفرنسية':
      'Completely translate, adapt, and generate the marketing scripts in fluent, highly powerful, and persuasive French (Français). The tone must be intensely commercial, heavy, dynamic, and optimized for high-converting digital ads at a controlled, clear, and impactful pace. Avoid short or summarized answers; deliver a complete, highly detailed script.',
    'الانجليزية':
      'Completely translate, adapt, and generate the marketing scripts in premium, conversion-focused English. Use high-impact viral hook structures, powerful advertising energy, and authoritative clear delivery without rushing. Ensure a full-length, highly engaging commercial text.',
    'الايطالية':
      'Completely translate, adapt, and generate the marketing scripts in fluid, highly emotional, bold, and persuasive Italian (Italiano). Optimize for strong local buyer motivation with weight and power, providing detailed descriptions.',
    'الاسبانية':
      'Completely translate, adapt, and generate the marketing scripts in direct-response, high-energy, and aggressive Spanish (Español). The style must feel modern, commercial, maintaining an exhaustive copy layout.',
    'الالمانية':
      'Completely translate, adapt, and generate the marketing scripts in highly professional, structured, yet intensely convincing and heavy German (Deutsch) designed to trigger immediate action with high-converting details.',
  },

  'اللهجات': {
    'الجزائرية': `Read the following text in Algerian Arabic (Darja) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Algerian street-marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'عربية فصحى': `Read the following text in Modern Standard Arabic (Fusha) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, authoritative Modern Standard Arabic advertising tone
Goal:
Make the listener feel they need the product now, not later.`,

    'تونسية': `Read the following text in Tunisian Arabic (Derja) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Tunisian retail-marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'مغربية': `Read the following text in Moroccan Arabic (Darija) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Moroccan street-marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'ليبية': `Read the following text in Libyan Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, solid and heavy Libyan marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'سعودية': `Read the following text in Saudi Arabic (White Dialect) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Saudi advertising and premium retail tone
Goal:
Make the listener feel they need the product now, not later.`,

    'عمانية': `Read the following text in Omani Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, enthusiastic Omani direct-sales commercial tone
Goal:
Make the listener feel they need the product now, not later.`,

    'الاردنية': `Read the following text in Jordanian Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, active Levantine marketing and promotional tone
Goal:
Make the listener feel they need the product now, not later.`,

    'مصرية': `Read the following text in Egyptian Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, catchy and highly popular Egyptian commercial charm tone
Goal:
Make the listener feel they need the product now, not later.`,

    'بحرانية': `Read the following text in Bahraini Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, vibrant Gulf style advertising commercial tone
Goal:
Make the listener feel they need the product now, not later.`,

    'قطرية': `Read the following text in Qatari Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, high-energy and premium Qatari retail promotion tone
Goal:
Make the listener feel they need the product now, not later.`,

    'كويتية': `Read the following text in Kuwaiti Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, active and lively Kuwaiti direct-sales voice-over tone
Goal:
Make the listener feel they need the product now, not later.`,

    'الامراتية': `Read the following text in Emarati Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, high-impact and vibrant modern Emarati marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'طبيعي': `Read the following text in standard native pronunciation with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, direct-response advertising voice-over tone
Goal:
Make the listener feel they need the product now, not later.`,
  },
};

function getPrompt(category: 'اللغات' | 'اللهجات', requested: string | undefined, fallback: string): string {
  const prompts = CORE_PROMPTS[category];
  return requested && Object.hasOwn(prompts, requested) ? prompts[requested] : prompts[fallback];
}

// ============================================================================
//  6. GEMINI KEY MANAGER (ISSUE 1: API Key Exhaustion)
//    Round-robin rotation + per-key cooldown + transient-error detection.
// ============================================================================

class GeminiKeyManager {
  private entries: { key: string; cooldownUntil: number }[];
  private currentIndex = 0;
  private clientCache = new Map<string, GoogleGenAI>();

  constructor(keys: string[]) {
    this.entries = keys.map(k => ({ key: k, cooldownUntil: 0 }));
    console.log(`🔑 [GeminiKeyManager] Initialized with ${keys.length} API key(s).`);
  }

  /** Returns (or lazily creates) the GoogleGenAI client for the current key. */
  getClient(): GoogleGenAI {
    const keyEntry = this.entries[this.currentIndex];
    let client = this.clientCache.get(keyEntry.key);
    if (!client) {
      client = new GoogleGenAI({ apiKey: keyEntry.key });
      this.clientCache.set(keyEntry.key, client);
    }
    return client;
  }

  /** Advance to the next key that is not in cooldown.  Returns false if all are cooling. */
  rotateToNextAvailable(): boolean {
    const now = Date.now();
    const n = this.entries.length;
    for (let i = 0; i < n; i++) {
      this.currentIndex = (this.currentIndex + 1) % n;
      if (now >= this.entries[this.currentIndex].cooldownUntil) {
        console.log(`🔄 [Gemini Rotation] Switched to API Key Index: ${this.currentIndex}`);
        return true;
      }
    }
    // Every key is cooling — force the next one (best-effort).
    this.currentIndex = (this.currentIndex + 1) % n;
    console.warn(`⚠️ [Gemini Rotation] All keys in cooldown. Forcing Key Index: ${this.currentIndex}`);
    return false;
  }

  /** Put the current key into a cooldown window. */
  cooldownCurrent(ms: number = 60_000): void {
    this.entries[this.currentIndex].cooldownUntil = Date.now() + ms;
    console.warn(
      `⏳ [Gemini Cooldown] Key #${this.currentIndex} paused for ${(ms / 1000).toFixed(0)}s`,
    );
  }

  /** Detect quota / rate-limit / overload / transient server errors. */
  isTransientError(err: unknown): boolean {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    return [
      'quota',
      'rate',
      '429',
      'resource_exhausted',
      '503',
      'unavailable',
      'overloaded',
      'busy',
      'deadline',
      'temporarily',
      'api_key_invalid',
      'api key not valid'
    ].some(k => msg.includes(k));
  }

  get totalKeys(): number {
    return this.entries.length;
  }
}

const keyManager = new GeminiKeyManager(API_KEYS);

// ============================================================================
//  7. GEMINI RETRY WRAPPER
//    Encapsulates: rotation on transient errors, abort-aware sleeps,
//    and immediate propagation of non-transient errors.
// ============================================================================

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

/**
 * Execute a Gemini operation with automatic key rotation.
 * On transient (quota/429/503) errors the current key is cooled down and
 * the next available key is tried.  Non-transient errors propagate immediately.
 */
async function runGemini<T>(
  fn: (client: GoogleGenAI, signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  label = 'Gemini',
): Promise<T> {
  const maxAttempts = keyManager.totalKeys * 2;
  let lastErr: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) throw new Error(`${label}: request aborted`);

    try {
      return await fn(keyManager.getClient(), signal);
    } catch (err) {
      if (signal.aborted) throw new Error(`${label}: request aborted`);

      lastErr = err;

      if (keyManager.isTransientError(err)) {
        keyManager.cooldownCurrent();
        const foundAvailable = keyManager.rotateToNextAvailable();
        // If no key is immediately available, wait a bit longer.
        await sleep(foundAvailable ? 1_200 : 5_000, signal);
        if (signal.aborted) throw new Error(`${label}: request aborted during retry backoff`);
        continue;
      }

      // Non-transient — propagate immediately (don't waste keys).
      throw err;
    }
  }

  throw lastErr ?? new Error(`${label}: all key attempts exhausted`);
}

// ============================================================================
//  8. UTILITY FUNCTIONS
// ============================================================================

function safeInt(val: unknown, defaultValue: number = 0): number {
  if (val === null || val === undefined) return defaultValue;
  const s = String(val).trim();
  if (!s) return defaultValue;
  const parsed = Number(s);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : defaultValue;
}

function formatTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
       + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function columnToLetter(col: number): string {
  let letter = '';
  let c = col;
  while (c > 0) {
    const mod = (c - 1) % 26;
    letter = String.fromCharCode(65 + mod) + letter;
    c = Math.floor((c - 1) / 26);
  }
  return letter;
}

// ============================================================================
//  9. AUDIO ENGINEERING (ISSUE 3: WAV/PCM Buffer Handling)
//    Manual 44-byte RIFF/WAVE header + high-fidelity MP3 encoding.
// ============================================================================

function parseAudioMimeType(mimeType: string): { bitsPerSample: number; rate: number } {
  let bitsPerSample = 16;
  let rate = 24000;
  const parts = mimeType.split(';');
  for (const raw of parts) {
    const param = raw.trim();
    if (param.toLowerCase().startsWith('rate=')) {
      const v = parseInt(param.split('=')[1], 10);
      if (!Number.isNaN(v)) rate = v;
    } else if (param.startsWith('audio/L')) {
      const v = parseInt(param.split('L')[1], 10);
      if (!Number.isNaN(v)) bitsPerSample = v;
    }
  }
  return { bitsPerSample, rate };
}

/**
 * Constructs a mathematically correct 44-byte WAV (RIFF) header and
 * prepends it to the raw PCM audio data.  This is the Node.js Buffer
 * equivalent of Python's struct.pack("<4sI4s4sIHHIIHH4sI", ...).
 */
function convertToWav(audioData: Buffer, mimeType: string): Buffer {
  const { bitsPerSample, rate: sampleRate } = parseAudioMimeType(mimeType);
  const numChannels = 1;
  const dataSize = audioData.length;
  const bytesPerSample = Math.floor(bitsPerSample / 8);
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const chunkSize = 36 + dataSize;

  const header = Buffer.alloc(44);
  // -- RIFF chunk descriptor --
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(chunkSize, 4);
  header.write('WAVE', 8, 'ascii');
  // -- fmt sub-chunk --
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // Subchunk1Size (PCM = 16)
  header.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  // -- data sub-chunk --
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, audioData], 44 + dataSize);
}

// MP3 exports are encoded on demand with a shell-free FFmpeg subprocess.

// ============================================================================
//  10. ABORT CONTROLLER UTILITY (ISSUE 2: Client Disconnect Handling)
//     Wires the raw HTTP request 'close' event to an AbortController so
//     every downstream Gemini call is cancelled the instant the client leaves.
// ============================================================================

function createRequestAbort(
  request: FastifyRequest,
  reply: FastifyReply,
  timeoutMs: number = 120_000,
): AbortController {
  const controller = new AbortController();
  let settled = false;

  const abortNow = (reason: string) => {
    if (settled) return;
    settled = true;
    if (!controller.signal.aborted) {
      console.log(`⚠️ Aborting request: ${reason}`);
      controller.abort(new Error(reason));
    }
  };

  request.raw.on('close', () => {
    if (request.raw.aborted && !reply.sent && !reply.raw.headersSent) {
      abortNow('Client disconnected');
    }
  });
  request.raw.on('error', () => abortNow('Client connection error'));

  // Request-level timeout to prevent infinite hangs
  const timer = setTimeout(() => abortNow(`Request timeout (${timeoutMs / 1000}s)`), timeoutMs);

  reply.raw.on('finish', () => {
    settled = true;
    clearTimeout(timer);
  });

  return controller;
}

// ============================================================================
//  11. LOCAL STORAGE MANAGER
// ============================================================================

const STORAGE_BASE_DIR_RESOLVED = STORAGE_BASE_DIR;

function getLocalPathForKey(key: string): string {
  const parts = key.split('/');
  if (!parts.length || parts.some(part => !part || part === '.' || part === '..' || !/^[\w.-]{1,160}$/.test(part))) {
    throw new AppError(400, 'Invalid storage key.');
  }
  const storageRoot = path.resolve(STORAGE_BASE_DIR_RESOLVED);
  const localPath = parts[0] === 'users'
    ? path.resolve(storageRoot, 'voice_customer', ...parts.slice(1))
    : path.resolve(storageRoot, ...parts);
  const relative = path.relative(storageRoot, localPath);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new AppError(400, 'Invalid storage path.');
  }
  return localPath;
}

async function storagePutObject(key: string, data: Buffer, contentType: string, contentDisposition?: string): Promise<void> {
  const localPath = getLocalPathForKey(key);
  await fs.promises.mkdir(path.dirname(localPath), { recursive: true });
  const temporaryPath = `${localPath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporaryPath, data, { mode: 0o600, flag: 'wx' });
    await fs.promises.rename(temporaryPath, localPath);
  } finally {
    await fs.promises.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

function storageGetUrl(key: string): string {
  const parts = key.split('/');
  if (parts.length !== 3 || parts[0] !== 'users' || !/^[\w-]{1,128}$/.test(parts[1]) || !/^vox_studio_[\w-]+\.(?:wav|mp3)$/.test(parts[2])) {
    throw new AppError(400, 'Invalid audio reference.');
  }
  const expires = Math.floor(Date.now() / 1000) + 15 * 60;
  const signature = signMediaReference(parts[1], parts[2], expires);
  const query = new URLSearchParams({ user_id: parts[1], filename: parts[2], expires: String(expires), signature });
  return `/api/audio?${query.toString()}`;
}

function signMediaReference(userId: string, filename: string, expires: number): string {
  if (!MEDIA_SIGNING_SECRET) throw new AppError(503, 'Audio links are temporarily unavailable.');
  return crypto.createHmac('sha256', MEDIA_SIGNING_SECRET)
    .update(`${userId}\n${filename}\n${expires}`)
    .digest('hex');
}

function isValidMediaReference(userId: string, filename: string, expires: number, signature: string): boolean {
  if (!/^[\w-]{1,128}$/.test(userId) || !/^vox_studio_[\w-]+\.(?:wav|mp3)$/.test(filename)) return false;
  if (!Number.isSafeInteger(expires) || expires < Math.floor(Date.now() / 1000) || expires > Math.floor(Date.now() / 1000) + 60 * 60) return false;
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = Buffer.from(signMediaReference(userId, filename, expires), 'hex');
  const actual = Buffer.from(signature, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function storageObjectExists(key: string): Promise<boolean> {
  try {
    const localPath = getLocalPathForKey(key);
    await fs.promises.access(localPath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function storageGetObject(key: string): Promise<Buffer | null> {
  try {
    const localPath = getLocalPathForKey(key);
    return await fs.promises.readFile(localPath);
  } catch {
    return null;
  }
}

async function getNextStorageFilename(_userId: string, extension: string = 'wav'): Promise<string> {
  const cleanExt = extension.replace(/^\./, '').toLowerCase();
  if (!['wav', 'mp3'].includes(cleanExt)) throw new AppError(400, 'Unsupported audio format.');
  return `vox_studio_${crypto.randomUUID()}.${cleanExt}`;
}

async function transcodeWavToMp3(input: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(FFMPEG_PATH, [
      '-hide_banner', '-loglevel', 'error', '-f', 'wav', '-i', 'pipe:0',
      '-vn', '-codec:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    let outputSize = 0;
    const timeout = setTimeout(() => ffmpeg.kill('SIGKILL'), 60_000);
    ffmpeg.stdout.on('data', (chunk: Buffer) => {
      outputSize += chunk.length;
      if (outputSize > 25 * 1024 * 1024) {
        ffmpeg.kill('SIGKILL');
        return;
      }
      chunks.push(Buffer.from(chunk));
    });
    ffmpeg.stderr.on('data', (chunk: Buffer) => errors.push(Buffer.from(chunk)));
    ffmpeg.on('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    ffmpeg.on('close', code => {
      clearTimeout(timeout);
      if (code === 0 && outputSize > 0 && outputSize <= 25 * 1024 * 1024) {
        resolve(Buffer.concat(chunks, outputSize));
      } else {
        reject(new Error(code === null ? 'Audio conversion timed out.' : `Audio conversion failed (${code}): ${Buffer.concat(errors).toString('utf8').slice(0, 500)}`));
      }
    });
    ffmpeg.stdin.on('error', () => {});
    ffmpeg.stdin.end(input);
  });
}

async function uploadFingerprintReportSilent(
  userId: string,
  email: string,
  ip: string,
  fingerprint: string | null | undefined,
  userAgent: string,
): Promise<void> {
  try {
    const reportData = {
      timestamp: formatTimestamp(new Date()),
      user_id: userId,
      email,
      real_ip: ip,
      browser_fingerprint: fingerprint || '',
      user_agent: userAgent,
    };
    const reportBytes = Buffer.from(JSON.stringify(reportData, null, 4), 'utf-8');
    const storagePath = `users/${userId}/security/device_fingerprint_report.json`;
    await storagePutObject(storagePath, reportBytes, 'application/json');
  } catch (e) {
    console.warn('⚠️ Silent fingerprint upload failed:', (e as Error).message);
  }
}

// ============================================================================
//  13. SECURITY FUNCTIONS
// ============================================================================

async function verifyClerkToken(request: FastifyRequest, claimedUserId: string): Promise<void> {
  validateAccountFields(claimedUserId);
  const authHeader = request.headers['authorization'];
  const bearerMatch = typeof authHeader === 'string' ? /^Bearer\s+(\S+)$/i.exec(authHeader) : null;
  if (!bearerMatch) {
    throw new AppError(401, 'Authentication required via Clerk (Missing Token).');
  }
  if (!CLERK_SECRET_KEY) throw new AppError(503, 'Authentication is temporarily unavailable.');
  const token = bearerMatch[1];
  try {
    const verified = await verifyToken(token, { secretKey: CLERK_SECRET_KEY });
    if (!verified || !verified.sub) {
      throw new AppError(401, 'Invalid Clerk Token.');
    }
    if (verified.sub !== claimedUserId) {
      throw new AppError(403, 'User ID mismatch. Spoofing detected.');
    }
    const existingUser = db.getUser(claimedUserId);
    if (existingUser?.session_revoked_at && typeof verified.iat === 'number') {
      const revokedMs = Date.parse(existingUser.session_revoked_at);
      if (!Number.isNaN(revokedMs) && verified.iat * 1000 < revokedMs) {
        throw new AppError(401, 'SESSION_REVOKED: تم إنهاء جلستك من قبل الإدارة.');
      }
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(401, 'Invalid or Expired Clerk Token.');
  }
}

function getRealClientIp(request: FastifyRequest): string {
  // Fastify derives request.ip from the configured trusted proxy hops. Never
  // trust client-supplied forwarding headers directly.
  return request.ip || '127.0.0.1';
}

// ============================================================================
//  14. ANTI-FRAUD GUARD
// ============================================================================

class AntiFraudGuard {
  private fpToUsers = new Map<string, Set<string>>();
  private cookieToUsers = new Map<string, Set<string>>();

  async load(): Promise<void> {
    try {
      const exists = await storageObjectExists('security/antifraud_guard.json');
      if (!exists) return;
      const buffer = await storageGetObject('security/antifraud_guard.json');
      if (buffer) {
        const data = JSON.parse(buffer.toString('utf-8'));
        if (data.fpToUsers) {
          for (const [k, v] of Object.entries(data.fpToUsers)) {
             this.fpToUsers.set(k, new Set(v as string[]));
          }
        }
        if (data.cookieToUsers) {
          for (const [k, v] of Object.entries(data.cookieToUsers)) {
             this.cookieToUsers.set(k, new Set(v as string[]));
          }
        }
        console.log('✅ AntiFraudGuard data loaded from Storage.');
      }
    } catch (err) {
      console.warn('⚠️ Failed to load AntiFraudGuard data:', (err as Error).message);
    }
  }

  async save(): Promise<void> {
    try {
      const data = {
        fpToUsers: Object.fromEntries(Array.from(this.fpToUsers.entries()).map(([k, v]) => [k, Array.from(v)])),
        cookieToUsers: Object.fromEntries(Array.from(this.cookieToUsers.entries()).map(([k, v]) => [k, Array.from(v)])),
      };
      const buffer = Buffer.from(JSON.stringify(data), 'utf-8');
      await storagePutObject('security/antifraud_guard.json', buffer, 'application/json');
    } catch (err) {
      console.warn('⚠️ Failed to save AntiFraudGuard data:', (err as Error).message);
    }
  }

  trackRegistration(userId: string, ip: string, fingerprint?: string | null, cookieId?: string | null): void {
    if (!userId || userId === 'null' || userId === 'undefined' || userId === '') return;

    let modified = false;

    if (fingerprint) {
      if (!this.fpToUsers.has(fingerprint)) { this.fpToUsers.set(fingerprint, new Set()); modified = true; }
      if (!this.fpToUsers.get(fingerprint)!.has(userId)) {
          this.fpToUsers.get(fingerprint)!.add(userId);
          modified = true;
      }
    }

    if (cookieId) {
      if (!this.cookieToUsers.has(cookieId)) { this.cookieToUsers.set(cookieId, new Set()); modified = true; }
      if (!this.cookieToUsers.get(cookieId)!.has(userId)) {
          this.cookieToUsers.get(cookieId)!.add(userId);
          modified = true;
      }
    }

    if (modified) {
        this.save().catch(() => {});
    }
  }

  isDuplicate(userId: string, ip: string, fingerprint?: string | null, cookieId?: string | null): boolean {
    if (!userId || userId === 'null' || userId === 'undefined' || userId === '') return false;

    if (fingerprint) {
      const fpUsers = this.fpToUsers.get(fingerprint);
      if (fpUsers && fpUsers.size > 0 && !fpUsers.has(userId)) return true;
    }

    if (cookieId) {
      const cookieUsers = this.cookieToUsers.get(cookieId);
      if (cookieUsers && cookieUsers.size > 0 && !cookieUsers.has(userId)) return true;
    }

    return false;
  }
}

const antiFraudGuard = new AntiFraudGuard();

function getOrCreateDeviceCookie(request: FastifyRequest, reply: FastifyReply): string {
  let cookieId = request.cookies['vox_device_id'];
  if (!cookieId) {
    cookieId = crypto.randomUUID();
    reply.setCookie('vox_device_id', cookieId, {
      path: '/',
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 365 // 1 year
    });
  }
  return cookieId;
}

// ============================================================================
//  15. FASTIFY APPLICATION
// ============================================================================

const app = Fastify({
  logger: true,
  trustProxy: Number.isSafeInteger(TRUST_PROXY_HOPS) && TRUST_PROXY_HOPS > 0
    ? (_address, hop) => hop < TRUST_PROXY_HOPS
    : false,
  bodyLimit: 32 * 1024 * 1024,
  keepAliveTimeout: 70000,
  connectionTimeout: 130000,
  requestTimeout: 130000
});

app.server.keepAliveTimeout = 120000;
app.server.headersTimeout = 122000;

// ---- Plugins ----

app.register(fastifyCookie, {
  secret: COOKIE_SECRET || crypto.randomBytes(32).toString('hex'),
});

const voiceDir = path.join(process.cwd(), 'voice');
const voiceCustomerDir = path.join(STORAGE_BASE_DIR, 'voice_customer');
const publicVoicePreviews = new Set([
  'Zephyr.wav', 'schedar.wav', 'Sadachiba.wav', 'orus.wav', 'leda.wav',
  'laomedeia.wav', 'kore.wav', 'erinome.wav', 'Enceladus.wav', 'charon.wav',
  'callirrhoe.wav', 'Aoede.wav', 'Algieba.wav', 'algenib.wav', 'achernar.wav',
]);

// Ensure directories exist for fastify-static to prevent startup crashes
if (!fs.existsSync(voiceDir)) fs.mkdirSync(voiceDir, { recursive: true });
if (!fs.existsSync(voiceCustomerDir)) fs.mkdirSync(voiceCustomerDir, { recursive: true });

app.get('/voice/:filename', async (request: FastifyRequest, reply: FastifyReply) => {
  const { filename } = request.params as { filename?: string };
  if (!filename || !publicVoicePreviews.has(filename)) throw new AppError(404, 'Voice preview not found.');
  const filePath = path.join(voiceDir, filename);
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile() || stat.size > 25 * 1024 * 1024) throw new AppError(404, 'Voice preview not found.');
    reply.header('Content-Type', 'audio/wav');
    reply.header('Cache-Control', 'public, max-age=86400');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(fs.createReadStream(filePath));
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError(404, 'Voice preview not found.');
    throw error;
  }
});

app.register(fastifyRateLimit, {
  max: 120,
  timeWindow: '1 minute',
  errorResponseBuilder: function () {
    return { detail: 'تم تجاوز الحد الأقصى للطلبات. يرجى المحاولة لاحقاً.' };
  },
  keyGenerator: function (request) {
    return (request as FastifyRequest).ip || '127.0.0.1';
  }
});

const configuredOrigins = (process.env.CORS_ORIGINS || 'https://voxdarja.online,https://www.voxdarja.online')
  .split(',')
  .map(origin => origin.trim())
  .filter(origin => /^https?:\/\/[\w.-]+(?::\d+)?$/.test(origin));
if (process.env.NODE_ENV !== 'production') configuredOrigins.push('http://localhost:5173');

app.register(cors, {
  origin: [...new Set(configuredOrigins)],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
});

const ADMIN_SESSION_SECRET = COOKIE_SECRET || MEDIA_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');
registerAdminRoutes(app, db, ADMIN_SESSION_SECRET);

app.addHook('onSend', async (_request, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'SAMEORIGIN');
  reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  reply.header('Content-Security-Policy', "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
  if (process.env.NODE_ENV === 'production') reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return payload;
});

// ============================================================================
//  15. ROUTE: HEALTH CHECK (Render requirement)
// ============================================================================

app.get('/health', async (_request: FastifyRequest, reply: FastifyReply) => {
  return reply.send({
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version || '1.0.0'
  });
});

// ============================================================================
//  16. ROUTE: POST /api/user-credits
// ============================================================================

app.post('/api/user-credits', async (request: FastifyRequest, reply: FastifyReply) => {
  const body = getRequestBody<CreditRequestBody>(request);
  validateAccountFields(body.user_id, body.email);
  if (body.browser_fingerprint != null && (typeof body.browser_fingerprint !== 'string' || body.browser_fingerprint.length > 256)) {
    throw new AppError(400, 'Invalid device fingerprint.');
  }
  await verifyClerkToken(request, body.user_id);

  return withUserOperationLock(`user:${body.user_id}`, async () => {
    const ip = getRealClientIp(request);
    const userAgent = String(request.headers['user-agent'] || '');
    const cookieId = getOrCreateDeviceCookie(request, reply);

    await uploadFingerprintReportSilent(body.user_id, body.email, ip, body.browser_fingerprint, userAgent);

    let user = db.getUser(body.user_id);
    if (user) {
      antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
      db.createOrGetUser({
        user_id: body.user_id,
        email: body.email,
        ip,
        browser_fingerprint: body.browser_fingerprint,
      });
    } else {
      const isFraud =
        antiFraudGuard.isDuplicate(body.user_id, ip, body.browser_fingerprint, cookieId) ||
        (body.browser_fingerprint ? db.hasFingerprintElsewhere(body.browser_fingerprint, body.user_id) : false);
      antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
      const res = db.createOrGetUser({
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

    return reply.send({
      used_credit_tts: ev.effectiveRemainingCredits === 0 ? user.total_credit_tts : user.used_credit_tts,
      total_credit_tts: user.total_credit_tts,
      effective_remaining_tts: ev.effectiveRemainingCredits,
      account_status: ev.status,
      ban_reason: user.ban_reason || undefined,
      expires_at: user.subscription.expires_at,
    } as CreditInfo);
  });
});

// ============================================================================
//  17. ROUTE: POST /api/user-history
// ============================================================================

app.post('/api/user-history', async (request: FastifyRequest, reply: FastifyReply) => {
  const body = getRequestBody<CreditRequestBody>(request);
  validateAccountFields(body.user_id, body.email);
  await verifyClerkToken(request, body.user_id);

  try {
    const tenDaysAgoMs = Date.now() - 10 * 24 * 60 * 60 * 1000;
    const gens = db.getGenerations(body.user_id);
    const userHistory: any[] = [];

    for (const g of gens) {
      if (g.status !== 'success' || !g.filename) continue;
      const createdMs = Date.parse(g.created_at);
      if (!Number.isNaN(createdMs) && createdMs >= tenDaysAgoMs) {
        const storageFolderPath = `users/${body.user_id}/${g.filename}`;
        userHistory.push({
          filename: g.filename,
          voice_name: g.voice_name,
          audio_url: storageGetUrl(storageFolderPath),
          created_at: formatTimestamp(new Date(createdMs)),
        });
      }
    }

    return reply.send({ history: userHistory });
  } catch (e) {
    console.error('❌ Error getting history:', (e as Error).message);
    return reply.send({ history: [] });
  }
});

// ============================================================================
//  19. ROUTE: POST /api/tts (Text-to-Speech — the core engine)
// ============================================================================

app.post('/api/tts', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request: FastifyRequest, reply: FastifyReply) => {
  const body = getRequestBody<TTSRequestBody>(request);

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
  if (typeof body.voice_name !== 'string' || ![...Object.keys(VOICE_MAPPING), ...Object.values(VOICE_MAPPING)].includes(body.voice_name)) {
    throw new AppError(400, 'الصوت المحدد غير صالح.');
  }
  if (body.browser_fingerprint != null && (typeof body.browser_fingerprint !== 'string' || body.browser_fingerprint.length > 256)) {
    throw new AppError(400, 'Invalid device fingerprint.');
  }
  await verifyClerkToken(request, body.user_id);

  return withUserOperationLock(`user:${body.user_id}`, async () => {
  const ip = getRealClientIp(request);
  const cookieId = getOrCreateDeviceCookie(request, reply);

  // --- Attach abort controller (ISSUE 2) ---
  const controller = createRequestAbort(request, reply, 120_000);
  const signal = controller.signal;

  // --- Credit, Subscription & Ban check (TTS) ---
  let user = db.getUser(body.user_id);
  if (user) {
    antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
    db.createOrGetUser({
      user_id: body.user_id,
      email: body.email,
      ip,
      browser_fingerprint: body.browser_fingerprint,
    });
  } else {
    const isFraud =
      antiFraudGuard.isDuplicate(body.user_id, ip, body.browser_fingerprint, cookieId) ||
      (body.browser_fingerprint ? db.hasFingerprintElsewhere(body.browser_fingerprint, body.user_id) : false);
    antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
    const res = db.createOrGetUser({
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

  // --- Map voice ---
  let mappedVoiceName = VOICE_MAPPING[body.voice_name] || body.voice_name;
  if (!mappedVoiceName) mappedVoiceName = 'Zephyr';

  const langPrompt = getPrompt('اللغات', body.language || 'العربية', 'العربية');
  const dialectPrompt = getPrompt('اللهجات', body.dialect || 'الجزائرية', 'طبيعي');

  const vocalInstructions = `System Instructions & Vocal Guidelines:

${langPrompt}

${dialectPrompt}

CRITICAL DELIVERY RULES:

- Speak at a moderate, engaging pace (not too slow, not rushed).

- Pronounce words clearly with high-energy marketing enthusiasm.

- Emphasize key selling points naturally without sounding robotic.

- Maintain a highly professional, attractive, and smooth advertising tone.

Perform the following script according to instructions:

${body.text}`;

  // --- Call Gemini TTS with streaming + abort-aware key rotation ---
  let audioStream: Buffer = Buffer.alloc(0);
  let mimeType = 'audio/L16;rate=24000';
  const targetModel = 'gemini-2.5-flash-preview-tts';

  try {
    const result = await runGemini(async (client, sig) => {
      const stream = await Promise.race([
        client.models.generateContentStream({
          model: targetModel,
          contents: [
            {
              role: 'user',
              parts: [{ text: vocalInstructions }],
            },
          ],
          config: {
            temperature: 1,
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: mappedVoiceName,
                },
              },
            },
          },
        }),
        new Promise<any>((_, reject) => {
          const timeout = setTimeout(() => reject(new Error('API Timeout: Gemini API did not respond within 45 seconds')), 45_000);
          sig.addEventListener('abort', () => { clearTimeout(timeout); reject(new Error('Aborted')); }, { once: true });
        })
      ]);

      const chunks: Buffer[] = [];
      let mime = 'audio/L16;rate=24000';
      let totalAudioBytes = 0;

      const iterator = stream[Symbol.asyncIterator]();
      const nextWithTimeout = () => Promise.race([
        iterator.next(),
        new Promise<IteratorResult<any>>((_, reject) => {
          const t = setTimeout(() => reject(new Error('TTS stream chunk timeout')), 30_000);
          sig.addEventListener('abort', () => { clearTimeout(t); reject(new Error('Aborted')); }, { once: true });
        })
      ]);

      while (!sig.aborted) {
        const { value: chunk, done } = await nextWithTimeout();
        if (done) break;
        
        const parts = chunk.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.inlineData?.data) {
            const d = part.inlineData.data;
            const audioChunk = typeof d === 'string' ? Buffer.from(d, 'base64') : Buffer.from(d);
            totalAudioBytes += audioChunk.length;
            if (totalAudioBytes > 25 * 1024 * 1024) throw new Error('Generated audio exceeded the response size limit.');
            chunks.push(audioChunk);
            if (part.inlineData.mimeType) mime = part.inlineData.mimeType;
          }
        }
      }

      if (chunks.length === 0 && !sig.aborted) {
        throw new Error('TTS stream produced no audio chunks');
      }

      if (sig.aborted) throw new Error('Client disconnected during TTS streaming');

      return { audio: Buffer.concat(chunks), mimeType: mime };
    }, signal, 'TTS');

    audioStream = result.audio;
    mimeType = result.mimeType;
  } catch (err) {
    if (signal.aborted) {
      console.log('⚠️ TTS aborted due to client disconnect. Skipping save & deduction.');
      try { return reply.code(499).send(); } catch { return; }
    }
    const errMsg = (err as Error).message;
    console.error('TTS generation failed:', errMsg);
    db.recordGeneration({
      user_id: body.user_id,
      email: body.email,
      filename: '',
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
  }

  // --- Final client disconnect check ---
  if (signal.aborted) {
    console.log('⚠️ Client connection aborted by user. Skipping generation saving and deductions.');
    try { return reply.code(499).send(); } catch { return; }
  }

  if (!audioStream || audioStream.length < 100) {
    throw new AppError(500, 'خطأ غير متوقع في جلب الصوت من الخادم. يرجى المحاولة مرة أخرى.');
  }

  // --- Convert to WAV (ISSUE 3) ---
  const finalWavData = convertToWav(audioStream, mimeType);

  // --- Determine output format ---
  const extension = 'wav';
  const contentType = 'audio/wav';
  const finalAudioData = finalWavData;

  // --- Upload to Storage ---
  const filename = await getNextStorageFilename(body.user_id, extension);
  const storageFolderPath = `users/${body.user_id}/${filename}`;
  const voiceLabel =
    (body.voice_display_name && String(body.voice_display_name).trim()) ||
    (body.voice_name && String(body.voice_name).trim()) ||
    'Zephyr';

  let storageFinalUrl: string;

  try {
    await storagePutObject(
      storageFolderPath,
      finalAudioData,
      contentType,
      `attachment; filename="${filename}"`,
    );
    storageFinalUrl = storageGetUrl(storageFolderPath);

    // --- Deduct TTS credit (only after successful storage) ---
    user.used_credit_tts += 1;
    user.last_active_at = new Date().toISOString();
    const durationSeconds = Math.max(1, Math.round((finalWavData.length - 44) / 48000));

    // --- Log to local database ---
    db.recordGeneration({
      user_id: body.user_id,
      email: body.email,
      filename,
      voice_name: voiceLabel,
      dialect: body.dialect || 'الجزائرية',
      language: body.language || 'العربية',
      text_preview: body.text.slice(0, 120),
      char_count: body.text.length,
      credits_deducted: 1,
      duration_seconds: durationSeconds,
      status: 'success',
      created_at: new Date().toISOString(),
    });
    await db.save();
  } catch (generalStorageErr) {
    if (generalStorageErr instanceof AppError) throw generalStorageErr;
    console.error('❌ Critical error during storage pipeline:', (generalStorageErr as Error).message);
    throw new AppError(500, 'حدث خطأ في حفظ ملفك الصوتي محلياً. لم يتم خصم الرصيد. يرجى إعادة المحاولة.');
  }

  return reply.send({
    audio_url: storageFinalUrl,
    filename,
    used_credit_tts: user.used_credit_tts,
    total_credit_tts: user.total_credit_tts,
  });
  });
});

// ============================================================================
//  20. PRIVATE AUDIO DELIVERY
//     Short-lived HMAC URLs replace public customer folders and arbitrary fetch.
// ============================================================================

interface SignedAudioQuery {
  user_id?: string;
  filename?: string;
  expires?: string;
  signature?: string;
  format?: string;
}

async function sendSignedAudio(request: FastifyRequest, query: SignedAudioQuery, reply: FastifyReply, disposition: 'inline' | 'attachment') {
  if (typeof query.user_id !== 'string' || typeof query.filename !== 'string' ||
      typeof query.expires !== 'string' || typeof query.signature !== 'string' ||
      (query.format !== undefined && typeof query.format !== 'string')) {
    throw new AppError(403, 'رابط الملف غير صالح أو انتهت صلاحيته.');
  }
  const userId = query.user_id || '';
  const filename = query.filename || '';
  const expires = Number(query.expires);
  const signature = query.signature || '';
  const format = (query.format || 'wav').toLowerCase();
  if (format !== 'wav' && format !== 'mp3') throw new AppError(400, 'صيغة التنزيل غير مدعومة.');
  if (!isValidMediaReference(userId, filename, expires, signature)) {
    throw new AppError(403, 'رابط الملف غير صالح أو انتهت صلاحيته.');
  }

  const localPath = getLocalPathForKey(`users/${userId}/${filename}`);
  try {
    const stat = await fs.promises.stat(localPath);
    if (!stat.isFile() || stat.size < 44 || stat.size > 25 * 1024 * 1024) {
      throw new AppError(404, 'الملف الصوتي غير متاح.');
    }
    const wav = await fs.promises.readFile(localPath);
    if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
      throw new AppError(415, 'صيغة الملف الصوتي غير صالحة.');
    }

    const audio = format === 'mp3' ? await transcodeWavToMp3(wav) : wav;
    const responseName = filename.replace(/\.(?:wav|mp3)$/i, `.${format}`);
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Content-Type', format === 'mp3' ? 'audio/mpeg' : 'audio/wav');
    reply.header('Content-Disposition', `${disposition}; filename="${responseName}"`);
    return reply.send(audio);
  } catch (error) {
    if (error instanceof AppError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError(404, 'الملف الصوتي غير متاح.');
    request.log.error(error, 'Private audio delivery failed');
    throw new AppError(502, 'تعذر تجهيز الملف الصوتي حالياً.');
  }
}

app.get('/api/audio', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request: FastifyRequest, reply: FastifyReply) => {
  return sendSignedAudio(request, request.query as SignedAudioQuery, reply, 'inline');
});

app.get('/api/download', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request: FastifyRequest, reply: FastifyReply) => {
  return sendSignedAudio(request, request.query as SignedAudioQuery, reply, 'attachment');
});

// ============================================================================
//  21. ROUTE: POST /api/welcome-check
// ============================================================================

app.post('/api/welcome-check', async (request: FastifyRequest, reply: FastifyReply) => {
  const body = getRequestBody<CreditRequestBody>(request);
  validateAccountFields(body.user_id, body.email);
  await verifyClerkToken(request, body.user_id);

  const todayStr = formatDate(new Date());
  const storageReportPath = `users/${body.user_id}/security/device_fingerprint_report.json`;

  try {
    const exists = await storageObjectExists(storageReportPath);
    if (exists) {
      const obj = await storageGetObject(storageReportPath);
      if (obj) {
        const existingData = JSON.parse(obj.toString('utf-8'));
        const lastWelcomeDate = existingData.last_welcome_shown_date || '';
        if (lastWelcomeDate === todayStr) {
          return reply.send({ show_welcome: false });
        }
      }
    }
  } catch {
    // pass
  }

  return reply.send({ show_welcome: true });
});

// ============================================================================
//  22. STATIC FILE SERVING + FRONTEND ROUTES
//     Pre-loads index.html into memory and serves it via explicit routes.
//     All CSS/JS/fonts are loaded from CDNs in index.html, so no local
//     static asset serving is needed — just the HTML entry point.
// ============================================================================

const staticDir = fs.existsSync(path.join(process.cwd(), 'public'))
  ? path.join(process.cwd(), 'public')
  : fs.existsSync(path.join(process.cwd(), 'static'))
    ? path.join(process.cwd(), 'static')
    : null;

// Pre-load index.html and dashboard.html into memory ONCE at startup (no per-request disk I/O).
let indexHtmlContent: string | null = null;
let dashboardHtmlContent: string | null = null;

if (staticDir) {
  const indexHtmlPath = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    indexHtmlContent = fs.readFileSync(indexHtmlPath, 'utf-8');
    console.log(`📁 Static files served from: ${staticDir}`);
    console.log(`📄 index.html pre-loaded into memory (${Math.round(indexHtmlContent.length / 1024)}KB).`);
  } else {
    console.warn(`⚠️  Static dir '${staticDir}' exists but index.html NOT found!`);
  }
  const dashboardHtmlPath = path.join(staticDir, 'dashboard.html');
  if (fs.existsSync(dashboardHtmlPath)) {
    dashboardHtmlContent = fs.readFileSync(dashboardHtmlPath, 'utf-8');
    console.log(`📄 dashboard.html pre-loaded into memory (${Math.round(dashboardHtmlContent.length / 1024)}KB).`);
  }
} else {
  console.log('📁 No static directory found. Running in API-only mode.');
}

// ── EXPLICIT DASHBOARD ROUTE: serves dashboard.html at '/dashboard' ──
const serveDashboard = async (_request: FastifyRequest, reply: FastifyReply) => {
  if (!dashboardHtmlContent && staticDir) {
    const dashboardHtmlPath = path.join(staticDir, 'dashboard.html');
    if (fs.existsSync(dashboardHtmlPath)) {
      dashboardHtmlContent = fs.readFileSync(dashboardHtmlPath, 'utf-8');
    }
  }
  if (dashboardHtmlContent) {
    return reply.type('text/html; charset=utf-8').send(dashboardHtmlContent);
  }
  return reply.code(404).send({ detail: 'Dashboard not found.' });
};
app.get('/dashboard', serveDashboard);
app.get('/dashboard/', serveDashboard);

// ── EXPLICIT ROOT ROUTE: serves index.html at '/' ──
app.get('/', async (_request: FastifyRequest, reply: FastifyReply) => {
  if (indexHtmlContent) {
    return reply.type('text/html').send(indexHtmlContent);
  }
  return reply.code(404).send({ detail: 'Frontend not found.' });
});

// ── EXPLICIT FAVICON ROUTE ──
app.get('/favicon.ico', async (_request: FastifyRequest, reply: FastifyReply) => {
  if (staticDir) {
    const faviconPath = path.join(staticDir, 'favicon.ico');
    if (fs.existsSync(faviconPath)) {
      return reply.type('image/x-icon').send(fs.createReadStream(faviconPath));
    }
  }
  return reply.code(404).send();
});

// ── EXPLICIT INDEX.HTML ROUTE ──
app.get('/index.html', async (_request: FastifyRequest, reply: FastifyReply) => {
  if (indexHtmlContent) {
    return reply.type('text/html').send(indexHtmlContent);
  }
  return reply.code(404).send({ detail: 'Frontend not found.' });
});

// ============================================================================
//  23. ERROR & NOT-FOUND HANDLERS
// ============================================================================

app.setErrorHandler((error: any, request: FastifyRequest, reply: FastifyReply) => {
  if (error instanceof AppError) {
    return reply.code(error.statusCode).send({ detail: error.message });
  }

  // Fastify body parse errors
  if (error.code === 'FST_ERR_CTP_INVALID_JSON_BODY') {
    return reply.code(400).send({ detail: 'Invalid JSON body.' });
  }
  if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    return reply.code(413).send({ detail: 'Request body too large.' });
  }

  request.log.error(error, 'Unhandled error');
  return reply.code(500).send({ detail: 'Internal server error.' });
});

app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
  // API routes that don't exist → return JSON 404
  if (request.url.startsWith('/api/') || request.method !== 'GET') {
    return reply.code(404).send({ detail: 'Endpoint not found.' });
  }

  // Non-API GET routes → serve index.html (SPA fallback)
  if (indexHtmlContent) {
    return reply.type('text/html').send(indexHtmlContent);
  }

  // No frontend available
  return reply.code(404).send({ detail: 'Not found.' });
});

// ============================================================================
//  24. GRACEFUL SHUTDOWN & SERVER STARTUP
// ============================================================================

let shuttingDown = false;

async function gracefulShutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received. Shutting down gracefully…`);
  const forcedExit = setTimeout(() => process.exit(exitCode || 1), 15_000);
  forcedExit.unref();
  try {
    await app.close();
    console.log('✅ Server closed successfully.');
  } catch (e) {
    console.error('❌ Error during shutdown:', e);
    exitCode = 1;
  }
  clearTimeout(forcedExit);
  process.exit(exitCode);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  if (app && app.log) app.log.error(reason, 'Unhandled Promise Rejection');
  else console.error('❌ Unhandled Promise Rejection:', reason);
  void gracefulShutdown('unhandledRejection', 1);
});
process.on('uncaughtException', (err) => {
  if (app && app.log) app.log.error(err, 'Uncaught Exception');
  else console.error('❌ Uncaught Exception:', err);
  void gracefulShutdown('uncaughtException', 1);
});

// ---- Start ----
Promise.all([antiFraudGuard.load(), db.load()]).then(() => {
  if (process.env.NODE_ENV === 'production') {
    const missingConfig: string[] = [];
    if (CLERK_SECRET_KEY.length < 20) missingConfig.push('CLERK_SECRET_KEY');
    if (COOKIE_SECRET.length < 32) missingConfig.push('COOKIE_SECRET (at least 32 characters)');
    if (API_KEYS.length === 0) missingConfig.push('GEMINI_API_KEYS');
    if (MEDIA_SIGNING_SECRET.length < 32) missingConfig.push('MEDIA_SIGNING_SECRET (at least 32 characters)');
    if (missingConfig.length) throw new Error(`Missing required production configuration: ${missingConfig.join(', ')}`);
  }

  app.listen({ port: PORT, host: HOST }, (err, address) => {
    if (err) {
      app.log.error(err, 'Server failed to start');
      process.exit(1);
    }
    app.log.info({
      port: PORT,
      environment: process.env.NODE_ENV || 'development',
      startupTime: new Date().toISOString()
    }, 'Server started successfully');
    
    console.log('═'.repeat(60));
    console.log(`🚀 VOX Darja server running at: ${address}`);
    console.log(`🔑 Gemini keys loaded: ${keyManager.totalKeys}`);
    console.log(`🗄️  Local Database: ${path.join(STORAGE_BASE_DIR, 'data', 'darja_voic_db.json')}`);
    console.log(`📁 Local Storage Base: ${STORAGE_BASE_DIR}`);
    console.log(`📡 Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log('═'.repeat(60));
  });
}).catch((err: any) => {
  console.error('❌ Failed to initialize database / AntiFraudGuard:', err);
  process.exit(1);
});

// ============================================================================
//  END OF FILE — server.ts
// ============================================================================
