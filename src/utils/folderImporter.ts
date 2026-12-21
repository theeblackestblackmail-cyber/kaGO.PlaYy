import type { Track } from '../types/audio';
import { readAudioFileTags } from './audioMetadata';
import { sanitizeFilename } from './filenameSanitizer';
import {
  getNativeLocalMediaBaseUrl,
  pickNativeFolder,
  readNativeDocumentBytes,
  rescanNativeFolderTree,
  type NativeFolderFileEntry,
} from './nativeMediaBridge';

export const AUDIO_FILE_RE = /\.(mp3|flac|wav|ogg|oga|m4a|m4b|aac|opus|webm|wma|aiff|amr|3gp|mp2)$/i;

export interface FolderScanProgress {
  scanned: number;
  found: number;
  currentFile: string;
  subfolderCount?: number;
}

export function isSupportedAudioFile(file: Pick<File, 'name' | 'type'>): boolean {
  return AUDIO_FILE_RE.test(file.name) || (file.type ? file.type.startsWith('audio/') : false);
}

export function createFileFromNativeEntry(entry: NativeFolderFileEntry): File | null {
  try {
    const bytes = readNativeDocumentBytes(entry.uri, entry.size);
    if (!bytes || bytes.length === 0) return null;
    const blobPart = new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
    return new File([blobPart], entry.name || 'audio-track.mp3', {
      type: entry.mimeType || 'audio/mpeg',
      lastModified: entry.lastModified || Date.now(),
    });
  } catch {
    return null;
  }
}

export function buildTrackFromNativeEntryReference(
  entry: NativeFolderFileEntry,
  fallbackRootFolder = 'Picked Folder'
): Track {
  const safeFolderPath = (entry.folderPath || fallbackRootFolder || 'Picked Folder')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim();
  const folderLabel =
    safeFolderPath.split('/').filter(Boolean).pop() || fallbackRootFolder || 'Picked Folder';
  const parsed = sanitizeFilename(entry.name || 'Audio Track', folderLabel);
  const trackNumMatch = (entry.name || '').match(/^\s*(\d{1,3})\s*[-._)\s]/);
  const parsedTrackNumber = trackNumMatch ? Number.parseInt(trackNumMatch[1], 10) : undefined;
  const stableKey = `${entry.name || 'track'}-${entry.size || 0}-${entry.lastModified || 0}`;
  return {
    id: `local-${stableKey}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
    title: parsed.title || entry.name.replace(/\.[^.]+$/, '') || 'Untitled Track',
    artist: parsed.artist || 'Unknown Artist',
    album: parsed.album || folderLabel,
    trackNumber: parsedTrackNumber && Number.isFinite(parsedTrackNumber) ? parsedTrackNumber : undefined,
    duration: entry.durationSec && entry.durationSec > 0 ? entry.durationSec : 0,
    source: 'local',
    folderPath: safeFolderPath || fallbackRootFolder || 'Picked Folder',
    localUri: entry.uri,
    fileSizeBytes: entry.size > 0 ? entry.size : undefined,
    addedAt: Date.now(),
  };
}

export function resolveFolderPathFromRelativePath(
  relativePath?: string,
  fallback = 'Picked Folder'
): string {
  if (!relativePath) return fallback;
  const segments = relativePath.split('/').filter(Boolean);
  if (segments.length <= 1) return fallback;
  return segments.slice(0, -1).join('/');
}

const GENERIC_FOLDER_LABELS = new Set([
  'Picked Songs',
  'Picked Folder',
  'Local Import',
  'Imported Files',
]);

export function mergeImportedTracks(
  existingTracks: Track[],
  incomingTracks: Track[]
): Track[] {
  if (incomingTracks.length === 0) return existingTracks;

  const incomingById = new Map<string, Track>();
  for (const t of incomingTracks) {
    incomingById.set(t.id, t);
  }

  const seenIds = new Set<string>();
  const updatedExisting = existingTracks.map((prev) => {
    seenIds.add(prev.id);
    const next = incomingById.get(prev.id);
    if (!next) return prev;
    const nextFolder = next.folderPath?.trim() || '';
    const prevFolder = prev.folderPath?.trim() || '';
    const shouldAdoptIncomingFolder =
      nextFolder.length > 0 &&
      (!prevFolder ||
        GENERIC_FOLDER_LABELS.has(prevFolder) ||
        !GENERIC_FOLDER_LABELS.has(nextFolder));
    return {
      ...prev,
      ...next,
      duration: next.duration > 0 ? next.duration : prev.duration,
      folderPath: shouldAdoptIncomingFolder ? nextFolder : prevFolder || 'Picked Folder',
    };
  });

  const brandNew = incomingTracks.filter((t) => !seenIds.has(t.id));
  return [...brandNew, ...updatedExisting];
}

export async function buildTracksFromFilePairs(
  filePairs: Array<{ file: File; folderPath: string }>,
  onProgress?: (progress: FolderScanProgress) => void
): Promise<Array<{ track: Track; file: File }>> {
  const audioPairs = filePairs.filter(({ file }) => isSupportedAudioFile(file));
  const importedEntries: Array<{ track: Track; file: File }> = [];

  for (let i = 0; i < audioPairs.length; i++) {
    const { file, folderPath } = audioPairs[i];
    onProgress?.({
      scanned: i + 1,
      found: audioPairs.length,
      currentFile: file.name,
    });

    const folderLabel = folderPath.split('/').filter(Boolean).pop() || 'Local Import';
    const meta = await readAudioFileTags(file, folderLabel);

    const track: Track = {
      id: `local-${file.name}-${file.size}-${file.lastModified}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      trackNumber: meta.trackNumber,
      duration: 180,
      source: 'local',
      folderPath: folderPath || 'Picked Folder',
      addedAt: Date.now(),
    };

    importedEntries.push({ track, file });
  }

  return importedEntries;
}

