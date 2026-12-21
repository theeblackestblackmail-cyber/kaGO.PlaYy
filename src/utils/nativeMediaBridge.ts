export interface NativeFolderFileEntry {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
  lastModified: number;
  folderPath: string;
  durationSec?: number;
}

export interface NativeFolderBatchPayload {
  requestId?: string;
  rootFolder?: string;
  treeUri?: string;
  scanned?: number;
  subfolderCount?: number;
  files?: NativeFolderFileEntry[];
}

export interface NativeFolderPickResult {
  ok: boolean;
  cancelled: boolean;
  rootFolder: string;
  treeUri?: string;
  totalCount?: number;
  streamedBatches?: boolean;
  subfolderCount?: number;
  files: NativeFolderFileEntry[];
  error?: string;
}

export interface NativeMediaBridgeApi {
  updateNowPlaying: (
    title: string,
    artist: string,
    album: string,
    durationMs: number,
    positionMs: number,
    isPlaying: boolean,
    artworkUrl: string
  ) => void;
  stopBackgroundService: () => void;
  enterPipMode: () => void;
  setVideoModeActive: (active: boolean) => void;
  requestNotificationPermission: () => void;
  fetchUrlAsync?: (requestId: string, urlString: string) => void;
  fetchUrlPostAsync?: (requestId: string, urlString: string, jsonBody: string) => void;
  pickFolderNative?: (requestId: string) => void;
  rescanFolderTreeAsync?: (requestId: string, treeUriString: string) => void;
  getPersistedFolderTreesJson?: () => string;
  getLocalMediaBaseUrl?: () => string;
  getLocalArtworkBaseUrl?: () => string;
  readDocumentChunkBase64?: (uriString: string, offset: number, length: number) => string;
  triggerHaptic?: (style: string) => void;
  downloadMediaToCacheAsync?: (requestId: string, urlString: string) => void;
  readCachedDownloadChunkBase64?: (requestId: string, offset: number, length: number) => string;
  clearCachedDownload?: (requestId: string) => void;
  saveMediaToPublicDownloadsAsync?: (
    requestId: string,
    primaryUrl: string,
    secondaryAudioUrl: string,
    fileName: string,
    mimeType: string
  ) => void;
  saveMediaToPublicDownloadsWithMetaAsync?: (
    requestId: string,
    primaryUrl: string,
    secondaryAudioUrl: string,
    fileName: string,
    mimeType: string,
    title: string,
    artist: string,
    album: string,
    artworkUrl: string
  ) => void;
  beginCachedUpload?: (requestId: string) => boolean;
  appendCachedUploadChunkBase64?: (requestId: string, chunkBase64: string) => boolean;
  finalizeCachedUploadToPublicDownloadsWithMetaAsync?: (
    requestId: string,
    fileName: string,
    mimeType: string,
    title: string,
    artist: string,
    album: string,
    artworkUrl: string
  ) => void;
  cancelCachedUpload?: (requestId: string) => void;
  startSpeechDictation?: (requestId: string) => void;
  stopSpeechDictation?: (discard: boolean) => void;
}

export interface NativeSpeechEvent {
  requestId: string;
  phase: 'listening' | 'partial' | 'final' | 'rms' | 'error' | 'cancelled';
  transcript: string;
  error: string;
  rms?: number;
}

export type NativeMediaActionDetail =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'toggle' }
  | { action: 'next' }
  | { action: 'prev' }
  | { action: 'seek'; positionMs: number };

declare global {
  interface Window {
    KaGoNative?: NativeMediaBridgeApi;
  }
}

export function isNativeAndroidApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.KaGoNative);
}

export function hasNativeHttpBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.KaGoNative?.fetchUrlAsync === 'function';
}

export function hasNativeFolderPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.KaGoNative?.pickFolderNative === 'function' &&
    (typeof window.KaGoNative?.readDocumentChunkBase64 === 'function' ||
      typeof window.KaGoNative?.getLocalMediaBaseUrl === 'function')
  );
}

