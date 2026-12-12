#!/usr/bin/env node
"use strict";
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// ============================================================================
//  1. IMPORTS
// ============================================================================
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config(); // Loads from .env by default
const fastify_1 = __importDefault(require("fastify"));
const cors_1 = __importDefault(require("@fastify/cors"));
const multipart_1 = __importDefault(require("@fastify/multipart"));
const genai_1 = require("@google/genai");
const googleapis_1 = require("googleapis");
googleapis_1.google.options({
    timeout: 10000
});
// --- Set global timeout for Google APIs ---
googleapis_1.google.options({
    timeout: 15000,
});
const static_1 = __importDefault(require("@fastify/static"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const cookie_1 = __importDefault(require("@fastify/cookie"));
const rate_limit_1 = __importDefault(require("@fastify/rate-limit"));
const crypto_1 = __importDefault(require("crypto"));
const backend_1 = require("@clerk/backend");
/** Custom HTTP error that maps 1:1 to FastAPI's HTTPException. */
class AppError extends Error {
    statusCode;
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
        this.name = 'AppError';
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
// --- Google Sheets ---
const GOOGLE_SHEET_URL = process.env.GOOGLE_SHEET_URL ||
    'https://docs.google.com/spreadsheets/d/1SWJu-tXK3O7l9yNfN0UmsxPEoxb5fbmzghl7Ucr66wI/edit';
const SPREADSHEET_ID = GOOGLE_SHEET_URL.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/)?.[1] || '';
const CREDENTIALS_FILE = process.env.GOOGLE_CREDENTIALS_PATH || 'credentials.json';
// --- Local Storage Configuration ---
const STORAGE_BASE_DIR = process.env.STORAGE_BASE_DIR || '/var/www/my-project';
const CLERK_SECRET_KEY = process.env.CLERK_SECRET_KEY || '';
// --- Server ---
const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = '0.0.0.0';
// ============================================================================
//  4. VOICE MAPPING
// ============================================================================
const VOICE_MAPPING = {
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
const CORE_PROMPTS = {
    'اللغات': {
        'العربية': 'Generate the entire script and output natively in Arabic matching the selected local dialect style perfectly. Ensure the text is comprehensive, rich, and utilizes the full requested length.',
        'الفرنسية': 'Completely translate, adapt, and generate the marketing scripts in fluent, highly powerful, and persuasive French (Français). The tone must be intensely commercial, heavy, dynamic, and optimized for high-converting digital ads at a controlled, clear, and impactful pace. Avoid short or summarized answers; deliver a complete, highly detailed script.',
        'الانجليزية': 'Completely translate, adapt, and generate the marketing scripts in premium, conversion-focused English. Use high-impact viral hook structures, powerful advertising energy, and authoritative clear delivery without rushing. Ensure a full-length, highly engaging commercial text.',
        'الايطالية': 'Completely translate, adapt, and generate the marketing scripts in fluid, highly emotional, bold, and persuasive Italian (Italiano). Optimize for strong local buyer motivation with weight and power, providing detailed descriptions.',
        'الاسبانية': 'Completely translate, adapt, and generate the marketing scripts in direct-response, high-energy, and aggressive Spanish (Español). The style must feel modern, commercial, maintaining an exhaustive copy layout.',
        'الالمانية': 'Completely translate, adapt, and generate the marketing scripts in highly professional, structured, yet intensely convincing and heavy German (Deutsch) designed to trigger immediate action with high-converting details.',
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
// ============================================================================
//  6. GEMINI KEY MANAGER (ISSUE 1: API Key Exhaustion)
//    Round-robin rotation + per-key cooldown + transient-error detection.
// ============================================================================
class GeminiKeyManager {
    entries;
    currentIndex = 0;
    clientCache = new Map();
    constructor(keys) {
        this.entries = keys.map(k => ({ key: k, cooldownUntil: 0 }));
        console.log(`🔑 [GeminiKeyManager] Initialized with ${keys.length} API key(s).`);
    }
    /** Returns (or lazily creates) the GoogleGenAI client for the current key. */
    getClient() {
        const keyEntry = this.entries[this.currentIndex];
        let client = this.clientCache.get(keyEntry.key);
        if (!client) {
            client = new genai_1.GoogleGenAI({ apiKey: keyEntry.key });
            this.clientCache.set(keyEntry.key, client);
        }
        return client;
    }
    /** Advance to the next key that is not in cooldown.  Returns false if all are cooling. */
    rotateToNextAvailable() {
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
    cooldownCurrent(ms = 60_000) {
        this.entries[this.currentIndex].cooldownUntil = Date.now() + ms;
        console.warn(`⏳ [Gemini Cooldown] Key #${this.currentIndex} paused for ${(ms / 1000).toFixed(0)}s`);
    }
    /** Detect quota / rate-limit / overload / transient server errors. */
    isTransientError(err) {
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
    get totalKeys() {
        return this.entries.length;
    }
}
const keyManager = new GeminiKeyManager(API_KEYS);
// ============================================================================
//  7. GEMINI RETRY WRAPPER
//    Encapsulates: rotation on transient errors, abort-aware sleeps,
//    and immediate propagation of non-transient errors.
// ============================================================================
function sleep(ms, signal) {
    return new Promise(resolve => {
        if (signal?.aborted)
            return resolve();
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
}
/**
 * Execute a Gemini operation with automatic key rotation.
 * On transient (quota/429/503) errors the current key is cooled down and
 * the next available key is tried.  Non-transient errors propagate immediately.
 */
async function runGemini(fn, signal, label = 'Gemini') {
    const maxAttempts = keyManager.totalKeys * 2;
    let lastErr;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (signal.aborted)
            throw new Error(`${label}: request aborted`);
        try {
            return await fn(keyManager.getClient(), signal);
        }
        catch (err) {
            if (signal.aborted)
                throw new Error(`${label}: request aborted`);
            lastErr = err;
            if (keyManager.isTransientError(err)) {
                keyManager.cooldownCurrent();
                const foundAvailable = keyManager.rotateToNextAvailable();
                // If no key is immediately available, wait a bit longer.
                await sleep(foundAvailable ? 1_200 : 5_000, signal);
                if (signal.aborted)
                    throw new Error(`${label}: request aborted during retry backoff`);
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
function safeInt(val, defaultValue = 0) {
    if (val === null || val === undefined)
        return defaultValue;
    const s = String(val).trim();
    if (!s)
        return defaultValue;
    const parsed = parseInt(s, 10);
    if (!Number.isNaN(parsed))
        return parsed;
    const f = parseFloat(s);
    if (!Number.isNaN(f))
        return Math.floor(f);
    return defaultValue;
}
function formatTimestamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
function formatDate(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function columnToLetter(col) {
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
function parseAudioMimeType(mimeType) {
    let bitsPerSample = 16;
    let rate = 24000;
    const parts = mimeType.split(';');
    for (const raw of parts) {
        const param = raw.trim();
        if (param.toLowerCase().startsWith('rate=')) {
            const v = parseInt(param.split('=')[1], 10);
            if (!Number.isNaN(v))
                rate = v;
        }
        else if (param.startsWith('audio/L')) {
            const v = parseInt(param.split('L')[1], 10);
            if (!Number.isNaN(v))
                bitsPerSample = v;
        }
    }
    return { bitsPerSample, rate };
}
/**
 * Constructs a mathematically correct 44-byte WAV (RIFF) header and
 * prepends it to the raw PCM audio data.  This is the Node.js Buffer
 * equivalent of Python's struct.pack("<4sI4s4sIHHIIHH4sI", ...).
 */
function convertToWav(audioData, mimeType) {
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
// NOTE: Real WAV->MP3 transcoding via ffmpeg (previously done here through
// an encodeToMp3() helper) was removed — it was unreliable in this hosting
// environment (hangs / broken binary) and kept corrupting downloads.
// MP3 "format" is now just a relabel of the WAV bytes; see /api/tts and
// /api/download below.
// ============================================================================
//  10. ABORT CONTROLLER UTILITY (ISSUE 2: Client Disconnect Handling)
//     Wires the raw HTTP request 'close' event to an AbortController so
//     every downstream Gemini call is cancelled the instant the client leaves.
// ============================================================================
function createRequestAbort(request, reply, timeoutMs = 120_000) {
    const controller = new AbortController();
    let settled = false;
    const abortNow = (reason) => {
        if (settled)
            return;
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
//  11. GOOGLE SHEETS MANAGER
// ============================================================================
let _sheetsClient = null;
let _creditsSheetTitle = null;
let _historySheetReady = false;
async function getSheetsClient() {
    if (_sheetsClient)
        return _sheetsClient;
    try {
        let credentialsJson = process.env.GOOGLE_CREDENTIALS_JSON;
        let auth;
        if (credentialsJson) {
            // Sanitize: trim whitespace and remove wrapping quotes from Render dashboard
            credentialsJson = credentialsJson.trim();
            if ((credentialsJson.startsWith("'") && credentialsJson.endsWith("'")) ||
                (credentialsJson.startsWith('"') && credentialsJson.endsWith('"'))) {
                credentialsJson = credentialsJson.slice(1, -1);
            }
            let parsed;
            try {
                parsed = JSON.parse(credentialsJson);
            }
            catch (parseErr) {
                console.error('❌ GOOGLE_CREDENTIALS_JSON is not valid JSON.', `Parse error: ${parseErr.message}`, `First 100 chars: "${credentialsJson.substring(0, 100)}..."`);
                return null;
            }
            // Validate required fields
            const requiredFields = ['client_email', 'private_key'];
            for (const field of requiredFields) {
                if (!parsed[field]) {
                    console.error(`❌ GOOGLE_CREDENTIALS_JSON is missing required field: "${field}"`);
                    return null;
                }
            }
            // Robust private_key newline fix
            if (parsed.private_key) {
                parsed.private_key = parsed.private_key.replace(/\\n/g, '\n');
                if (!parsed.private_key.includes('\n')) {
                    parsed.private_key = parsed.private_key
                        .replace(/-----BEGIN [A-Z ]+-----\s*/, (m) => m.trim() + '\n')
                        .replace(/\s*-----END [A-Z ]+-----/, (m) => '\n' + m.trim() + '\n');
                }
            }
            auth = new googleapis_1.google.auth.GoogleAuth({
                credentials: parsed,
                scopes: [
                    'https://www.googleapis.com/auth/spreadsheets',
                    'https://www.googleapis.com/auth/drive',
                ],
            });
            console.log(`✅ Google credentials parsed for: ${parsed.client_email}`);
        }
        else if (fs_1.default.existsSync(CREDENTIALS_FILE)) {
            auth = new googleapis_1.google.auth.GoogleAuth({
                keyFile: CREDENTIALS_FILE,
                scopes: [
                    'https://www.googleapis.com/auth/spreadsheets',
                    'https://www.googleapis.com/auth/drive',
                ],
            });
        }
        else {
            console.warn(`⚠️  Warning: '${CREDENTIALS_FILE}' not found and GOOGLE_CREDENTIALS_JSON not set.`);
            return null;
        }
        _sheetsClient = googleapis_1.google.sheets({ version: 'v4', auth });
        console.log('✅ Google Sheets client initialized.');
        return _sheetsClient;
    }
    catch (e) {
        console.error('❌ Error connecting to Google Sheets:', e.message);
        return null;
    }
}
async function getCreditsSheetTitle() {
    if (_creditsSheetTitle)
        return _creditsSheetTitle;
    const client = await getSheetsClient();
    if (!client)
        return null;
    try {
        const meta = await client.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
        const firstSheet = meta.data.sheets?.[0];
        if (firstSheet?.properties?.title) {
            _creditsSheetTitle = firstSheet.properties.title;
            return _creditsSheetTitle;
        }
    }
    catch (e) {
        console.error('❌ Error fetching credits sheet title:', e.message);
    }
    return null;
}
async function ensureHistorySheet() {
    if (_historySheetReady)
        return true;
    const client = await getSheetsClient();
    if (!client)
        return false;
    try {
        const meta = await client.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
        const exists = meta.data.sheets?.some((s) => s.properties?.title === 'History');
        if (!exists) {
            await client.spreadsheets.batchUpdate({
                spreadsheetId: SPREADSHEET_ID,
                requestBody: {
                    requests: [
                        {
                            addSheet: {
                                properties: {
                                    title: 'History',
                                    gridProperties: { rowCount: 100, columnCount: 5 },
                                },
                            },
                        },
                    ],
                },
            });
            await client.spreadsheets.values.append({
                spreadsheetId: SPREADSHEET_ID,
                range: 'History!A1:E1',
                valueInputOption: 'RAW',
                requestBody: {
                    values: [['user_id', 'filename', 'voice_name', 'audio_url', 'created_at']],
                },
            });
            console.log('✅ History sheet created.');
        }
        _historySheetReady = true;
        return true;
    }
    catch (e) {
        console.error('❌ Error ensuring History sheet:', e.message);
        return false;
    }
}
async function sheetsGetAllValues(sheetName, signal) {
    const client = await getSheetsClient();
    if (!client)
        return [];
    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 10000);
    try {
        const res = await client.spreadsheets.values.get({
            spreadsheetId: SPREADSHEET_ID,
            range: sheetName,
        }, { signal: signal || ctrl.signal });
        return res.data.values || [];
    }
    finally {
        clearTimeout(timeoutId);
    }
}
async function sheetsGetAllRecords(sheetName, signal) {
    const values = await sheetsGetAllValues(sheetName, signal);
    if (values.length < 2)
        return [];
    const headers = values[0];
    return values.slice(1).map(row => {
        const record = {};
        headers.forEach((header, i) => {
            record[header] = String(row[i] ?? '');
        });
        return record;
    });
}
async function sheetsFindRow(sheetName, value, columnIndex, signal) {
    // columnIndex is 1-based (1 = column A)
    const allValues = await sheetsGetAllValues(sheetName, signal);
    for (let i = 0; i < allValues.length; i++) {
        if (allValues[i] && allValues[i][columnIndex - 1] === value) {
            return i + 1; // 1-based row number
        }
    }
    return null;
}
async function sheetsGetRow(sheetName, rowNumber, signal) {
    const client = await getSheetsClient();
    if (!client)
        return [];
    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 10000);
    try {
        const res = await client.spreadsheets.values.get({
            spreadsheetId: SPREADSHEET_ID,
            range: `${sheetName}!${rowNumber}:${rowNumber}`,
        }, { signal: signal || ctrl.signal });
        let row = (res.data.values && res.data.values[0]) || [];
        while (row.length < 10)
            row.push('');
        return row;
    }
    finally {
        clearTimeout(timeoutId);
    }
}
async function sheetsUpdateCell(sheetName, rowNumber, colNumber, value) {
    const client = await getSheetsClient();
    if (!client)
        return;
    const colLetter = columnToLetter(colNumber);
    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 10000);
    try {
        await client.spreadsheets.values.update({
            spreadsheetId: SPREADSHEET_ID,
            range: `${sheetName}!${colLetter}${rowNumber}`,
            valueInputOption: 'RAW',
            requestBody: { values: [[value]] },
        }, { signal: ctrl.signal });
    }
    finally {
        clearTimeout(timeoutId);
    }
}
async function sheetsAppendRow(sheetName, values) {
    const client = await getSheetsClient();
    if (!client)
        return;
    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 10000);
    try {
        await client.spreadsheets.values.append({
            spreadsheetId: SPREADSHEET_ID,
            range: `${sheetName}!A:A`,
            valueInputOption: 'RAW',
            insertDataOption: 'INSERT_ROWS',
            requestBody: { values: [values] },
        }, { signal: ctrl.signal });
    }
    finally {
        clearTimeout(timeoutId);
    }
}
// ============================================================================
//  12. LOCAL STORAGE MANAGER
// ============================================================================
const STORAGE_BASE_DIR_RESOLVED = STORAGE_BASE_DIR;
function getLocalPathForKey(key) {
    if (key.startsWith('users/')) {
        const parts = key.split('/');
        // parts[0] is 'users', parts[1] is userId, rest is filename/path
        return path_1.default.join(STORAGE_BASE_DIR_RESOLVED, 'voice_customer', ...parts.slice(1));
    }
    return path_1.default.join(STORAGE_BASE_DIR_RESOLVED, key);
}
async function storagePutObject(key, data, contentType, contentDisposition) {
    const localPath = getLocalPathForKey(key);
    await fs_1.default.promises.mkdir(path_1.default.dirname(localPath), { recursive: true });
    await fs_1.default.promises.writeFile(localPath, data);
}
function storageGetUrl(key) {
    if (key.startsWith('users/')) {
        const parts = key.split('/');
        return `/voice_customer/${parts.slice(1).join('/')}`;
    }
    return `/${key}`;
}
async function storageObjectExists(key) {
    try {
        const localPath = getLocalPathForKey(key);
        await fs_1.default.promises.access(localPath, fs_1.default.constants.F_OK);
        return true;
    }
    catch {
        return false;
    }
}
async function storageGetObject(key) {
    try {
        const localPath = getLocalPathForKey(key);
        return await fs_1.default.promises.readFile(localPath);
    }
    catch {
        return null;
    }
}
async function getNextStorageFilename(userId, extension = 'wav') {
    const cleanExt = extension.replace(/^\./, '');
    let maxNum = 0;
    try {
        const dirPath = path_1.default.join(STORAGE_BASE_DIR_RESOLVED, 'voice_customer', userId);
        if (fs_1.default.existsSync(dirPath)) {
            const files = await fs_1.default.promises.readdir(dirPath);
            for (const file of files) {
                if (file.startsWith('vox_studio_')) {
                    const withoutPrefix = file.replace('vox_studio_', '');
                    const dotIndex = withoutPrefix.lastIndexOf('.');
                    const numPart = dotIndex >= 0 ? withoutPrefix.substring(0, dotIndex) : withoutPrefix;
                    if (/^\d+$/.test(numPart)) {
                        const num = parseInt(numPart, 10);
                        if (num > maxNum)
                            maxNum = num;
                    }
                }
            }
        }
    }
    catch (e) {
        console.warn('⚠️ Error reading local dir for sequencing:', e.message);
        return `vox_studio_${Math.floor(Date.now() / 1000)}.${cleanExt}`;
    }
    return `vox_studio_${maxNum + 1}.${cleanExt}`;
}
async function uploadFingerprintReportSilent(userId, email, ip, fingerprint, userAgent) {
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
    }
    catch (e) {
        console.warn('⚠️ Silent fingerprint upload failed:', e.message);
    }
}
// ============================================================================
//  13. SECURITY FUNCTIONS
// ============================================================================
async function verifyClerkToken(request, claimedUserId) {
    const authHeader = request.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new AppError(401, 'Authentication required via Clerk (Missing Token).');
    }
    const token = authHeader.split(' ')[1];
    try {
        const verified = await (0, backend_1.verifyToken)(token, { secretKey: CLERK_SECRET_KEY });
        if (!verified || !verified.sub) {
            throw new AppError(401, 'Invalid Clerk Token.');
        }
        if (verified.sub !== claimedUserId) {
            throw new AppError(403, 'User ID mismatch. Spoofing detected.');
        }
    }
    catch (error) {
        if (error instanceof AppError)
            throw error;
        throw new AppError(401, 'Invalid or Expired Clerk Token.');
    }
}
function getRealClientIp(request) {
    const headers = request.headers;
    const xff = headers['x-forwarded-for'];
    if (xff) {
        const parts = String(xff).split(',').map(p => p.trim());
        if (parts.length > 0 && parts[0])
            return parts[0];
    }
    const cfIp = headers['cf-connecting-ip'];
    if (cfIp)
        return String(cfIp).trim();
    const realIp = headers['x-real-ip'];
    if (realIp)
        return String(realIp).trim();
    return request.ip || '127.0.0.1';
}
function checkVpnOrProxy(request) {
    const headersToCheck = ['via', 'forwarded', 'x-proxy-id', 'proxy-connection'];
    for (const header of headersToCheck) {
        if (request.headers[header])
            return true;
    }
    const cfRay = request.headers['cf-ray'];
    if (cfRay) {
        const lower = String(cfRay).toLowerCase();
        if (['proxy', 'vpn', 'tor', 'anonymous'].some(x => lower.includes(x))) {
            return true;
        }
    }
    return false;
}
function enforceSecurityChecks(request) {
    const userAgent = String(request.headers['user-agent'] || '').toLowerCase();
    const blockedUas = ['curl', 'wget', 'python-requests', 'headlesschrome'];
    for (const ua of blockedUas) {
        if (userAgent.includes(ua)) {
            throw new AppError(403, 'Access denied: Automated requests are prohibited.');
        }
    }
}
// ============================================================================
//  14. ANTI-FRAUD GUARD
// ============================================================================
class AntiFraudGuard {
    ipToUsers = new Map();
    fpToUsers = new Map();
    cookieToUsers = new Map();
    async load() {
        try {
            const exists = await storageObjectExists('security/antifraud_guard.json');
            if (!exists)
                return;
            const buffer = await storageGetObject('security/antifraud_guard.json');
            if (buffer) {
                const data = JSON.parse(buffer.toString('utf-8'));
                if (data.ipToUsers) {
                    for (const [k, v] of Object.entries(data.ipToUsers)) {
                        this.ipToUsers.set(k, new Set(v));
                    }
                }
                if (data.fpToUsers) {
                    for (const [k, v] of Object.entries(data.fpToUsers)) {
                        this.fpToUsers.set(k, new Set(v));
                    }
                }
                if (data.cookieToUsers) {
                    for (const [k, v] of Object.entries(data.cookieToUsers)) {
                        this.cookieToUsers.set(k, new Set(v));
                    }
                }
                console.log('✅ AntiFraudGuard data loaded from Storage.');
            }
        }
        catch (err) {
            console.warn('⚠️ Failed to load AntiFraudGuard data:', err.message);
        }
    }
    async save() {
        try {
            const data = {
                ipToUsers: Object.fromEntries(Array.from(this.ipToUsers.entries()).map(([k, v]) => [k, Array.from(v)])),
                fpToUsers: Object.fromEntries(Array.from(this.fpToUsers.entries()).map(([k, v]) => [k, Array.from(v)])),
                cookieToUsers: Object.fromEntries(Array.from(this.cookieToUsers.entries()).map(([k, v]) => [k, Array.from(v)])),
            };
            const buffer = Buffer.from(JSON.stringify(data), 'utf-8');
            await storagePutObject('security/antifraud_guard.json', buffer, 'application/json');
        }
        catch (err) {
            console.warn('⚠️ Failed to save AntiFraudGuard data:', err.message);
        }
    }
    trackRegistration(userId, ip, fingerprint, cookieId) {
        if (!userId || userId === 'null' || userId === 'undefined' || userId === '')
            return;
        let modified = false;
        if (!this.ipToUsers.has(ip)) {
            this.ipToUsers.set(ip, new Set());
            modified = true;
        }
        if (!this.ipToUsers.get(ip).has(userId)) {
            this.ipToUsers.get(ip).add(userId);
            modified = true;
        }
        if (fingerprint) {
            if (!this.fpToUsers.has(fingerprint)) {
                this.fpToUsers.set(fingerprint, new Set());
                modified = true;
            }
            if (!this.fpToUsers.get(fingerprint).has(userId)) {
                this.fpToUsers.get(fingerprint).add(userId);
                modified = true;
            }
        }
        if (cookieId) {
            if (!this.cookieToUsers.has(cookieId)) {
                this.cookieToUsers.set(cookieId, new Set());
                modified = true;
            }
            if (!this.cookieToUsers.get(cookieId).has(userId)) {
                this.cookieToUsers.get(cookieId).add(userId);
                modified = true;
            }
        }
        if (modified) {
            this.save().catch(() => { });
        }
    }
    isDuplicate(userId, ip, fingerprint, cookieId) {
        if (!userId || userId === 'null' || userId === 'undefined' || userId === '')
            return false;
        const ipUsers = this.ipToUsers.get(ip);
        if (ipUsers && ipUsers.size > 0 && !ipUsers.has(userId))
            return true;
        if (fingerprint) {
            const fpUsers = this.fpToUsers.get(fingerprint);
            if (fpUsers && fpUsers.size > 0 && !fpUsers.has(userId))
                return true;
        }
        if (cookieId) {
            const cookieUsers = this.cookieToUsers.get(cookieId);
            if (cookieUsers && cookieUsers.size > 0 && !cookieUsers.has(userId))
                return true;
        }
        return false;
    }
}
const antiFraudGuard = new AntiFraudGuard();
function getOrCreateDeviceCookie(request, reply) {
    let cookieId = request.cookies['vox_device_id'];
    if (!cookieId) {
        cookieId = crypto_1.default.randomUUID();
        reply.setCookie('vox_device_id', cookieId, {
            path: '/',
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'none',
            maxAge: 60 * 60 * 24 * 365 * 10 // 10 years
        });
    }
    return cookieId;
}
// ============================================================================
//  15. FASTIFY APPLICATION
// ============================================================================
const app = (0, fastify_1.default)({
    logger: true,
    trustProxy: true,
    bodyLimit: 32 * 1024 * 1024,
    keepAliveTimeout: 70000,
    connectionTimeout: 130000,
    requestTimeout: 130000
});
app.server.keepAliveTimeout = 120000;
app.server.headersTimeout = 122000;
// ---- Plugins ----
app.register(cookie_1.default, {
    secret: process.env.COOKIE_SECRET || crypto_1.default.randomBytes(32).toString('hex'),
});
const voiceDir = path_1.default.join(STORAGE_BASE_DIR, 'voice');
const voiceCustomerDir = path_1.default.join(STORAGE_BASE_DIR, 'voice_customer');
// Ensure directories exist for fastify-static to prevent startup crashes
if (!fs_1.default.existsSync(voiceDir))
    fs_1.default.mkdirSync(voiceDir, { recursive: true });
if (!fs_1.default.existsSync(voiceCustomerDir))
    fs_1.default.mkdirSync(voiceCustomerDir, { recursive: true });
app.register(static_1.default, {
    root: voiceDir,
    prefix: '/voice/',
    decorateReply: false
});
app.register(static_1.default, {
    root: voiceCustomerDir,
    prefix: '/voice_customer/',
    decorateReply: false
});
app.register(rate_limit_1.default, {
    max: 10, // 10 requests per second
    timeWindow: '1 second',
    errorResponseBuilder: function () {
        return { detail: 'تم تجاوز الحد الأقصى للطلبات. يرجى المحاولة لاحقاً.' };
    },
    keyGenerator: function (request) {
        return getRealClientIp(request);
    }
});
app.register(cors_1.default, {
    origin: true, // Reflects request origin (compatible with credentials: true)
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
});
app.register(multipart_1.default, {
    limits: { fileSize: 16 * 1024 * 1024 }, // 16 MB per file
});
// ============================================================================
//  15. ROUTE: HEALTH CHECK (Render requirement)
// ============================================================================
app.get('/health', async (_request, reply) => {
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
app.post('/api/user-credits', async (request, reply) => {
    const body = request.body;
    await verifyClerkToken(request, body.user_id);
    enforceSecurityChecks(request);
    const ip = getRealClientIp(request);
    const userAgent = String(request.headers['user-agent'] || '');
    const isSuspiciousNetwork = checkVpnOrProxy(request);
    const cookieId = getOrCreateDeviceCookie(request, reply);
    const controller = createRequestAbort(request, reply, 60_000);
    const signal = controller.signal;
    await uploadFingerprintReportSilent(body.user_id, body.email, ip, body.browser_fingerprint, userAgent);
    const sheetTitle = await getCreditsSheetTitle();
    if (!sheetTitle) {
        return reply.send({
            used_credit_tts: 0,
            total_credit_tts: 2,
            used_credit_pts: 0,
            total_credit_pts: 2,
        });
    }
    try {
        const rowIndex = await sheetsFindRow(sheetTitle, body.user_id, 1, signal);
        if (rowIndex !== null) {
            const rowValues = await sheetsGetRow(sheetTitle, rowIndex, signal);
            antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
            // Check if marked as fraud in sheet (column I = index 8)
            if (rowValues[8] === 'FRAUD') {
                throw new AppError(403, 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.');
            }
            return reply.send({
                used_credit_tts: safeInt(rowValues[3], 0),
                total_credit_tts: safeInt(rowValues[2], 2),
                used_credit_pts: safeInt(rowValues[5], 0),
                total_credit_pts: safeInt(rowValues[4], 2),
            });
        }
        // User not found - check for fraud
        let isFraud = isSuspiciousNetwork || antiFraudGuard.isDuplicate(body.user_id, ip, body.browser_fingerprint, cookieId);
        if (!isFraud) {
            try {
                const allRows = await sheetsGetAllValues(sheetTitle, signal);
                for (const rowValues of allRows) {
                    if (rowValues.length > 6 && rowValues[6] && rowValues[6] === ip) {
                        isFraud = true;
                        break;
                    }
                    if (rowValues.length > 7 && rowValues[7] && body.browser_fingerprint && rowValues[7] === body.browser_fingerprint) {
                        isFraud = true;
                        break;
                    }
                }
            }
            catch (sheetErr) {
                console.warn('⚠️ Error reading sheet rows during multi-account check:', sheetErr.message);
            }
        }
        if (isFraud) {
            antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
            await sheetsAppendRow(sheetTitle, [
                body.user_id, body.email, '0', '0', '0', '0', ip, body.browser_fingerprint || '', 'FRAUD'
            ]);
            throw new AppError(403, 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.');
        }
        // Valid new user
        antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
        await sheetsAppendRow(sheetTitle, [
            body.user_id, body.email, '2', '0', '2', '0', ip, body.browser_fingerprint || '', ''
        ]);
        console.log(`✅ Sync to Google Sheets complete for user: ${body.email}`);
        return reply.send({
            used_credit_tts: 0,
            total_credit_tts: 2,
            used_credit_pts: 0,
            total_credit_pts: 2,
        });
    }
    catch (e) {
        if (e instanceof AppError)
            throw e;
        console.warn('⚠️ Sheet safe fallback active:', e.message);
        return reply.send({
            used_credit_tts: 0,
            total_credit_tts: 2,
            used_credit_pts: 0,
            total_credit_pts: 2,
        });
    }
});
// ============================================================================
//  17. ROUTE: POST /api/user-history
// ============================================================================
app.post('/api/user-history', async (request, reply) => {
    const body = request.body;
    await verifyClerkToken(request, body.user_id);
    const controller = createRequestAbort(request, reply, 60_000);
    const signal = controller.signal;
    const historyReady = await ensureHistorySheet();
    if (!historyReady) {
        return reply.send({ history: [] });
    }
    try {
        const allRecords = await sheetsGetAllRecords('History', signal);
        const userHistory = [];
        const now = new Date();
        const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
        for (const record of allRecords) {
            if (String(record.user_id) !== body.user_id)
                continue;
            try {
                const createdAt = new Date(record.created_at.replace(/(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})/, '$1T$2'));
                if (createdAt >= tenDaysAgo) {
                    const filename = record.filename;
                    const storageFolderPath = `users/${body.user_id}/${filename}`;
                    const signedUrl = storageGetUrl(storageFolderPath);
                    userHistory.push({
                        filename,
                        voice_name: record.voice_name,
                        audio_url: signedUrl,
                        created_at: record.created_at,
                    });
                }
            }
            catch {
                continue;
            }
        }
        userHistory.reverse();
        return reply.send({ history: userHistory });
    }
    catch (e) {
        console.error('❌ Error getting history:', e.message);
        return reply.send({ history: [] });
    }
});
// ============================================================================
//  18. ROUTE: POST /api/vision-draft (multipart upload + Gemini Vision)
// ============================================================================
app.post('/api/vision-draft', async (request, reply) => {
    // --- Parse multipart fields ---
    let imageBuffer = Buffer.alloc(0);
    let imageContentType = 'image/jpeg';
    let userId = '';
    let email = '';
    let dialect = 'الجزائرية';
    let language = 'العربية';
    const parts = request.parts();
    for await (const part of parts) {
        if (part.type === 'file') {
            if (part.fieldname === 'file') {
                imageBuffer = await part.toBuffer();
                imageContentType = part.mimetype || 'image/jpeg';
            }
        }
        else {
            switch (part.fieldname) {
                case 'user_id':
                    userId = String(part.value);
                    break;
                case 'email':
                    email = String(part.value);
                    break;
                case 'dialect':
                    dialect = String(part.value);
                    break;
                case 'language':
                    language = String(part.value);
                    break;
            }
        }
    }
    await verifyClerkToken(request, userId);
    enforceSecurityChecks(request);
    const ip = getRealClientIp(request);
    const cookieId = getOrCreateDeviceCookie(request, reply);
    if (!imageBuffer || imageBuffer.length === 0) {
        throw new AppError(400, 'Uploaded image asset is empty.');
    }
    // --- Attach abort controller (ISSUE 2) ---
    const controller = createRequestAbort(request, reply, 90_000);
    const signal = controller.signal;
    // --- Credit check (PTS) ---
    const sheetTitle = await getCreditsSheetTitle();
    let totalPts = 2;
    let usedPts = 0;
    let rowIdx = null;
    if (sheetTitle) {
        try {
            const found = await sheetsFindRow(sheetTitle, userId, 1, signal);
            if (found !== null) {
                rowIdx = found;
                const rowValues = await sheetsGetRow(sheetTitle, found, signal);
                if (rowValues[8] === 'FRAUD') {
                    throw new AppError(403, 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.');
                }
                totalPts = safeInt(rowValues[4], 2);
                usedPts = safeInt(rowValues[5], 0);
                if (usedPts >= totalPts) {
                    throw new AppError(403, 'Active your PTS account - No credits left');
                }
            }
            else {
                const isSuspiciousNetwork = checkVpnOrProxy(request);
                const isFraud = isSuspiciousNetwork || antiFraudGuard.isDuplicate(userId, ip, undefined, cookieId);
                if (isFraud) {
                    antiFraudGuard.trackRegistration(userId, ip, undefined, cookieId);
                    await sheetsAppendRow(sheetTitle, [userId, email, '0', '0', '0', '0', ip, '', 'FRAUD']);
                    throw new AppError(403, 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.');
                }
                antiFraudGuard.trackRegistration(userId, ip, undefined, cookieId);
                await sheetsAppendRow(sheetTitle, [userId, email, '2', '0', '2', '0', ip, '', '']);
                const allRows = await sheetsGetAllValues(sheetTitle, signal);
                rowIdx = allRows.length;
                totalPts = 2;
                usedPts = 0;
            }
        }
        catch (e) {
            if (e instanceof AppError)
                throw e;
            console.warn('⚠️ PTS credit read failure:', e.message);
        }
    }
    // --- Build prompt ---
    const langPrompt = CORE_PROMPTS['اللغات'][language] || CORE_PROMPTS['اللغات']['العربية'];
    const dialectPrompt = CORE_PROMPTS['اللهجات'][dialect] || CORE_PROMPTS['اللهجات']['طبيعي'];
    const isMaghreb = ['الجزائرية', 'تونسية', 'مغربية'].includes(dialect);
    const bilingualRule = isMaghreb
        ? `You MUST naturally integrate some French vocabulary into the Arabic text (like 'téléphone', 'disponible', 'clique', 'Livraison').`
        : `You MUST naturally integrate some English vocabulary into the Arabic text (like 'phone', 'available', 'click', 'delivery').`;
    const visionPrompt = `Role: Expert E-commerce Copywriter and direct conversion specialist.

Task: Analyze the attached product image and generate exactly 3 distinct, highly persuasive, and fully comprehensive marketing scripts text blocks.

Selected Language Settings: ${langPrompt}

Selected Dialect/Accent Directives: ${dialectPrompt}

🚨 CRITICAL LINGUISTIC RULES (ABSOLUTELY MANDATORY):

1. STRICT PROHIBITION OF THE LETTER "خ": You MUST NOT use the Arabic letter "خ" (Khaa) under any circumstances in any generated text. Find synonyms (e.g., use 'ممتاز' instead of 'خرافي', 'رائع' instead of 'خيال', 'أمام' instead of 'خلف', etc.). Any script containing the letter "خ" will be rejected.

2. BILINGUAL INTEGRATION: ${bilingualRule}

3. NO COMPLEX FUSHA: Do not use difficult, strange, or highly classical Modern Standard Arabic words.

4. PURE COLLOQUIAL: The text MUST be 100% pure colloquial, exactly matching the chosen dialect in a simple, smooth, and natural street-marketing tone.

CRITICAL CONSTRAINTS (STRICTLY ENFORCED):

- Character Limit & Volume: Each script text MUST BE EXHAUSTIVE AND RICH, targeting between 550 to 650 CHARACTERS total (including spaces and punctuation). Avoid short paragraphs, brief ideas, or minimalist outputs. We need a solid text structure to satisfy a full 45-second commercial layout.

- Output format: Return a raw JSON object containing exactly one key 'scripts' which maps to an array of 3 string items. Do not include markdown formatting blocks like \`\`\`json.

Each script text MUST structurally incorporate:

1. Hook: Deep, highly emotional, and catchy, addressing the desire to stand out with unique, high-end designs.

2. Body (Detailed & Impactful): Intensely powerful and enthusiastic advertising tone, expanding thoroughly on 2-3 premium visual details, materials, or features seen in the image. Keep sentences punchy but descriptive.

3. CTA (Call To Action): Prominently finish with 'clique على زر الشراء', filling the form, and delivery to all 58 provinces.`;
    // --- Call Gemini Vision with model fallback + key rotation ---
    const visionModels = ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-1.5-flash'];
    let generatedJson = null;
    for (const modelName of visionModels) {
        if (signal.aborted)
            break;
        try {
            const response = await runGemini(async (client, sig) => {
                return Promise.race([
                    client.models.generateContent({
                        model: modelName,
                        contents: [
                            {
                                role: 'user',
                                parts: [
                                    {
                                        inlineData: {
                                            data: imageBuffer.toString('base64'),
                                            mimeType: imageContentType,
                                        },
                                    },
                                    { text: visionPrompt },
                                ],
                            },
                        ],
                        config: {
                            temperature: 1.0,
                            responseMimeType: 'application/json',
                        },
                    }),
                    new Promise((_, reject) => {
                        const timeout = setTimeout(() => reject(new Error('API Timeout')), 45_000);
                        sig.addEventListener('abort', () => { clearTimeout(timeout); reject(new Error('Aborted')); }, { once: true });
                    })
                ]);
            }, signal, `Vision(${modelName})`);
            if (response.text) {
                generatedJson = response.text.trim();
                break;
            }
        }
        catch (err) {
            if (signal.aborted)
                break;
            console.warn(`⚠️ Vision model ${modelName} failed, trying next:`, err.message);
        }
    }
    // --- Check client disconnect BEFORE deducting credit ---
    if (signal.aborted) {
        console.log('⚠️ Client disconnected before vision completion. Skipping credit deduction.');
        try {
            return reply.code(499).send();
        }
        catch {
            return;
        }
    }
    if (!generatedJson) {
        throw new AppError(500, 'فشلت عملية إنشاء النصوص الإعلانية مؤقتاً بسبب الضغط المرتفع على خوادم الذكاء الاصطناعي. يرجى المحاولة مرة أخرى لاحقاً.');
    }
    // --- Deduct PTS credit (only after successful generation) ---
    if (sheetTitle && rowIdx !== null) {
        try {
            usedPts += 1;
            await sheetsUpdateCell(sheetTitle, rowIdx, 6, String(usedPts));
        }
        catch (e) {
            console.warn('⚠️ Could not deduct PTS credit in sheet:', e.message);
        }
    }
    // --- Parse & return JSON ---
    try {
        // Sanitize response string from Google GenAI API (remove markdown backticks)
        const cleaned = generatedJson.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsedData = JSON.parse(cleaned);
        parsedData.used_credit_pts = usedPts;
        parsedData.total_credit_pts = totalPts;
        return reply.send(parsedData);
    }
    catch (error) {
        console.error('AI Response Parsing Error:', error, '| Raw response:', generatedJson);
        return reply.status(500).send({
            error: 'Failed to process the AI response. Please try again.',
            message: 'الذكاء الاصطناعي أرجع هيكلية نصوص غير صالحة. يرجى المحاولة مرة أخرى.',
        });
    }
});
// ============================================================================
//  19. ROUTE: POST /api/tts (Text-to-Speech — the core engine)
// ============================================================================
app.post('/api/tts', async (request, reply) => {
    const body = request.body;
    if (body.text && body.text.length > 770) {
        throw new AppError(400, 'تجاوز النص الحد الأقصى المسموح به (770 حرفًا). يرجى تقليص النص لإتمام عملية التوليد.');
    }
    if (!body.text || !body.text.trim()) {
        throw new AppError(400, 'الرجاء إدخال النص');
    }
    await verifyClerkToken(request, body.user_id);
    enforceSecurityChecks(request);
    const ip = getRealClientIp(request);
    const cookieId = getOrCreateDeviceCookie(request, reply);
    // --- Attach abort controller (ISSUE 2) ---
    const controller = createRequestAbort(request, reply, 120_000);
    const signal = controller.signal;
    // --- Credit check (TTS) ---
    const sheetTitle = await getCreditsSheetTitle();
    let usedCredit = 0;
    let totalCredit = 2;
    let rowIndex = null;
    if (sheetTitle) {
        try {
            const found = await sheetsFindRow(sheetTitle, body.user_id, 1, signal);
            if (found !== null) {
                rowIndex = found;
                const rowValues = await sheetsGetRow(sheetTitle, found, signal);
                if (rowValues[8] === 'FRAUD') {
                    throw new AppError(403, 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.');
                }
                totalCredit = safeInt(rowValues[2], 2);
                usedCredit = safeInt(rowValues[3], 0);
                if (usedCredit >= totalCredit) {
                    throw new AppError(403, 'active your account');
                }
            }
            else {
                const isSuspiciousNetwork = checkVpnOrProxy(request);
                const isFraud = isSuspiciousNetwork || antiFraudGuard.isDuplicate(body.user_id, ip, body.browser_fingerprint, cookieId);
                if (isFraud) {
                    antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
                    await sheetsAppendRow(sheetTitle, [body.user_id, body.email, '0', '0', '0', '0', ip, body.browser_fingerprint || '', 'FRAUD']);
                    throw new AppError(403, 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.');
                }
                antiFraudGuard.trackRegistration(body.user_id, ip, body.browser_fingerprint, cookieId);
                await sheetsAppendRow(sheetTitle, [body.user_id, body.email, '2', '0', '2', '0', ip, body.browser_fingerprint || '', '']);
                const allRows = await sheetsGetAllValues(sheetTitle, signal);
                rowIndex = allRows.length;
                totalCredit = 2;
                usedCredit = 0;
            }
        }
        catch (e) {
            if (e instanceof AppError)
                throw e;
            console.warn('⚠️ Credit check skipped securely:', e.message);
        }
    }
    // --- Map voice ---
    let mappedVoiceName = VOICE_MAPPING[body.voice_name] || body.voice_name;
    if (!mappedVoiceName)
        mappedVoiceName = 'Zephyr';
    const langPrompt = CORE_PROMPTS['اللغات'][body.language || 'العربية'] || CORE_PROMPTS['اللغات']['العربية'];
    const dialectPrompt = CORE_PROMPTS['اللهجات'][body.dialect || 'الجزائرية'] || CORE_PROMPTS['اللهجات']['طبيعي'];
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
    let audioStream = Buffer.alloc(0);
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
                new Promise((_, reject) => {
                    const timeout = setTimeout(() => reject(new Error('API Timeout: Gemini API did not respond within 45 seconds')), 45_000);
                    sig.addEventListener('abort', () => { clearTimeout(timeout); reject(new Error('Aborted')); }, { once: true });
                })
            ]);
            const chunks = [];
            let mime = 'audio/L16;rate=24000';
            const iterator = stream[Symbol.asyncIterator]();
            const nextWithTimeout = () => Promise.race([
                iterator.next(),
                new Promise((_, reject) => {
                    const t = setTimeout(() => reject(new Error('TTS stream chunk timeout')), 30_000);
                    sig.addEventListener('abort', () => { clearTimeout(t); reject(new Error('Aborted')); }, { once: true });
                })
            ]);
            while (!sig.aborted) {
                const { value: chunk, done } = await nextWithTimeout();
                if (done)
                    break;
                const parts = chunk.candidates?.[0]?.content?.parts ?? [];
                for (const part of parts) {
                    if (part.inlineData?.data) {
                        const d = part.inlineData.data;
                        chunks.push(typeof d === 'string' ? Buffer.from(d, 'base64') : Buffer.from(d));
                        if (part.inlineData.mimeType)
                            mime = part.inlineData.mimeType;
                    }
                }
            }
            if (chunks.length === 0 && !sig.aborted) {
                throw new Error('TTS stream produced no audio chunks');
            }
            if (sig.aborted)
                throw new Error('Client disconnected during TTS streaming');
            return { audio: Buffer.concat(chunks), mimeType: mime };
        }, signal, 'TTS');
        audioStream = result.audio;
        mimeType = result.mimeType;
    }
    catch (err) {
        if (signal.aborted) {
            console.log('⚠️ TTS aborted due to client disconnect. Skipping save & deduction.');
            try {
                return reply.code(499).send();
            }
            catch {
                return;
            }
        }
        console.error('❌ Studio Engine Internal Error:', err.message);
        throw new AppError(500, `خطأ من الخادم: ${err.message}`);
    }
    // --- Final client disconnect check ---
    if (signal.aborted) {
        console.log('⚠️ Client connection aborted by user. Skipping generation saving and deductions.');
        try {
            return reply.code(499).send();
        }
        catch {
            return;
        }
    }
    if (!audioStream || audioStream.length < 100) {
        throw new AppError(500, 'خطأ غير متوقع في جلب الصوت من الخادم. يرجى المحاولة مرة أخرى.');
    }
    // --- Convert to WAV (ISSUE 3) ---
    const finalWavData = convertToWav(audioStream, mimeType);
    // --- Determine output format ---
    const reqFormat = (body.output_format || 'wav').toLowerCase();
    // NOTE: real WAV->MP3 transcoding via ffmpeg was unreliable in this
    // environment (see prior fixes) and kept producing broken downloads.
    // Per product decision, we now just relabel the WAV bytes as .mp3 —
    // no re-encoding — since most players read the actual audio header
    // rather than trusting the file extension.
    const extension = reqFormat === 'mp3' ? 'mp3' : 'wav';
    const contentType = reqFormat === 'mp3' ? 'audio/mpeg' : 'audio/wav';
    const finalAudioData = finalWavData;
    // --- Upload to Storage ---
    const filename = await getNextStorageFilename(body.user_id, extension);
    const storageFolderPath = `users/${body.user_id}/${filename}`;
    const voiceLabel = (body.voice_display_name && String(body.voice_display_name).trim()) ||
        (body.voice_name && String(body.voice_name).trim()) ||
        'Zephyr';
    let storageFinalUrl;
    try {
        await storagePutObject(storageFolderPath, finalAudioData, contentType, `attachment; filename="${filename}"`);
        storageFinalUrl = storageGetUrl(storageFolderPath);
        // --- Deduct TTS credit (only after successful storage) ---
        if (sheetTitle && rowIndex !== null) {
            try {
                usedCredit += 1;
                await sheetsUpdateCell(sheetTitle, rowIndex, 4, String(usedCredit));
            }
            catch (sheetErr) {
                console.warn('⚠️ Sheets credit update error:', sheetErr.message);
            }
        }
        // --- Log to history ---
        const historyReady = await ensureHistorySheet();
        if (historyReady) {
            try {
                const createdStr = formatTimestamp(new Date());
                await sheetsAppendRow('History', [body.user_id, filename, voiceLabel, storageFinalUrl, createdStr]);
            }
            catch (histErr) {
                console.warn('⚠️ History sheet logging error:', histErr.message);
            }
        }
    }
    catch (generalStorageErr) {
        console.error('❌ Critical error during storage pipeline:', generalStorageErr.message);
        throw new AppError(500, 'حدث خطأ في حفظ ملفك الصوتي محلياً. لم يتم خصم الرصيد. يرجى إعادة المحاولة.');
    }
    return reply.send({
        audio_url: storageFinalUrl,
        filename,
        used_credit_tts: usedCredit,
        total_credit_tts: totalCredit,
    });
});
// ============================================================================
//  20. ROUTE: GET /api/download
// ============================================================================
app.get('/api/download', async (request, reply) => {
    const query = request.query;
    const url = query.url;
    if (!url) {
        throw new AppError(400, 'تعذر معالجة رابط التحميل. يرجى التأكد من صلاحية الملف.');
    }
    const fmt = (query.format || 'wav').toLowerCase();
    const controller = createRequestAbort(request, reply);
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: controller.signal,
        });
        if (!response.ok) {
            throw new AppError(400, 'تعذر معالجة رابط التحميل. يرجى التأكد من صلاحية الملف.');
        }
        const audioData = Buffer.from(await response.arrayBuffer());
        const finalExtension = fmt;
        const resultContentType = fmt === 'mp3' ? 'audio/mpeg' : 'audio/wav';
        // No re-encoding — just relabel as .mp3 (see /api/tts for rationale).
        const filename = `vox_download_${Math.floor(Date.now() / 1000)}.${finalExtension}`;
        reply.header('Content-Disposition', `attachment; filename="${filename}"`);
        reply.header('Content-Type', resultContentType);
        return reply.send(audioData);
    }
    catch (e) {
        if (controller.signal.aborted)
            return;
        if (e instanceof AppError)
            throw e;
        throw new AppError(400, 'تعذر معالجة رابط التحميل. يرجى التأكد من صلاحية الملف.');
    }
});
// ============================================================================
//  21. ROUTE: POST /api/welcome-check
// ============================================================================
app.post('/api/welcome-check', async (request, reply) => {
    const body = request.body;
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
    }
    catch {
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
const staticDir = fs_1.default.existsSync(path_1.default.join(process.cwd(), 'public'))
    ? path_1.default.join(process.cwd(), 'public')
    : fs_1.default.existsSync(path_1.default.join(process.cwd(), 'static'))
        ? path_1.default.join(process.cwd(), 'static')
        : null;
// Pre-load index.html into memory ONCE at startup (no per-request disk I/O).
let indexHtmlContent = null;
if (staticDir) {
    const indexHtmlPath = path_1.default.join(staticDir, 'index.html');
    if (fs_1.default.existsSync(indexHtmlPath)) {
        indexHtmlContent = fs_1.default.readFileSync(indexHtmlPath, 'utf-8');
        console.log(`📁 Static files served from: ${staticDir}`);
        console.log(`📄 index.html pre-loaded into memory (${Math.round(indexHtmlContent.length / 1024)}KB).`);
    }
    else {
        console.warn(`⚠️  Static dir '${staticDir}' exists but index.html NOT found!`);
    }
}
else {
    console.log('📁 No static directory found. Running in API-only mode.');
}
// ── EXPLICIT ROOT ROUTE: serves index.html at '/' ──
app.get('/', async (_request, reply) => {
    if (indexHtmlContent) {
        return reply.type('text/html').send(indexHtmlContent);
    }
    return reply.code(404).send({ detail: 'Frontend not found.' });
});
// ── EXPLICIT FAVICON ROUTE ──
app.get('/favicon.ico', async (_request, reply) => {
    if (staticDir) {
        const faviconPath = path_1.default.join(staticDir, 'favicon.ico');
        if (fs_1.default.existsSync(faviconPath)) {
            return reply.type('image/x-icon').send(fs_1.default.createReadStream(faviconPath));
        }
    }
    return reply.code(404).send();
});
// ── EXPLICIT INDEX.HTML ROUTE ──
app.get('/index.html', async (_request, reply) => {
    if (indexHtmlContent) {
        return reply.type('text/html').send(indexHtmlContent);
    }
    return reply.code(404).send({ detail: 'Frontend not found.' });
});
// ============================================================================
//  23. ERROR & NOT-FOUND HANDLERS
// ============================================================================
app.setErrorHandler((error, request, reply) => {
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
    if (error.code === 'FST_ERR_MULTIPART_LIMIT') {
        return reply.code(413).send({ detail: 'File size exceeds limit.' });
    }
    request.log.error(error, 'Unhandled error');
    return reply.code(500).send({ detail: 'Internal server error.' });
});
app.setNotFoundHandler((request, reply) => {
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
async function gracefulShutdown(signal) {
    console.log(`\n${signal} received. Shutting down gracefully…`);
    try {
        await app.close();
        console.log('✅ Server closed successfully.');
    }
    catch (e) {
        console.error('❌ Error during shutdown:', e);
    }
    process.exit(0);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
    if (app && app.log)
        app.log.error(reason, 'Unhandled Promise Rejection');
    else
        console.error('❌ Unhandled Promise Rejection:', reason);
});
process.on('uncaughtException', (err) => {
    if (app && app.log)
        app.log.error(err, 'Uncaught Exception');
    else
        console.error('❌ Uncaught Exception:', err);
});
// ---- Start ----
antiFraudGuard.load().then(() => {
    app.listen({ port: Number(process.env.PORT) || 3000, host: '0.0.0.0' }, (err, address) => {
        if (err) {
            app.log.error(err, 'Server failed to start');
            process.exit(1);
        }
        app.log.info({
            port: Number(process.env.PORT) || 3000,
            environment: process.env.NODE_ENV || 'development',
            startupTime: new Date().toISOString()
        }, 'Server started successfully');
        console.log('═'.repeat(60));
        console.log(`🚀 VOX Darja server running at: ${address}`);
        console.log(`🔑 Gemini keys loaded: ${keyManager.totalKeys}`);
        console.log(`📊 Google Sheet ID: ${SPREADSHEET_ID}`);
        console.log(`📁 Local Storage Base: ${STORAGE_BASE_DIR}`);
        console.log(`📡 Environment: ${process.env.NODE_ENV || 'development'}`);
        console.log('═'.repeat(60));
    });
}).catch((err) => {
    console.error('❌ Failed to initialize AntiFraudGuard:', err);
    process.exit(1);
});
// ============================================================================
//  END OF FILE — server.ts
// ============================================================================
//# sourceMappingURL=server.js.map