export interface NativeFolderImportOptions {
  onProgress?: (progress: FolderScanProgress) => void;
  onTrackReady?: (entry: { track: Track; file: File }) => Promise<void> | void;
  onTracksBatchReady?: (tracks: Track[]) => Promise<void> | void;
  rescanTreeUri?: string;
}

export interface NativeFolderImportResult {
  cancelled: boolean;
  error?: string;
  failedFiles: number;
  rootFolder?: string;
  treeUri?: string;
  subfolderCount?: number;
  zeroCopy?: boolean;
  entries: Array<{ track: Track; file: File }>;
  tracks: Track[];
}

export async function importFromNativeFolderPicker(
  onProgressOrOptions?: ((progress: FolderScanProgress) => void) | NativeFolderImportOptions
): Promise<NativeFolderImportResult> {
  const opts: NativeFolderImportOptions =
    typeof onProgressOrOptions === 'function'
      ? { onProgress: onProgressOrOptions }
      : onProgressOrOptions || {};

  const canZeroCopy = Boolean(getNativeLocalMediaBaseUrl());
  const importedTracks: Track[] = [];
  const pendingBatchPromises: Promise<void>[] = [];
  let streamedTotal = 0;

  const handleBatch = (payload: {
    rootFolder: string;
    treeUri: string;
    scanned: number;
    subfolderCount: number;
    files: NativeFolderFileEntry[];
  }) => {
    if (!canZeroCopy) return;
    const batchTracks: Track[] = [];
    for (const entry of payload.files) {
      if (!entry || !entry.uri || !entry.name) continue;
      const track = buildTrackFromNativeEntryReference(entry, payload.rootFolder);
      batchTracks.push(track);
      importedTracks.push(track);
    }
    streamedTotal += batchTracks.length;
    opts.onProgress?.({
      scanned: payload.scanned || streamedTotal,
      found: streamedTotal,
      currentFile: batchTracks[batchTracks.length - 1]?.title || payload.rootFolder,
      subfolderCount: payload.subfolderCount,
    });
    if (batchTracks.length > 0 && opts.onTracksBatchReady) {
      const p = Promise.resolve(opts.onTracksBatchReady(batchTracks)).catch(() => {});
      pendingBatchPromises.push(p);
    }
  };

  const res = opts.rescanTreeUri
    ? await rescanNativeFolderTree(opts.rescanTreeUri, 180000, canZeroCopy ? handleBatch : undefined)
    : await pickNativeFolder(180000, canZeroCopy ? handleBatch : undefined);

  if (!res) {
    return {
      cancelled: false,
      error: 'Native folder picker not available.',
      failedFiles: 0,
      entries: [],
      tracks: [],
    };
  }
  if (res.cancelled) {
    return { cancelled: true, failedFiles: 0, entries: [], tracks: [] };
  }
  if (!res.ok) {
    return {
      cancelled: false,
      error: res.error || 'Could not read selected folder.',
      failedFiles: 0,
      entries: [],
      tracks: [],
    };
  }

  // Zero-copy fast path: stream directly from Android SAF via loopback HTTP Range server (handles 3,000+ songs in ~1s)
  if (canZeroCopy) {
    if (res.files.length > 0) {
      const finalBatch: Track[] = [];
      for (const entry of res.files) {
        if (!entry || !entry.uri || !entry.name) continue;
        const track = buildTrackFromNativeEntryReference(entry, res.rootFolder);
        finalBatch.push(track);
        importedTracks.push(track);
      }
      opts.onProgress?.({
        scanned: importedTracks.length,
        found: importedTracks.length,
        currentFile: res.rootFolder || 'Folder scan complete',
        subfolderCount: res.subfolderCount,
      });
      if (finalBatch.length > 0 && opts.onTracksBatchReady) {
        pendingBatchPromises.push(Promise.resolve(opts.onTracksBatchReady(finalBatch)).catch(() => {}));
      }
    }
    if (pendingBatchPromises.length > 0) {
      await Promise.all(pendingBatchPromises);
    }
    return {
      cancelled: false,
      failedFiles: 0,
      rootFolder: res.rootFolder || 'Picked Folder',
      treeUri: res.treeUri,
      subfolderCount: res.subfolderCount ?? 0,
      zeroCopy: true,
      entries: [],
      tracks: importedTracks,
    };
  }

  // Legacy fallback path (older APKs without loopback server or unit test mocks)
  const total = res.files.length;
  const importedEntries: Array<{ track: Track; file: File }> = [];
  let failedFiles = 0;

  for (let i = 0; i < total; i++) {
    const entry = res.files[i];
    if (!entry || !entry.uri || !entry.name) {
      failedFiles++;
      continue;
    }

    opts.onProgress?.({
      scanned: i + 1,
      found: total,
      currentFile: entry.name,
    });

    await new Promise<void>((r) => setTimeout(r, 0));

    try {
      const file = createFileFromNativeEntry(entry);
      if (!file) {
        failedFiles++;
        continue;
      }

      const safeFolderPath = (entry.folderPath || res.rootFolder || 'Picked Folder').trim();
      const folderLabel =
        safeFolderPath.split('/').filter(Boolean).pop() || res.rootFolder || 'Picked Folder';
      const meta = await readAudioFileTags(file, folderLabel);

      const track: Track = {
        id: `local-${file.name}-${file.size}-${file.lastModified}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
        title: meta.title,
        artist: meta.artist,
        album: meta.album,
        trackNumber: meta.trackNumber,
        duration: entry.durationSec && entry.durationSec > 0 ? entry.durationSec : 180,
        source: 'local',
        folderPath: safeFolderPath,
        addedAt: Date.now(),
      };

      importedTracks.push(track);
      if (opts.onTrackReady) {
        await opts.onTrackReady({ track, file });
      } else {
        importedEntries.push({ track, file });
      }
    } catch {
      failedFiles++;
    }
  }

  if (total > 0 && importedTracks.length === 0) {
    return {
      cancelled: false,
      error: `Found ${total} ${total === 1 ? 'song' : 'songs'} in "${res.rootFolder || 'folder'}", but Android could not read their bytes. Try moving the files or re-picking the folder.`,
      failedFiles,
      rootFolder: res.rootFolder,
      entries: [],
      tracks: [],
    };
  }

  return {
    cancelled: false,
    failedFiles,
    rootFolder: res.rootFolder,
    treeUri: res.treeUri,
    subfolderCount: res.subfolderCount ?? 0,
    zeroCopy: false,
    entries: importedEntries,
    tracks: importedTracks,
  };
}

export interface FolderBrowserSubfolder {
  name: string;
  fullPath: string;
  songCount: number;
  subfolderCount: number;
  totalDurationSec: number;
}

export interface FolderBrowserModel {
  currentPath: string;
  currentName: string;
  breadcrumbs: Array<{ label: string; path: string }>;
  subfolders: FolderBrowserSubfolder[];
  directTracks: Track[];
  allSubtreeTracks: Track[];
  totalSubfolderCount: number;
  totalSongCount: number;
  totalDurationSec: number;
}

function normalizeFolderPath(raw?: string): string {
  return (raw || 'Imported Files')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .trim() || 'Imported Files';
}

export function formatFolderDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  if (safe === 0) return '';
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function buildFolderBrowserModel(
  tracks: Track[],
  currentPathRaw = '',
  searchQuery = ''
): FolderBrowserModel {
  const currentPath = currentPathRaw
    ? normalizeFolderPath(currentPathRaw)
    : '';
  const prefix = currentPath ? `${currentPath}/` : '';
  const q = searchQuery.trim().toLowerCase();

  const subfolderStats = new Map<
    string,
    { songCount: number; nestedDirs: Set<string>; totalDurationSec: number }
  >();
  const allNestedDirs = new Set<string>();
  const directTracks: Track[] = [];
  const allSubtreeTracks: Track[] = [];
  let totalDurationSec = 0;

  for (const track of tracks) {
    const path = normalizeFolderPath(track.folderPath);
    if (currentPath && path !== currentPath && !path.startsWith(prefix)) {
      continue;
    }
    allSubtreeTracks.push(track);
    const dur = track.duration > 0 && Number.isFinite(track.duration) ? track.duration : 0;
    totalDurationSec += dur;

    if (currentPath && path === currentPath) {
      directTracks.push(track);
      continue;
    }

    const remainder = currentPath ? path.slice(prefix.length) : path;
    const segments = remainder.split('/').filter(Boolean);
    if (segments.length === 0) {
      directTracks.push(track);
      continue;
    }

    const childName = segments[0];
    const childFullPath = currentPath ? `${currentPath}/${childName}` : childName;
    allNestedDirs.add(childFullPath);
    for (let i = 1; i < segments.length; i++) {
      allNestedDirs.add(`${childFullPath}/${segments.slice(1, i + 1).join('/')}`);
    }

    let bucket = subfolderStats.get(childName);
    if (!bucket) {
      bucket = { songCount: 0, nestedDirs: new Set<string>(), totalDurationSec: 0 };
      subfolderStats.set(childName, bucket);
    }
    bucket.songCount += 1;
    bucket.totalDurationSec += dur;
    if (segments.length > 1) {
      for (let i = 1; i < segments.length; i++) {
        bucket.nestedDirs.add(segments.slice(1, i + 1).join('/'));
      }
    }
  }

  let subfolders: FolderBrowserSubfolder[] = Array.from(subfolderStats.entries())
    .map(([name, info]) => ({
      name,
      fullPath: currentPath ? `${currentPath}/${name}` : name,
      songCount: info.songCount,
      subfolderCount: info.nestedDirs.size,
      totalDurationSec: info.totalDurationSec,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  let filteredDirectTracks = directTracks.sort((a, b) => {
    if (typeof a.trackNumber === 'number' && typeof b.trackNumber === 'number' && a.trackNumber !== b.trackNumber) {
      return a.trackNumber - b.trackNumber;
    }
    return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
  });

  if (q) {
    subfolders = subfolders.filter((f) => f.name.toLowerCase().includes(q));
    filteredDirectTracks = filteredDirectTracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q)
    );
  }

  const parts = currentPath ? currentPath.split('/').filter(Boolean) : [];
  const breadcrumbs: Array<{ label: string; path: string }> = parts.map((label, idx) => ({
    label,
    path: parts.slice(0, idx + 1).join('/'),
  }));

  return {
    currentPath,
    currentName: parts.length > 0 ? parts[parts.length - 1] : 'Folders',
    breadcrumbs,
    subfolders,
    directTracks: filteredDirectTracks,
    allSubtreeTracks,
    totalSubfolderCount: allNestedDirs.size,
    totalSongCount: allSubtreeTracks.length,
    totalDurationSec,
  };
}