export function hasNativeLocalMediaServer(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.KaGoNative?.getLocalMediaBaseUrl === 'function'
  );
}

export function getNativeLocalMediaBaseUrl(): string {
  if (!hasNativeLocalMediaServer()) return '';
  try {
    return (window.KaGoNative?.getLocalMediaBaseUrl?.() || '').trim();
  } catch {
    return '';
  }
}

export function getNativeLocalArtworkBaseUrl(): string {
  if (typeof window === 'undefined' || typeof window.KaGoNative?.getLocalArtworkBaseUrl !== 'function') {
    return '';
  }
  try {
    return (window.KaGoNative.getLocalArtworkBaseUrl() || '').trim();
  } catch {
    return '';
  }
}

export function resolveNativeLocalStreamUrl(localUri?: string): string | null {
  if (!localUri || !localUri.startsWith('content://')) return null;
  const base = getNativeLocalMediaBaseUrl();
  if (!base) return null;
  return `${base}?uri=${encodeURIComponent(localUri)}`;
}

export function resolveNativeLocalArtworkUrl(localUri?: string): string | null {
  if (!localUri || !localUri.startsWith('content://')) return null;
  const base = getNativeLocalArtworkBaseUrl();
  if (!base) return null;
  return `${base}?uri=${encodeURIComponent(localUri)}`;
}

export function getPersistedNativeFolderTrees(): string[] {
  if (typeof window === 'undefined' || typeof window.KaGoNative?.getPersistedFolderTreesJson !== 'function') {
    return [];
  }
  try {
    const raw = window.KaGoNative.getPersistedFolderTreesJson();
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((u): u is string => typeof u === 'string' && u.length > 0) : [];
  } catch {
    return [];
  }
}

export function hasNativeMediaDownloadBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.KaGoNative?.downloadMediaToCacheAsync === 'function' &&
    typeof window.KaGoNative?.readCachedDownloadChunkBase64 === 'function'
  );
}

export function hasNativePublicDownloadBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.KaGoNative?.saveMediaToPublicDownloadsAsync === 'function'
  );
}

export function hasNativePublicUploadBridge(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.KaGoNative?.beginCachedUpload === 'function' &&
    typeof window.KaGoNative?.appendCachedUploadChunkBase64 === 'function' &&
    typeof window.KaGoNative?.finalizeCachedUploadToPublicDownloadsWithMetaAsync === 'function'
  );
}

export function hasNativeSpeechDictation(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.KaGoNative?.startSpeechDictation === 'function'
  );
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return new Uint8Array(0);
  }
}

function decodeBase64Utf8(base64: string): string {
  const bytes = decodeBase64ToBytes(base64);
  if (bytes.length === 0) return '';
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

export function hasNativeHttpPostBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.KaGoNative?.fetchUrlPostAsync === 'function';
}

function awaitNativeHttpResponse(
  trigger: (requestId: string) => void,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; text: string } | null> {
  const requestId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  return new Promise((resolve) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('kago-native-http', onHttpEvent);
      window.clearTimeout(timer);
    };

    const onHttpEvent = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          requestId?: string;
          ok?: boolean;
          status?: number;
          bodyBase64?: string;
        }>
      )?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: Boolean(detail.ok),
        status: detail.status ?? 0,
        text: decodeBase64Utf8(detail.bodyBase64 || ''),
      });
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('kago-native-http', onHttpEvent);
      resolve(null);
    }, timeoutMs);

    window.addEventListener('kago-native-http', onHttpEvent);
    try {
      trigger(requestId);
    } catch {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(null);
      }
    }
  });
}

export function nativeFetchText(
  url: string,
  timeoutMs = 9500
): Promise<{ ok: boolean; status: number; text: string } | null> {
  if (typeof window === 'undefined' || typeof window.KaGoNative?.fetchUrlAsync !== 'function') {
    return Promise.resolve(null);
  }
  return awaitNativeHttpResponse(
    (requestId) => window.KaGoNative?.fetchUrlAsync?.(requestId, url),
    timeoutMs
  );
}

