import { GoogleGenAI } from '@google/genai';
import { base64ToUint8Array, concatUint8Arrays } from './audio';
import { getPrompt, VOICE_MAPPING } from './prompts';

class GeminiKeyManager {
  private entries: { key: string; cooldownUntil: number }[];
  private currentIndex = 0;
  private clientCache = new Map<string, GoogleGenAI>();

  constructor(keys: string[]) {
    this.entries = keys.map((k) => ({ key: k, cooldownUntil: 0 }));
  }

  getClient(): GoogleGenAI {
    const keyEntry = this.entries[this.currentIndex];
    let client = this.clientCache.get(keyEntry.key);
    if (!client) {
      client = new GoogleGenAI({ apiKey: keyEntry.key });
      this.clientCache.set(keyEntry.key, client);
    }
    return client;
  }

  rotateToNextAvailable(): boolean {
    const now = Date.now();
    const n = this.entries.length;
    for (let i = 0; i < n; i++) {
      this.currentIndex = (this.currentIndex + 1) % n;
      if (now >= this.entries[this.currentIndex].cooldownUntil) {
        return true;
      }
    }
    this.currentIndex = (this.currentIndex + 1) % n;
    return false;
  }

  cooldownCurrent(ms = 60_000): void {
    this.entries[this.currentIndex].cooldownUntil = Date.now() + ms;
  }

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
      'api key not valid',
    ].some((k) => msg.includes(k));
  }

  get totalKeys(): number {
    return this.entries.length;
  }
}

let cachedKeysSignature = '';
let cachedManager: GeminiKeyManager | null = null;

function getKeyManager(rawKeys: string): GeminiKeyManager {
  const keys = rawKeys
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
  if (keys.length === 0) {
    throw new Error('GEMINI_API_KEYS is not configured.');
  }
  if (!cachedManager || cachedKeysSignature !== rawKeys) {
    cachedManager = new GeminiKeyManager(keys);
    cachedKeysSignature = rawKeys;
  }
  return cachedManager;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

async function runGemini<T>(
  rawKeys: string,
  fn: (client: GoogleGenAI, signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  label = 'Gemini',
): Promise<T> {
  const manager = getKeyManager(rawKeys);
  const maxAttempts = manager.totalKeys * 2;
  let lastErr: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) throw new Error(`${label}: request aborted`);
    try {
      return await fn(manager.getClient(), signal);
    } catch (err) {
      if (signal.aborted) throw new Error(`${label}: request aborted`);
      lastErr = err;
      if (manager.isTransientError(err)) {
        manager.cooldownCurrent();
        const foundAvailable = manager.rotateToNextAvailable();
        await sleep(foundAvailable ? 1_200 : 5_000, signal);
        if (signal.aborted) throw new Error(`${label}: request aborted during retry backoff`);
        continue;
      }
      throw err;
    }
  }

  throw lastErr ?? new Error(`${label}: all key attempts exhausted`);
}

export async function generateTtsAudio(params: {
  apiKeys: string;
  text: string;
  voiceName: string;
  dialect?: string;
  language?: string;
  signal: AbortSignal;
}): Promise<{ audio: Uint8Array; mimeType: string }> {
  const mappedVoiceName = VOICE_MAPPING[params.voiceName] || params.voiceName || 'Zephyr';
  const langPrompt = getPrompt('اللغات', params.language || 'العربية', 'العربية');
  const dialectPrompt = getPrompt('اللهجات', params.dialect || 'الجزائرية', 'طبيعي');

  const vocalInstructions = `System Instructions & Vocal Guidelines:

${langPrompt}

${dialectPrompt}

CRITICAL DELIVERY RULES:

- Speak at a moderate, engaging pace (not too slow, not rushed).

- Pronounce words clearly with high-energy marketing enthusiasm.

- Emphasize key selling points naturally without sounding robotic.

- Maintain a highly professional, attractive, and smooth advertising tone.

Perform the following script according to instructions:

${params.text}`;

  const targetModel = 'gemini-2.5-flash-preview-tts';

  return runGemini(
    params.apiKeys,
    async (client, sig) => {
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
        new Promise<never>((_, reject) => {
          const timeout = setTimeout(
            () => reject(new Error('API Timeout: Gemini API did not respond within 45 seconds')),
            45_000,
          );
          sig.addEventListener('abort', () => { clearTimeout(timeout); reject(new Error('Aborted')); }, { once: true });
        }),
      ]);

      const chunks: Uint8Array[] = [];
      let mime = 'audio/L16;rate=24000';
      let totalAudioBytes = 0;

      const iterator = stream[Symbol.asyncIterator]();
      const nextWithTimeout = () =>
        Promise.race([
          iterator.next(),
          new Promise<IteratorResult<any>>((_, reject) => {
            const t = setTimeout(() => reject(new Error('TTS stream chunk timeout')), 30_000);
            sig.addEventListener('abort', () => { clearTimeout(t); reject(new Error('Aborted')); }, { once: true });
          }),
        ]);

      while (!sig.aborted) {
        const { value: chunk, done } = await nextWithTimeout();
        if (done) break;

        const parts = chunk.candidates?.[0]?.content?.parts ?? [];
        for (const part of parts) {
          if (part.inlineData?.data) {
            const d = part.inlineData.data;
            const audioChunk =
              typeof d === 'string'
                ? base64ToUint8Array(d)
                : d instanceof Uint8Array
                  ? d
                  : new Uint8Array(d);
            totalAudioBytes += audioChunk.byteLength;
            if (totalAudioBytes > 25 * 1024 * 1024) {
              throw new Error('Generated audio exceeded the response size limit.');
            }
            chunks.push(audioChunk);
            if (part.inlineData.mimeType) mime = part.inlineData.mimeType;
          }
        }
      }

      if (chunks.length === 0 && !sig.aborted) {
        throw new Error('TTS stream produced no audio chunks');
      }
      if (sig.aborted) {
        throw new Error('Client disconnected during TTS streaming');
      }

      return { audio: concatUint8Arrays(chunks, totalAudioBytes), mimeType: mime };
    },
    params.signal,
    'TTS',
  );
}
