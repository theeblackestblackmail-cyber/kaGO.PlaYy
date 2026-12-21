import { Mp3Encoder } from '@breezystack/lamejs';

interface EncodeWorkerRequest {
  left: Float32Array;
  right: Float32Array | null;
  sampleRate: number;
  kbps: number;
}

const VALID_MPEG1_BITRATES = [64, 80, 96, 112, 128, 160, 192, 224, 256, 320];

function normalizeBitrate(kbps: number): number {
  const safe = Number.isFinite(kbps) ? kbps : 128;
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

self.onmessage = (event: MessageEvent<EncodeWorkerRequest>) => {
  try {
    const { left, right, sampleRate, kbps } = event.data;
    const channels = right ? 2 : 1;
    const safeRate = sampleRate === 48000 || sampleRate === 32000 ? sampleRate : 44100;
    const safeKbps = normalizeBitrate(kbps);

    const encoder = new Mp3Encoder(channels, safeRate, safeKbps);
    const leftPcm = floatToInt16(left);
    const rightPcm = right ? floatToInt16(right) : null;
    const blockSize = 1152;
    const mp3Chunks: Uint8Array[] = [];
    let totalBytes = 0;
    let lastProgress = -1;

    for (let i = 0; i < leftPcm.length; i += blockSize) {
      const lChunk = leftPcm.subarray(i, i + blockSize);
      const encoded = rightPcm
        ? encoder.encodeBuffer(lChunk, rightPcm.subarray(i, i + blockSize))
        : encoder.encodeBuffer(lChunk);
      if (encoded.length > 0) {
        const copy = new Uint8Array(encoded.length);
        copy.set(encoded);
        mp3Chunks.push(copy);
        totalBytes += copy.length;
      }

      const pct = Math.min(99, Math.round((i / Math.max(1, leftPcm.length)) * 100));
      if (pct >= lastProgress + 5) {
        lastProgress = pct;
        self.postMessage({ type: 'progress', percent: pct });
      }
    }

    const tail = encoder.flush();
    if (tail.length > 0) {
      const copy = new Uint8Array(tail.length);
      copy.set(tail);
      mp3Chunks.push(copy);
      totalBytes += copy.length;
    }

    const output = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of mp3Chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }

    (self as unknown as Worker).postMessage(
      { type: 'done', buffer: output.buffer },
      [output.buffer]
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'MP3 encoding failed.',
    });
  }
};