export function nativePostJson(
  url: string,
  body: unknown,
  timeoutMs = 9500
): Promise<{ ok: boolean; status: number; text: string } | null> {
  if (typeof window === 'undefined' || typeof window.KaGoNative?.fetchUrlPostAsync !== 'function') {
    return Promise.resolve(null);
  }
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  return awaitNativeHttpResponse(
    (requestId) => window.KaGoNative?.fetchUrlPostAsync?.(requestId, url, serialized),
    timeoutMs
  );
}

function awaitNativeFolderScan(
  trigger: (requestId: string) => void,
  timeoutMs = 180000,
  onBatch?: (payload: {
    rootFolder: string;
    treeUri: string;
    scanned: number;
    subfolderCount: number;
    files: NativeFolderFileEntry[];
  }) => void
): Promise<NativeFolderPickResult | null> {
  const requestId = `folder-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  return new Promise((resolve) => {
    let settled = false;
    const collectedBatchFiles: NativeFolderFileEntry[] = [];
    let batchStreamed = false;

    const cleanup = () => {
      window.removeEventListener('kago-native-folder', onFolderEvent);
      window.removeEventListener('kago-native-folder-batch', onBatchEvent);
      window.clearTimeout(timer);
    };

    const onBatchEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeFolderBatchPayload>)?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      const chunk = Array.isArray(detail.files) ? detail.files : [];
      batchStreamed = true;
      if (onBatch) {
        onBatch({
          rootFolder: detail.rootFolder || 'Picked Folder',
          treeUri: detail.treeUri || '',
          scanned: detail.scanned || chunk.length,
          subfolderCount: detail.subfolderCount || 0,
          files: chunk,
        });
      } else {
        collectedBatchFiles.push(...chunk);
      }
    };

    const onFolderEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeFolderPickResult & { requestId?: string }>)?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      settled = true;
      cleanup();
      const finalFiles = Array.isArray(detail.files) ? detail.files : [];
      const mergedFiles =
        batchStreamed && !onBatch && finalFiles.length === 0 ? collectedBatchFiles : finalFiles;
      resolve({
        ok: Boolean(detail.ok),
        cancelled: Boolean(detail.cancelled),
        rootFolder: detail.rootFolder || 'Picked Folder',
        treeUri: detail.treeUri || undefined,
        totalCount: detail.totalCount ?? (batchStreamed ? collectedBatchFiles.length : finalFiles.length),
        streamedBatches: Boolean(detail.streamedBatches || batchStreamed),
        subfolderCount: detail.subfolderCount ?? 0,
        files: mergedFiles,
        error: detail.error || undefined,
      });
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        cancelled: false,
        rootFolder: '',
        files: [],
        error: 'Folder scan timed out.',
      });
    }, timeoutMs);

    window.addEventListener('kago-native-folder-batch', onBatchEvent);
    window.addEventListener('kago-native-folder', onFolderEvent);
    try {
      trigger(requestId);
    } catch {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(null);
      }
    }
  });
}

export function pickNativeFolder(
  timeoutMs = 180000,
  onBatch?: (payload: {
    rootFolder: string;
    treeUri: string;
    scanned: number;
    subfolderCount: number;
    files: NativeFolderFileEntry[];
  }) => void
): Promise<NativeFolderPickResult | null> {
  if (!hasNativeFolderPicker()) {
    return Promise.resolve(null);
  }
  return awaitNativeFolderScan(
    (requestId) => window.KaGoNative?.pickFolderNative?.(requestId),
    timeoutMs,
    onBatch
  );
}

export function rescanNativeFolderTree(
  treeUri: string,
  timeoutMs = 180000,
  onBatch?: (payload: {
    rootFolder: string;
    treeUri: string;
    scanned: number;
    subfolderCount: number;
    files: NativeFolderFileEntry[];
  }) => void
): Promise<NativeFolderPickResult | null> {
  if (typeof window === 'undefined' || typeof window.KaGoNative?.rescanFolderTreeAsync !== 'function' || !treeUri) {
    return Promise.resolve(null);
  }
  return awaitNativeFolderScan(
    (requestId) => window.KaGoNative?.rescanFolderTreeAsync?.(requestId, treeUri),
    timeoutMs,
    onBatch
  );
}

export function readNativeDocumentBytes(uri: string, expectedSize = 0): Uint8Array | null {
  const reader = typeof window !== 'undefined' ? window.KaGoNative?.readDocumentChunkBase64 : undefined;
  if (typeof reader !== 'function') return null;

  const MAX_IMPORT_BYTES = 35 * 1024 * 1024;
  let chunkSize = 128 * 1024; // ~175KB Base64 (~350KB UTF-16), safely below 1MB Android Binder limit
  const limit = expectedSize > 0 ? Math.min(expectedSize, MAX_IMPORT_BYTES) : MAX_IMPORT_BYTES;

  const chunks: Uint8Array[] = [];
  let total = 0;
  let offset = 0;

  try {
    while (offset < limit) {
      const reqLen = Math.min(chunkSize, limit - offset);
      let b64 = '';
      try {
        b64 = reader(uri, offset, reqLen);
      } catch {
        if (chunkSize > 32 * 1024) {
          chunkSize = 32 * 1024;
          const retryLen = Math.min(chunkSize, limit - offset);
          try {
            b64 = reader(uri, offset, retryLen);
          } catch {
            return null;
          }
        } else {
          return null;
        }
      }
      if (!b64) break;
      const part = decodeBase64ToBytes(b64);
      if (part.length === 0) break;
      chunks.push(part);
      total += part.length;
      offset += part.length;
      if (part.length < Math.min(chunkSize, reqLen)) break;
    }

    if (total === 0) return null;
    const combined = new Uint8Array(total);
    let pos = 0;
    for (const part of chunks) {
      combined.set(part, pos);
      pos += part.length;
    }
    return combined;
  } catch {
    return null;
  }
}

export function downloadToCacheNative(
  url: string,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  timeoutMs = 180000
): Promise<{ ok: boolean; requestId: string; totalBytes: number; error?: string }> {
  if (!hasNativeMediaDownloadBridge()) {
    return Promise.resolve({
      ok: false,
      requestId: '',
      totalBytes: 0,
      error: 'Native media downloader unavailable.',
    });
  }

  const requestId = `dl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('kago-native-dl-progress', onProgressEvent);
      window.removeEventListener('kago-native-dl-done', onDoneEvent);
      window.clearTimeout(timer);
    };

    const onProgressEvent = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ requestId?: string; loadedBytes?: number; totalBytes?: number }>
      )?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      onProgress?.(detail.loadedBytes || 0, detail.totalBytes || 0);
    };

    const onDoneEvent = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          requestId?: string;
          ok?: boolean;
          totalBytes?: number;
          error?: string;
        }>
      )?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: Boolean(detail.ok),
        requestId,
        totalBytes: detail.totalBytes || 0,
        error: detail.error || undefined,
      });
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        window.KaGoNative?.clearCachedDownload?.(requestId);
      } catch {
        // Ignore
      }
      resolve({
        ok: false,
        requestId,
        totalBytes: 0,
        error: 'Native download timed out.',
      });
    }, timeoutMs);

    window.addEventListener('kago-native-dl-progress', onProgressEvent);
    window.addEventListener('kago-native-dl-done', onDoneEvent);
    try {
      window.KaGoNative?.downloadMediaToCacheAsync?.(requestId, url);
    } catch {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({
          ok: false,
          requestId,
          totalBytes: 0,
          error: 'Could not start native download.',
        });
      }
    }
  });
}

