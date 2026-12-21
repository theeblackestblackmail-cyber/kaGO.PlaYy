import { Mp3Encoder } from '@breezystack/lamejs';

const VALID_MPEG1_BITRATES = [64, 80, 96, 112, 128, 160, 192, 224, 256, 320];

export function normalizeMp3Bitrate(targetKbps: number): number {
  const safe = Number.isFinite(targetKbps) ? targetKbps : 128;
  let best = VALID_MPEG1_BITRATES[0];
  let bestDiff = Math.abs(safe - best);
  for (const candidate of VALID_MPEG1_BITRATES) {
    const diff = Math.abs(safe - candidate);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return best;
}

function floatToInt16(src: Float32Array): Int16Array {
  const out = new Int16Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const s = Math.max(-1, Math.min(1, src[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Pure-JS LAME MP3 encoding from float PCM buffers.
 * Yields periodically so fallback main-thread conversion never freezes the UI.
 */
export async function encodePcmToMp3Bytes(
  left: Float32Array,
  right: Float32Array | null,
  sampleRate: number,
  targetKbps: number,
  onProgress?: (percent: number) => void
): Promise<Uint8Array> {
  const channels = right ? 2 : 1;
  const safeRate = sampleRate === 48000 || sampleRate === 32000 ? sampleRate : 44100;
  const safeKbps = normalizeMp3Bitrate(targetKbps);

  const encoder = new Mp3Encoder(channels, safeRate, safeKbps);
  const leftPcm = floatToInt16(left);
  const rightPcm = right ? floatToInt16(right) : null;
  const blockSize = 1152;
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let frameCount = 0;

  for (let i = 0; i < leftPcm.length; i += blockSize) {
    const lChunk = leftPcm.subarray(i, i + blockSize);
    const encoded = rightPcm
      ? encoder.encodeBuffer(lChunk, rightPcm.subarray(i, i + blockSize))
      : encoder.encodeBuffer(lChunk);
    if (encoded.length > 0) {
      const copy = new Uint8Array(encoded.length);
      copy.set(encoded);
      chunks.push(copy);
      totalBytes += copy.length;
    }

    frameCount += 1;
    if (frameCount % 64 === 0) {
      onProgress?.(Math.min(99, Math.round((i / Math.max(1, leftPcm.length)) * 100)));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    const copy = new Uint8Array(tail.length);
    copy.set(tail);
    chunks.push(copy);
    totalBytes += copy.length;
  }

  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  onProgress?.(100);
  return output;
}

function encodeViaWorker(
  left: Float32Array,
  right: Float32Array | null,
  sampleRate: number,
  kbps: number,
  onProgress?: (percent: number) => void
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./mp3Encoder.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch (err) {
      reject(err);
      return;
    }

    let settled = false;
    const cleanup = () => {
      try {
        worker.terminate();
      } catch {
        // Ignore
      }
    };

    worker.onmessage = (event: MessageEvent<{ type?: string; percent?: number; buffer?: ArrayBuffer; message?: string }>) => {
      const data = event.data;
      if (!data || settled) return;
      if (data.type === 'progress' && typeof data.percent === 'number') {
        onProgress?.(data.percent);
      } else if (data.type === 'done' && data.buffer) {
        settled = true;
        cleanup();
        resolve(new Uint8Array(data.buffer));
      } else if (data.type === 'error') {
        settled = true;
        cleanup();
        reject(new Error(data.message || 'MP3 worker encoding failed.'));
      }
    };

    worker.onerror = (ev) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(ev.message || 'MP3 encoder worker crashed.'));
    };

    const leftCopy = left.slice();
    const rightCopy = right ? right.slice() : null;
    const transfers: Transferable[] = [leftCopy.buffer];
    if (rightCopy) transfers.push(rightCopy.buffer);

    worker.postMessage(
      { left: leftCopy, right: rightCopy, sampleRate, kbps },
      transfers
    );
  });
}

async function decodeToPcmAudioBuffer(sourceBytes: Uint8Array): Promise<AudioBuffer> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('On-device audio decoder unavailable in this browser.');
  }

  const ctx = new AudioCtx();
  try {
    // Pass a standalone copy so decodeAudioData never detaches the caller's original fallback bytes
    const copyBuf = sourceBytes.slice().buffer;
    const decoded = await ctx.decodeAudioData(copyBuf);

    // LAME MPEG-1 Layer III supports 32000, 44100, and 48000 Hz natively
    if (
      decoded.sampleRate === 44100 ||
      decoded.sampleRate === 48000 ||
      decoded.sampleRate === 32000
    ) {
      return decoded;
    }

    const OfflineCtx =
      window.OfflineAudioContext ||
      (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
        .webkitOfflineAudioContext;
    if (!OfflineCtx) {
      return decoded;
    }

    const channels = Math.min(2, Math.max(1, decoded.numberOfChannels));
    const targetRate = 44100;
    const targetFrames = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineCtx(channels, targetFrames, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    return await offline.startRendering();
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Decodes real audio bytes (M4A/AAC/MP4/WEBM/OGG/WAV/MP3) using the device's
 * hardware audio decoder and converts them into a genuine MP3 at the requested bitrate.
 */
export async function convertAudioBytesToMp3(
  sourceBytes: Uint8Array,
  targetKbps: number,
  onProgress?: (percent: number) => void
): Promise<Uint8Array> {
  if (typeof window === 'undefined') {
    throw new Error('Audio conversion requires browser/WebView runtime.');
  }
  const safeKbps = normalizeMp3Bitrate(targetKbps);
  const audioBuffer = await decodeToPcmAudioBuffer(sourceBytes);
  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  try {
    return await encodeViaWorker(left, right, audioBuffer.sampleRate, safeKbps, onProgress);
  } catch {
    return await encodePcmToMp3Bytes(left, right, audioBuffer.sampleRate, safeKbps, onProgress);
  }
}
