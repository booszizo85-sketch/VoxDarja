import { Mp3Encoder } from '@breezystack/lamejs';
import { AppError } from './types';

export function concatUint8Arrays(chunks: Uint8Array[], totalLength?: number): Uint8Array {
  const length = totalLength ?? chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function parseAudioMimeType(mimeType: string): { bitsPerSample: number; rate: number } {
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
 * prepends it to the raw PCM audio data.
 */
export function convertToWav(audioData: Uint8Array, mimeType: string): Uint8Array {
  const { bitsPerSample, rate: sampleRate } = parseAudioMimeType(mimeType);
  const numChannels = 1;
  const dataSize = audioData.byteLength;
  const bytesPerSample = Math.floor(bitsPerSample / 8);
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const chunkSize = 36 + dataSize;

  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      header[offset + i] = str.charCodeAt(i);
    }
  };

  // -- RIFF chunk descriptor --
  writeAscii(0, 'RIFF');
  view.setUint32(4, chunkSize, true);
  writeAscii(8, 'WAVE');
  // -- fmt sub-chunk --
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // Subchunk1Size (PCM = 16)
  view.setUint16(20, 1, true); // AudioFormat (1 = PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  // -- data sub-chunk --
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  return concatUint8Arrays([header, audioData], 44 + dataSize);
}

export function isValidWavHeader(wav: Uint8Array): boolean {
  if (wav.byteLength < 44) return false;
  const riff = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
  const wave = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
  return riff === 'RIFF' && wave === 'WAVE';
}

/**
 * Pure-JS WAV -> MP3 encoder for Cloudflare Workers (no ffmpeg binary required).
 */
export function transcodeWavToMp3(wav: Uint8Array): Uint8Array {
  if (!isValidWavHeader(wav)) {
    throw new AppError(415, 'صيغة الملف الصوتي غير صالحة.');
  }

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const numChannels = view.getUint16(22, true) || 1;
  const sampleRate = view.getUint32(24, true) || 24000;
  const bitsPerSample = view.getUint16(34, true) || 16;

  if (bitsPerSample !== 16) {
    throw new AppError(415, 'Unsupported PCM bit depth for MP3 encoding.');
  }

  // Locate the 'data' sub-chunk (standard is offset 36, but scan safely)
  let offset = 12;
  let dataOffset = 44;
  let dataSize = wav.byteLength - 44;
  while (offset + 8 <= wav.byteLength) {
    const chunkId = String.fromCharCode(wav[offset], wav[offset + 1], wav[offset + 2], wav[offset + 3]);
    const chunkLen = view.getUint32(offset + 4, true);
    if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(chunkLen, wav.byteLength - dataOffset);
      break;
    }
    offset += 8 + chunkLen + (chunkLen % 2);
  }

  const sampleCount = Math.floor(dataSize / 2);
  const pcm = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    pcm[i] = view.getInt16(dataOffset + i * 2, true);
  }

  const encoder = new Mp3Encoder(numChannels, sampleRate, 128);
  const mp3Chunks: Uint8Array[] = [];
  const blockSize = 1152;

  if (numChannels === 1) {
    for (let i = 0; i < pcm.length; i += blockSize) {
      const slice = pcm.subarray(i, i + blockSize);
      const encoded = encoder.encodeBuffer(slice);
      if (encoded.length > 0) mp3Chunks.push(new Uint8Array(encoded));
    }
  } else {
    const halfLen = Math.floor(pcm.length / 2);
    const left = new Int16Array(halfLen);
    const right = new Int16Array(halfLen);
    for (let i = 0; i < halfLen; i++) {
      left[i] = pcm[i * 2];
      right[i] = pcm[i * 2 + 1];
    }
    for (let i = 0; i < halfLen; i += blockSize) {
      const lSlice = left.subarray(i, i + blockSize);
      const rSlice = right.subarray(i, i + blockSize);
      const encoded = encoder.encodeBuffer(lSlice, rSlice);
      if (encoded.length > 0) mp3Chunks.push(new Uint8Array(encoded));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) mp3Chunks.push(new Uint8Array(flushed));

  return concatUint8Arrays(mp3Chunks);
}