export function readCachedDownloadBytes(requestId: string, expectedSize: number): Uint8Array | null {
  const reader =
    typeof window !== 'undefined' ? window.KaGoNative?.readCachedDownloadChunkBase64 : undefined;
  const clearer = typeof window !== 'undefined' ? window.KaGoNative?.clearCachedDownload : undefined;
  if (typeof reader !== 'function' || !requestId) return null;

  const MAX_DOWNLOAD_BYTES = 120 * 1024 * 1024;
  let chunkSize = 128 * 1024;
  const limit = expectedSize > 0 ? Math.min(expectedSize, MAX_DOWNLOAD_BYTES) : MAX_DOWNLOAD_BYTES;
  const chunks: Uint8Array[] = [];
  let total = 0;
  let offset = 0;

  try {
    while (offset < limit) {
      const reqLen = Math.min(chunkSize, limit - offset);
      let b64 = '';
      try {
        b64 = reader(requestId, offset, reqLen);
      } catch {
        if (chunkSize > 32 * 1024) {
          chunkSize = 32 * 1024;
          try {
            b64 = reader(requestId, offset, Math.min(chunkSize, limit - offset));
          } catch {
            return null;
          }
        } else {
          return null;
        }
      }
      if (!b64) break;
      const part = decodeBase64ToBytes(b64);
      if (part.length === 0) break;
      chunks.push(part);
      total += part.length;
      offset += part.length;
      if (part.length < Math.min(chunkSize, reqLen)) break;
    }

    if (total === 0) return null;
    const combined = new Uint8Array(total);
    let pos = 0;
    for (const part of chunks) {
      combined.set(part, pos);
      pos += part.length;
    }
    return combined;
  } catch {
    return null;
  } finally {
    try {
      clearer?.(requestId);
    } catch {
      // Ignore
    }
  }
}

export function saveNativeMediaToPublicDownloads(params: {
  primaryUrl: string;
  secondaryAudioUrl?: string;
  fileName: string;
  mimeType: string;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  onProgress?: (loadedBytes: number, totalBytes: number) => void;
  timeoutMs?: number;
}): Promise<{ ok: boolean; totalBytes: number; error?: string }> {
  if (!hasNativePublicDownloadBridge()) {
    return Promise.resolve({
      ok: false,
      totalBytes: 0,
      error: 'Native Downloads bridge unavailable.',
    });
  }

  const requestId = `pub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const timeoutMs = params.timeoutMs ?? 240000;

  return new Promise((resolve) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('kago-native-dl-progress', onProgressEvent);
      window.removeEventListener('kago-native-dl-done', onDoneEvent);
      window.clearTimeout(timer);
    };

    const onProgressEvent = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ requestId?: string; loadedBytes?: number; totalBytes?: number }>
      )?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      params.onProgress?.(detail.loadedBytes || 0, detail.totalBytes || 0);
    };

    const onDoneEvent = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          requestId?: string;
          ok?: boolean;
          totalBytes?: number;
          error?: string;
        }>
      )?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: Boolean(detail.ok),
        totalBytes: detail.totalBytes || 0,
        error: detail.error || undefined,
      });
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: false,
        totalBytes: 0,
        error: 'Device download timed out.',
      });
    }, timeoutMs);

    window.addEventListener('kago-native-dl-progress', onProgressEvent);
    window.addEventListener('kago-native-dl-done', onDoneEvent);
    try {
      const bridge = window.KaGoNative;
      if (typeof bridge?.saveMediaToPublicDownloadsWithMetaAsync === 'function') {
        bridge.saveMediaToPublicDownloadsWithMetaAsync(
          requestId,
          params.primaryUrl,
          params.secondaryAudioUrl || '',
          params.fileName,
          params.mimeType,
          params.title || '',
          params.artist || '',
          params.album || '',
          params.artworkUrl || ''
        );
      } else {
        bridge?.saveMediaToPublicDownloadsAsync?.(
          requestId,
          params.primaryUrl,
          params.secondaryAudioUrl || '',
          params.fileName,
          params.mimeType
        );
      }
    } catch {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({
          ok: false,
          totalBytes: 0,
          error: 'Could not launch native download.',
        });
      }
    }
  });
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const step = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + step));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Streams in-memory converted bytes (e.g. genuine on-device LAME MP3) in 96 KB chunks
 * into Android's cache directory, then tags (ID3v2.3 / covr + thumbnail) and saves
 * directly to Downloads/kaGO.PIaY without hitting JNI Binder size limits.
 */
export function saveNativeBytesToPublicDownloads(params: {
  bytes: Uint8Array;
  fileName: string;
  mimeType: string;
  title?: string;
  artist?: string;
  album?: string;
  artworkUrl?: string;
  onProgress?: (loadedBytes: number, totalBytes: number) => void;
  timeoutMs?: number;
}): Promise<{ ok: boolean; totalBytes: number; error?: string }> {
  if (!hasNativePublicUploadBridge()) {
    return Promise.resolve({
      ok: false,
      totalBytes: 0,
      error: 'Native upload bridge unavailable.',
    });
  }

  const bridge = window.KaGoNative!;
  const requestId = `up-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const timeoutMs = params.timeoutMs ?? 120000;
  const totalBytes = params.bytes.byteLength;
  const CHUNK_SIZE = 96 * 1024;

  return new Promise((resolve) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('kago-native-dl-done', onDoneEvent);
      window.clearTimeout(timer);
    };

    const onDoneEvent = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          requestId?: string;
          ok?: boolean;
          totalBytes?: number;
          error?: string;
        }>
      )?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      settled = true;
      cleanup();
      resolve({
        ok: Boolean(detail.ok),
        totalBytes: detail.totalBytes || totalBytes,
        error: detail.error || undefined,
      });
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        bridge.cancelCachedUpload?.(requestId);
      } catch {
        // Ignore
      }
      resolve({
        ok: false,
        totalBytes: 0,
        error: 'Saving converted audio timed out.',
      });
    }, timeoutMs);

    window.addEventListener('kago-native-dl-done', onDoneEvent);

    try {
      const started = bridge.beginCachedUpload!(requestId);
      if (!started) {
        settled = true;
        cleanup();
        resolve({ ok: false, totalBytes: 0, error: 'Could not initialize native temp file.' });
        return;
      }

      for (let offset = 0; offset < totalBytes; offset += CHUNK_SIZE) {
        const chunk = params.bytes.subarray(offset, Math.min(totalBytes, offset + CHUNK_SIZE));
        const ok = bridge.appendCachedUploadChunkBase64!(requestId, encodeBytesToBase64(chunk));
        if (!ok) {
          try {
            bridge.cancelCachedUpload?.(requestId);
          } catch {
            // Ignore
          }
          settled = true;
          cleanup();
          resolve({ ok: false, totalBytes: 0, error: 'Failed writing converted audio chunk.' });
          return;
        }
        params.onProgress?.(Math.min(totalBytes, offset + chunk.byteLength), totalBytes);
      }

      bridge.finalizeCachedUploadToPublicDownloadsWithMetaAsync!(
        requestId,
        params.fileName,
        params.mimeType,
        params.title || '',
        params.artist || '',
        params.album || '',
        params.artworkUrl || ''
      );
    } catch {
      try {
        bridge.cancelCachedUpload?.(requestId);
      } catch {
        // Ignore
      }
      if (!settled) {
        settled = true;
        cleanup();
        resolve({ ok: false, totalBytes: 0, error: 'Unable to save converted file to Downloads.' });
      }
    }
  });
}

export function syncNativeNowPlaying(params: {
  title: string;
  artist: string;
  album: string;
  durationSeconds: number;
  currentTimeSeconds: number;
  isPlaying: boolean;
  artworkUrl?: string;
}): void {
  if (typeof window === 'undefined' || !window.KaGoNative) return;
  try {
    window.KaGoNative.updateNowPlaying(
      params.title || 'kaGO.PIaY',
      params.artist || 'Unknown Artist',
      params.album || 'kaGO.PIaY',
      Math.max(0, Math.round((params.durationSeconds || 0) * 1000)),
      Math.max(0, Math.round((params.currentTimeSeconds || 0) * 1000)),
      Boolean(params.isPlaying),
      params.artworkUrl && params.artworkUrl.startsWith('http') ? params.artworkUrl : ''
    );
  } catch {
    // Ignore bridge errors in browser environments
  }
}

export function requestNativeNotificationPermission(): void {
  if (typeof window === 'undefined' || !window.KaGoNative) return;
  try {
    window.KaGoNative.requestNotificationPermission();
  } catch {
    // Ignore
  }
}

export function setNativeVideoMode(active: boolean): void {
  if (typeof window === 'undefined' || !window.KaGoNative) return;
  try {
    window.KaGoNative.setVideoModeActive(active);
  } catch {
    // Ignore
  }
}

export function enterNativeAndroidPip(): boolean {
  if (typeof window === 'undefined' || !window.KaGoNative) return false;
  try {
    window.KaGoNative.enterPipMode();
    return true;
  } catch {
    return false;
  }
}

export function stopNativeMediaService(): void {
  if (typeof window === 'undefined' || !window.KaGoNative) return;
  try {
    window.KaGoNative.stopBackgroundService();
  } catch {
    // Ignore
  }
}

export function triggerNativeHaptic(style: string): boolean {
  if (typeof window === 'undefined' || typeof window.KaGoNative?.triggerHaptic !== 'function') {
    return false;
  }
  try {
    window.KaGoNative.triggerHaptic(style);
    return true;
  } catch {
    return false;
  }
}

export function subscribeNativeMediaActions(
  handler: (detail: NativeMediaActionDetail) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (ev: Event) => {
    const custom = ev as CustomEvent<NativeMediaActionDetail>;
    if (custom?.detail) {
      handler(custom.detail);
    }
  };
  window.addEventListener('kago-native-media', listener);
  return () => window.removeEventListener('kago-native-media', listener);
}

export function subscribeNativePipState(
  handler: (active: boolean) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (ev: Event) => {
    const custom = ev as CustomEvent<{ active?: boolean }>;
    handler(Boolean(custom?.detail?.active));
  };
  window.addEventListener('kago-native-pip', listener);
  return () => window.removeEventListener('kago-native-pip', listener);
}

export function subscribeNativeKeepalive(
  handler: (phase: string) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (ev: Event) => {
    const custom = ev as CustomEvent<{ phase?: string }>;
    handler(custom?.detail?.phase || 'native');
  };
  window.addEventListener('kago-native-keepalive', listener);
  return () => window.removeEventListener('kago-native-keepalive', listener);
}

export function startNativeSpeechDictation(requestId: string): boolean {
  if (!hasNativeSpeechDictation()) return false;
  try {
    window.KaGoNative?.startSpeechDictation?.(requestId);
    return true;
  } catch {
    return false;
  }
}

export function stopNativeSpeechDictation(discard = false): void {
  if (typeof window === 'undefined' || typeof window.KaGoNative?.stopSpeechDictation !== 'function') {
    return;
  }
  try {
    window.KaGoNative.stopSpeechDictation(discard);
  } catch {
    // Ignore
  }
}

export function subscribeNativeSpeechEvents(
  handler: (detail: NativeSpeechEvent) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (ev: Event) => {
    const custom = ev as CustomEvent<NativeSpeechEvent>;
    if (custom?.detail) {
      handler(custom.detail);
    }
  };
  window.addEventListener('kago-native-speech', listener);
  return () => window.removeEventListener('kago-native-speech', listener);
}


