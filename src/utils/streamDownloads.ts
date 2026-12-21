import type { Track } from '../types/audio';
import { convertAudioBytesToMp3, normalizeMp3Bitrate } from './mp3Converter';
import {
  downloadToCacheNative,
  hasNativeHttpBridge,
  hasNativeHttpPostBridge,
  hasNativeMediaDownloadBridge,
  hasNativePublicDownloadBridge,
  hasNativePublicUploadBridge,
  nativeFetchText,
  nativePostJson,
  readCachedDownloadBytes,
  saveNativeBytesToPublicDownloads,
  saveNativeMediaToPublicDownloads,
} from './nativeMediaBridge';

export type DownloadFormatId =
  | 'm4a-128'
  | 'mp3-70'
  | 'mp3-128'
  | 'mp3-160'
  | 'mp3-320'
  | 'mp4-144p'
  | 'mp4-240p'
  | 'mp4-360p'
  | 'mp4-480p'
  | 'mp4-720p';

export interface DownloadFormatOption {
  id: DownloadFormatId;
  category: 'music' | 'video';
  title: string;
  subtitle: string;
  badge?: 'Low' | 'Slow';
  ext: 'm4a' | 'mp3' | 'mp4';
  mimeType: string;
  estimatedBitrateKbps: number;
  resolutionLabel?: string;
}

export const DEFAULT_LOCAL_DOWNLOAD_FORMAT: DownloadFormatId = 'mp3-160';

export const DOWNLOAD_FORMAT_OPTIONS: DownloadFormatOption[] = [
  {
    id: 'm4a-128',
    category: 'music',
    title: 'Fast',
    subtitle: 'M4A (128K), best for mobile play',
    ext: 'm4a',
    mimeType: 'audio/mp4',
    estimatedBitrateKbps: 128,
  },
  {
    id: 'mp3-70',
    category: 'music',
    title: 'Classic MP3 (70K)',
    subtitle: 'Supports Bluetooth speakers, phones, car stereos, smartwatches, etc',
    badge: 'Low',
    ext: 'mp3',
    mimeType: 'audio/mpeg',
    estimatedBitrateKbps: 70,
  },
  {
    id: 'mp3-128',
    category: 'music',
    title: 'Classic MP3 (128K)',
    subtitle: 'Supports Bluetooth speakers, phones, car stereos, smartwatches, etc',
    ext: 'mp3',
    mimeType: 'audio/mpeg',
    estimatedBitrateKbps: 128,
  },
  {
    id: 'mp3-160',
    category: 'music',
    title: 'Classic MP3',
    subtitle: 'MP3 (160K), support Bluetooth speaker, mobile phone, car, watch etc.',
    ext: 'mp3',
    mimeType: 'audio/mpeg',
    estimatedBitrateKbps: 160,
  },
  {
    id: 'mp3-320',
    category: 'music',
    title: 'Classic MP3 (320K)',
    subtitle: 'Supports Bluetooth speakers, phones, car stereos, smartwatches, etc',
    badge: 'Slow',
    ext: 'mp3',
    mimeType: 'audio/mpeg',
    estimatedBitrateKbps: 320,
  },
  {
    id: 'mp4-144p',
    category: 'video',
    title: 'Fast (144p)',
    subtitle: 'Poor video quality',
    badge: 'Low',
    ext: 'mp4',
    mimeType: 'video/mp4',
    estimatedBitrateKbps: 185,
    resolutionLabel: '144p',
  },
  {
    id: 'mp4-240p',
    category: 'video',
    title: 'Fast (240p)',
    subtitle: 'Low quality for quick play',
    ext: 'mp4',
    mimeType: 'video/mp4',
    estimatedBitrateKbps: 265,
    resolutionLabel: '240p',
  },
  {
    id: 'mp4-360p',
    category: 'video',
    title: 'Fast (360p)',
    subtitle: 'Normal quality for quick play',
    ext: 'mp4',
    mimeType: 'video/mp4',
    estimatedBitrateKbps: 420,
    resolutionLabel: '360p',
  },
  {
    id: 'mp4-480p',
    category: 'video',
    title: 'Fast (480p)',
    subtitle: 'Normal quality for quick play',
    ext: 'mp4',
    mimeType: 'video/mp4',
    estimatedBitrateKbps: 650,
    resolutionLabel: '480p',
  },
  {
    id: 'mp4-720p',
    category: 'video',
    title: 'High quality (720p)',
    subtitle: 'Clear view and quick play',
    ext: 'mp4',
    mimeType: 'video/mp4',
    estimatedBitrateKbps: 1150,
    resolutionLabel: '720p',
  },
];

export const DOWNLOAD_FORMAT_MAP: Record<DownloadFormatId, DownloadFormatOption> = Object.fromEntries(
  DOWNLOAD_FORMAT_OPTIONS.map((opt) => [opt.id, opt])
) as Record<DownloadFormatId, DownloadFormatOption>;

export interface DownloadProgressInfo {
  percent: number;
  loadedBytes: number;
  totalBytes?: number;
  label?: string;
}

export interface ResolvedDirectMedia {
  audioUrl?: string;
  mp4AudioUrl?: string;
  audioExt?: 'm4a' | 'webm' | 'mp3';
  audioContentLength?: number;
  muxed360Url?: string;
  muxed360Length?: number;
  videoStreams: Partial<Record<'144p' | '240p' | '360p' | '480p' | '720p', { url: string; contentLength: number }>>;
  durationSeconds?: number;
}

/**
 * Only streamed tracks (YouTube / Audius) expose the Download trigger.
 * Local device files and internal synth stems must never show it.
 */
export function isStreamDownloadableTrack(track?: Track | null): track is Track {
  if (!track) return false;
  if (track.source !== 'stream') return false;
  if (track.youtubePlaylistId || track.resultType === 'album' || track.resultType === 'playlist') {
    return false;
  }
  return Boolean(track.youtubeId || track.streamUrl);
}

export function isCollectionDownloadable(tracks: Track[]): boolean {
  return tracks.some((t) => isStreamDownloadableTrack(t));
}

export function isTrackSavedAsAppDownload(trackId: string, savedTracks: Track[]): boolean {
  return savedTracks.some((t) => t.id === trackId && Boolean(t.isAppDownload));
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '— MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 100) return `${mb.toFixed(0)} MB`;
  if (mb >= 10) return `${mb.toFixed(1)} MB`;
  return `${Math.max(0.1, mb).toFixed(1)} MB`;
}

export function estimateFormatSizeBytes(
  durationSeconds: number,
  option: DownloadFormatOption,
  exactSizes?: Partial<Record<DownloadFormatId, number>>
): number {
  const exact = exactSizes?.[option.id];
  if (typeof exact === 'number' && Number.isFinite(exact) && exact > 0) {
    return exact;
  }
  const safeDuration = Math.max(30, Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 210);
  // (kbps * 1000 / 8) * seconds
  return Math.round(((option.estimatedBitrateKbps * 1000) / 8) * safeDuration);
}

export function sanitizeDownloadFilename(
  title: string,
  artist: string,
  ext: string
): string {
  const cleanTitle = (title || 'Track')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cleanArtist = (artist || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = (cleanArtist ? `${cleanArtist} - ${cleanTitle}` : cleanTitle).slice(0, 110).trim() || 'kagoplay-audio';
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp3';
  return `${base}.${safeExt}`;
}

export interface AudioMirrorCandidate {
  title: string;
  artist: string;
  durationSec: number;
  streamUrl: string;
  provider: 'audius' | 'soundcloud' | 'direct';
}

const MIRROR_STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'in',
  'on',
  'to',
  'for',
  'by',
  'with',
  'feat',
  'ft',
  'featuring',
  'official',
  'audio',
  'video',
  'music',
  'lyric',
  'lyrics',
  'hd',
  'hq',
  '4k',
  'visualizer',
  'version',
  'topic',
  'explicit',
  'clean',
  'deluxe',
  'remaster',
  'remastered',
  'single',
  'bonus',
  'expanded',
  'edition',
  'radio',
  'full',
  'original',
  'mono',
  'stereo',
]);

const MIRROR_VARIANT_TOKENS = [
  'remix',
  'edit',
  'bootleg',
  'flip',
  'rework',
  'vip',
  'mashup',
  'mash up',
  'cover',
  'karaoke',
  'instrumental',
  'parody',
  'slowed',
  'reverb',
  'reverbed',
  'nightcore',
  'sped up',
  'speed up',
  '8d',
  'tribute',
  'teaser',
  'snippet',
  'ringtone',
  'amapiano',
  'vinahouse',
  'house',
  'drill',
  'dubstep',
  'dub',
  'club',
  'tiktok',
  'intense',
  'loop',
  'cut',
  'clip',
  'preview',
  'sample',
  'remake',
  'acoustic',
  'live',
  'demo',
  'unreleased',
  'acapella',
  'a cappella',
  'bass boosted',
  'mix',
];

const MIRROR_VARIANT_REGEXES = MIRROR_VARIANT_TOKENS.map((variant) => ({
  variant,
  regex: new RegExp(`\\b${variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\b`, 'i'),
}));

function stripBenignEditPhrases(input: string): string {
  return (input || '')
    .replace(/\bradio\s+edit\b/gi, ' ')
    .replace(/\bclean\s+edit\b/gi, ' ')
    .replace(/\bexplicit\s+edit\b/gi, ' ')
    .replace(/\balbum\s+edit\b/gi, ' ')
    .replace(/\bvideo\s+edit\b/gi, ' ');
}

function extractSignificantTokens(input: string): string[] {
  return stripBenignEditPhrases(input)
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !MIRROR_STOP_WORDS.has(w));
}

export function resolveTrackArtworkUrl(track: Track): string {
  const raw = (track.artworkUrl || '').trim();
  if (raw.startsWith('https://')) {
    return raw;
  }
  if (track.youtubeId && /^[a-zA-Z0-9_-]{6,20}$/.test(track.youtubeId)) {
    return `https://i.ytimg.com/vi/${track.youtubeId}/hqdefault.jpg`;
  }
  return '';
}

export function rankVerifiedAudioMirrorCandidates(
  candidates: AudioMirrorCandidate[],
  targetTitle: string,
  targetArtist: string,
  expectedDurationSec?: number
): AudioMirrorCandidate[] {
  const titleTokens = extractSignificantTokens(targetTitle);
  const artistTokens = extractSignificantTokens(targetArtist);
  if (titleTokens.length === 0) return [];

  const targetLower = stripBenignEditPhrases(`${targetTitle} ${targetArtist}`).toLowerCase();
  const safeExpectedDur =
    expectedDurationSec && Number.isFinite(expectedDurationSec) && expectedDurationSec >= 45
      ? expectedDurationSec
      : 0;

  const titleTokenSet = new Set(titleTokens);
  const artistTokenSet = new Set(artistTokens);
  // Single-word titles (e.g. "Blow") must not allow unrelated extra words ("Blow my cup", "Blow me Kisses")
  const maxExtraTitleTokens = titleTokens.length <= 1 ? 0 : titleTokens.length <= 2 ? 1 : 2;

  const ranked: Array<{ candidate: AudioMirrorCandidate; score: number }> = [];

  for (const cand of candidates) {
    if (!cand.streamUrl || !cand.title) continue;
    if (!Number.isFinite(cand.durationSec)) continue;

    if (safeExpectedDur > 0) {
      if (cand.durationSec < 45) continue;
      // Strict ±12% tolerance (minimum 12s) so 60s edits/clips can never impersonate full songs
      const tolerance = Math.max(12, Math.round(safeExpectedDur * 0.12));
      if (Math.abs(cand.durationSec - safeExpectedDur) > tolerance) {
        continue;
      }
    } else if (cand.durationSec < 90) {
      // Without a known expected duration, reject short clips/edits under 90s
      continue;
    }

    const candLower = stripBenignEditPhrases(`${cand.title} ${cand.artist}`).toLowerCase();
    // Skip remixes / edits / bootlegs / flips / covers / instrumentals / slowed / genre flips unless requested
    const blockedVariant = MIRROR_VARIANT_REGEXES.some(
      ({ regex }) => regex.test(candLower) && !regex.test(targetLower)
    );
    if (blockedVariant) continue;

    const candTokens = new Set(extractSignificantTokens(`${cand.title} ${cand.artist}`));
    const matchedTitleCount = titleTokens.filter((t) => candTokens.has(t)).length;
    const minRequiredTitleMatches = titleTokens.length <= 2 ? titleTokens.length : Math.ceil(titleTokens.length * 0.65);
    if (matchedTitleCount < minRequiredTitleMatches) continue;

    const matchedArtistCount = artistTokens.filter((t) => candTokens.has(t)).length;
    // Always require artist agreement when the target artist is known (prevents "TRIPP97 - [DELUXE] blow my cup" matching "Wakadinali - Blow Deluxe")
    if (artistTokens.length > 0 && matchedArtistCount === 0) continue;

    const candTitleTokens = extractSignificantTokens(cand.title).filter(
      (t) => !artistTokenSet.has(t)
    );
    const extraTitleTokens = candTitleTokens.filter((t) => !titleTokenSet.has(t));
    if (extraTitleTokens.length > maxExtraTitleTokens) continue;

    let score = matchedTitleCount * 30 + matchedArtistCount * 22 + 20;
    score -= extraTitleTokens.length * 14;
    if (cand.provider === 'audius') score += 8;
    if (safeExpectedDur > 0) {
      const diff = Math.abs(cand.durationSec - safeExpectedDur);
      score += Math.max(0, 30 - diff * 1.5);
    }

    ranked.push({ candidate: cand, score });
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked.map((entry) => entry.candidate);
}

/**
 * Stricter gate used before allowing a third-party MP3 mirror to supersede
 * the real YouTube audio stream on standalone devices without ffmpeg.
 */
export function isExactAudioMirrorMatch(
  candidate: AudioMirrorCandidate,
  targetTitle: string,
  targetArtist: string,
  expectedDurationSec?: number
): boolean {
  const titleTokens = extractSignificantTokens(targetTitle);
  const artistTokens = extractSignificantTokens(targetArtist);
  if (titleTokens.length === 0) return false;
  if (!expectedDurationSec || !Number.isFinite(expectedDurationSec) || expectedDurationSec < 45) {
    return false;
  }

  const strictDurTolerance = Math.max(6, Math.round(expectedDurationSec * 0.04));
  if (Math.abs(candidate.durationSec - expectedDurationSec) > strictDurTolerance) {
    return false;
  }

  const titleTokenSet = new Set(titleTokens);
  const artistTokenSet = new Set(artistTokens);
  const candTitleAndArtistTokens = new Set(
    extractSignificantTokens(`${candidate.title} ${candidate.artist}`)
  );

  // Every significant title token must match
  if (!titleTokens.every((t) => candTitleAndArtistTokens.has(t))) return false;
  // Every significant artist token must match when artist is known
  if (artistTokens.length > 0 && !artistTokens.every((t) => candTitleAndArtistTokens.has(t))) {
    return false;
  }
  // Zero unrelated words allowed in candidate title beyond target title & artist
  const candTitleExtra = extractSignificantTokens(candidate.title).filter(
    (t) => !artistTokenSet.has(t) && !titleTokenSet.has(t)
  );
  if (candTitleExtra.length > 0) return false;

  const targetLower = stripBenignEditPhrases(`${targetTitle} ${targetArtist}`).toLowerCase();
  const candLower = stripBenignEditPhrases(`${candidate.title} ${candidate.artist}`).toLowerCase();
  const blockedVariant = MIRROR_VARIANT_REGEXES.some(
    ({ regex }) => regex.test(candLower) && !regex.test(targetLower)
  );
  return !blockedVariant;
}

export function pickVerifiedAudioMirrorCandidate(
  candidates: AudioMirrorCandidate[],
  targetTitle: string,
  targetArtist: string,
  expectedDurationSec?: number
): AudioMirrorCandidate | null {
  const ranked = rankVerifiedAudioMirrorCandidates(
    candidates,
    targetTitle,
    targetArtist,
    expectedDurationSec
  );
  return ranked[0] ?? null;
}

class HtmlResponseFallbackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HtmlResponseFallbackError';
  }
}

function parseDirectYouTubePlayerJson(
  rawJson: string,
  fallbackDuration: number
): ResolvedDirectMedia | null {
  const data = JSON.parse(rawJson) as {
    streamingData?: {
      formats?: Array<{ itag?: number; url?: string; contentLength?: string; mimeType?: string }>;
      adaptiveFormats?: Array<{
        itag?: number;
        url?: string;
        contentLength?: string;
        mimeType?: string;
        bitrate?: number;
        qualityLabel?: string;
      }>;
    };
    videoDetails?: { lengthSeconds?: string };
  };

  const streaming = data.streamingData;
  if (!streaming) return null;

  const adaptive = Array.isArray(streaming.adaptiveFormats) ? streaming.adaptiveFormats : [];
  const formats = Array.isArray(streaming.formats) ? streaming.formats : [];

  const m4a140 = adaptive.find((f) => f.itag === 140 && f.url);
  const anyMp4Audio = adaptive.find((f) => (f.mimeType || '').includes('audio/mp4') && f.url);
  const anyAudio = adaptive.find((f) => (f.mimeType || '').startsWith('audio/') && f.url);
  const pickedAudio = m4a140 || anyMp4Audio || anyAudio;
  const pickedMp4Audio = m4a140 || anyMp4Audio;
  const muxed18 = formats.find((f) => f.itag === 18 && f.url);

  if (!pickedAudio?.url && !muxed18?.url) return null;

  const videoStreams: ResolvedDirectMedia['videoStreams'] = {};
  const desiredVideoItags: Array<{
    res: '144p' | '240p' | '360p' | '480p' | '720p';
    itags: number[];
  }> = [
    { res: '144p', itags: [160, 394] },
    { res: '240p', itags: [133, 395] },
    { res: '360p', itags: [134, 396] },
    { res: '480p', itags: [135, 397] },
    { res: '720p', itags: [136, 298, 398] },
  ];

  const isMuxerSafeMp4Video = (mime?: string) => {
    const m = (mime || '').toLowerCase();
    return m.includes('video/mp4') && !m.includes('av01');
  };

  for (const target of desiredVideoItags) {
    // Strictly prefer H.264/AVC1 (universal across all Android MediaMuxer API 24+ devices)
    const match =
      adaptive.find((f) => f.itag === target.itags[0] && f.url) ||
      adaptive.find((f) => target.itags[1] && f.itag === target.itags[1] && f.url && isMuxerSafeMp4Video(f.mimeType)) ||
      adaptive.find(
        (f) =>
          (f.mimeType || '').toLowerCase().includes('video/mp4') &&
          (f.mimeType || '').toLowerCase().includes('avc1') &&
          (f.qualityLabel || '').startsWith(target.res) &&
          f.url
      ) ||
      adaptive.find(
        (f) =>
          isMuxerSafeMp4Video(f.mimeType) &&
          (f.qualityLabel || '').startsWith(target.res) &&
          f.url
      );
    if (match?.url) {
      videoStreams[target.res] = {
        url: match.url,
        contentLength: Number(match.contentLength || 0) || 0,
      };
    }
  }

  const parsedDuration = Number(data.videoDetails?.lengthSeconds || 0) || fallbackDuration || 180;
  const audioMime = pickedAudio?.mimeType || '';
  return {
    audioUrl: pickedAudio?.url || muxed18?.url,
    mp4AudioUrl: pickedMp4Audio?.url,
    audioExt: audioMime.includes('webm') ? 'webm' : 'm4a',
    audioContentLength: Number(pickedAudio?.contentLength || 0) || 0,
    muxed360Url: muxed18?.url,
    muxed360Length: Number(muxed18?.contentLength || 0) || 0,
    videoStreams,
    durationSeconds: parsedDuration,
  };
}

export async function resolveAllTrackDirectMediaCandidatesNative(
  track: Track,
  options?: { stopOnFirst?: boolean }
): Promise<ResolvedDirectMedia[]> {
  if (!track.youtubeId) {
    if (track.streamUrl) {
      return [
        {
          audioUrl: track.streamUrl,
          audioExt: 'mp3',
          videoStreams: {},
          durationSeconds: track.duration || 180,
        },
      ];
    }
    return [];
  }

  if (!hasNativeHttpPostBridge()) return [];

  const nativeClients = [
    {
      clientName: 'IOS',
      clientVersion: '20.10.4',
      deviceMake: 'Apple',
      deviceModel: 'iPhone16,2',
      osName: 'iPhone',
      osVersion: '18.3.2.22D82',
      hl: 'en',
      gl: 'US',
    },
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.61.48',
      deviceMake: 'Oculus',
      deviceModel: 'Quest 3',
      androidSdkVersion: 32,
      osName: 'Android',
      osVersion: '12L',
      hl: 'en',
      gl: 'US',
    },
    {
      clientName: 'ANDROID_VR',
      clientVersion: '1.60.19',
      androidSdkVersion: 32,
      hl: 'en',
      gl: 'US',
    },
    {
      clientName: 'ANDROID',
      clientVersion: '20.10.38',
      androidSdkVersion: 34,
      osName: 'Android',
      osVersion: '14',
      hl: 'en',
      gl: 'US',
    },
    {
      clientName: 'ANDROID_CREATOR',
      clientVersion: '24.44.100',
      androidSdkVersion: 34,
      hl: 'en',
      gl: 'US',
    },
    {
      clientName: 'TVHTML5',
      clientVersion: '7.20250218.10.00',
      hl: 'en',
      gl: 'US',
    },
    {
      clientName: 'MWEB',
      clientVersion: '2.20250218.01.00',
      hl: 'en',
      gl: 'US',
    },
  ];

  const results: ResolvedDirectMedia[] = [];
  const seenPrimaryKeys = new Set<string>();

  for (const client of nativeClients) {
    try {
      const res = await nativePostJson(
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        {
          videoId: track.youtubeId,
          context: { client },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        10000
      );

      if (!res?.ok || !res.text) continue;
      const parsed = parseDirectYouTubePlayerJson(res.text, track.duration || 180);
      if (!parsed) continue;
      const key = `${parsed.audioUrl || ''}|${parsed.muxed360Url || ''}`;
      if (!seenPrimaryKeys.has(key)) {
        seenPrimaryKeys.add(key);
        results.push(parsed);
        if (options?.stopOnFirst) break;
      }
    } catch {
      // Try next Innertube client profile
    }
  }

  return results;
}

export async function resolveTrackDirectMediaNative(
  track: Track
): Promise<ResolvedDirectMedia | null> {
  const all = await resolveAllTrackDirectMediaCandidatesNative(track, { stopOnFirst: true });
  return all[0] ?? null;
}

function collectUniqueAudioCandidates(
  resolvedList: ResolvedDirectMedia[]
): Array<{ url: string; ext: 'm4a' | 'webm' | 'mp3'; isMuxedFallback: boolean }> {
  const adaptiveList: Array<{ url: string; ext: 'm4a' | 'webm' | 'mp3'; isMuxedFallback: boolean }> = [];
  const muxedList: Array<{ url: string; ext: 'm4a' | 'webm' | 'mp3'; isMuxedFallback: boolean }> = [];
  const seenUrls = new Set<string>();

  for (const resolved of resolvedList) {
    if (resolved.audioUrl && !seenUrls.has(resolved.audioUrl)) {
      seenUrls.add(resolved.audioUrl);
      const isMuxedOnly = resolved.muxed360Url === resolved.audioUrl;
      const ext = resolved.audioExt === 'webm' ? 'webm' : resolved.audioExt === 'mp3' ? 'mp3' : 'm4a';
      if (isMuxedOnly) {
        muxedList.push({ url: resolved.audioUrl, ext, isMuxedFallback: true });
      } else {
        adaptiveList.push({ url: resolved.audioUrl, ext, isMuxedFallback: false });
      }
    }
  }

  for (const resolved of resolvedList) {
    if (resolved.muxed360Url && !seenUrls.has(resolved.muxed360Url)) {
      seenUrls.add(resolved.muxed360Url);
      muxedList.push({ url: resolved.muxed360Url, ext: 'm4a', isMuxedFallback: true });
    }
  }

  return [...adaptiveList, ...muxedList];
}

export interface SoundCloudRawCollectionItem {
  title?: string;
  duration?: number;
  full_duration?: number;
  policy?: string;
  streamable?: boolean;
  track_authorization?: string;
  user?: { username?: string };
  media?: {
    transcodings?: Array<{
      url?: string;
      preset?: string;
      snipped?: boolean;
      format?: { protocol?: string; mime_type?: string };
    }>;
  };
}

export interface ParsedSoundCloudCandidate extends AudioMirrorCandidate {
  transcodings: Array<{ url: string; protocol: string; mimeType: string }>;
  trackAuth?: string;
}

export function parseSoundCloudMirrorCandidates(
  collection: SoundCloudRawCollectionItem[] | undefined | null,
  preferredExt: 'mp3' | 'm4a' = 'mp3'
): ParsedSoundCloudCandidate[] {
  if (!Array.isArray(collection)) return [];
  const results: ParsedSoundCloudCandidate[] = [];

  for (const item of collection) {
    if (
      !item?.title ||
      item.streamable === false ||
      item.policy === 'SNIP' ||
      item.policy === 'BLOCK'
    ) {
      continue;
    }
    const rawDurMs = item.duration || 0;
    const fullDurMs = item.full_duration || 0;
    // Reject snipped/partial uploads where playable duration is noticeably shorter than full_duration
    if (fullDurMs > 0 && rawDurMs > 0 && rawDurMs < fullDurMs * 0.9) {
      continue;
    }
    const durSec = Math.round(rawDurMs / 1000);
    if (durSec < 45) continue;

    const validTrans = (item.media?.transcodings || []).filter((t) => {
      if (!t?.url || t.snipped) return false;
      const proto = (t.format?.protocol || '').toLowerCase();
      if (proto.includes('encrypted')) return false;
      return proto === 'progressive' || proto === 'hls';
    });
    if (validTrans.length === 0) continue;

    const sorted = [...validTrans].sort((a, b) => {
      const rank = (t: (typeof validTrans)[number]) => {
        const proto = (t.format?.protocol || '').toLowerCase();
        const mime = (t.format?.mime_type || '').toLowerCase();
        const isProg = proto === 'progressive';
        const isHls = proto === 'hls';
        const isMpeg = mime.includes('mpeg') && !mime.includes('mpegurl');
        const isMp4 = mime.includes('mp4');

        if (preferredExt === 'm4a') {
          if (isProg && isMp4) return 0;
          if (isHls && isMp4) return 1;
          if (isProg && isMpeg) return 2;
          if (isHls && isMpeg) return 3;
          return 4;
        }
        // preferredExt === 'mp3': strictly prefer real MP3 streams before falling back to M4A/AAC
        if (isProg && isMpeg) return 0;
        if (isHls && isMpeg) return 1;
        if (isProg) return 2;
        if (isHls && isMp4) return 3;
        return 4;
      };
      return rank(a) - rank(b);
    });

    const transcodings = sorted
      .filter((t): t is typeof t & { url: string } => Boolean(t.url))
      .map((t) => ({
        url: t.url,
        protocol: (t.format?.protocol || '').toLowerCase(),
        mimeType: (t.format?.mime_type || '').toLowerCase(),
      }));

    if (transcodings.length === 0) continue;

    results.push({
      title: item.title,
      artist: item.user?.username || '',
      durationSec: durSec,
      streamUrl: transcodings[0].url,
      transcodings,
      trackAuth: item.track_authorization,
      provider: 'soundcloud',
    });
  }

  return results;
}

let cachedScClientId: { id: string; expiresAt: number } | null = null;

async function getNativeSoundCloudClientId(): Promise<string | null> {
  if (cachedScClientId && cachedScClientId.expiresAt > Date.now()) {
    return cachedScClientId.id;
  }
  if (!hasNativeHttpBridge()) return null;

  try {
    const discover = await nativeFetchText('https://soundcloud.com/discover', 8500);
    if (!discover?.ok || !discover.text) return null;
    const matches = discover.text.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g) || [];
    const scriptUrls = Array.from(new Set(matches)).slice(-8).reverse();
    for (const scriptUrl of scriptUrls) {
      const jsRes = await nativeFetchText(scriptUrl, 8500);
      if (!jsRes?.ok || !jsRes.text) continue;
      const clientMatch = jsRes.text.match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{32})["']/);
      if (clientMatch?.[1]) {
        cachedScClientId = {
          id: clientMatch[1],
          expiresAt: Date.now() + 30 * 60 * 1000,
        };
        return clientMatch[1];
      }
    }
  } catch {
    // Ignore SoundCloud client ID lookup errors
  }
  return null;
}

async function resolveNativeSoundCloudMirror(
  track: Track,
  preferredExt: 'mp3' | 'm4a' = 'mp3',
  options?: { exactOnly?: boolean }
): Promise<{ audioUrl: string; audioExt: 'm4a' | 'mp3'; isHls: boolean } | null> {
  if (!hasNativeHttpBridge()) return null;
  const cleanTitle = (track.title || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanArtist = (track.artist || '').replace(/\s*-\s*Topic$/i, '').trim();
  const baseQuery = [cleanArtist, cleanTitle].filter(Boolean).join(' ').trim() || track.title || '';
  if (!baseQuery) return null;

  const clientId = await getNativeSoundCloudClientId();
  if (!clientId) return null;

  const searchQueries = [baseQuery];
  if (cleanTitle && cleanArtist && cleanTitle.toLowerCase() !== baseQuery.toLowerCase()) {
    searchQueries.push(`${cleanTitle} ${cleanArtist} audio`);
  }

  let fallbackNonPreferred: { audioUrl: string; audioExt: 'm4a' | 'mp3'; isHls: boolean } | null = null;

  for (const query of searchQueries) {
    try {
      const searchUrl = `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(
        query
      )}&client_id=${encodeURIComponent(clientId)}&limit=25`;
      const scRes = await nativeFetchText(searchUrl, 8500);
      if (!scRes?.ok || !scRes.text) continue;
      const scJson = JSON.parse(scRes.text) as { collection?: SoundCloudRawCollectionItem[] };
      const parsedCandidates = parseSoundCloudMirrorCandidates(scJson.collection, preferredExt);
      const ranked = rankVerifiedAudioMirrorCandidates(
        parsedCandidates,
        cleanTitle || track.title,
        cleanArtist,
        track.duration
      ) as ParsedSoundCloudCandidate[];

      const filteredRanked = options?.exactOnly
        ? ranked.filter((cand) =>
            isExactAudioMirrorMatch(cand, cleanTitle || track.title, cleanArtist, track.duration)
          )
        : ranked;

      for (const candidate of filteredRanked.slice(0, 6)) {
        for (const trans of candidate.transcodings.slice(0, 4)) {
          try {
            const qs = new URLSearchParams({ client_id: clientId });
            if (candidate.trackAuth) qs.set('track_authorization', candidate.trackAuth);
            const sep = trans.url.includes('?') ? '&' : '?';
            const resolveRes = await nativeFetchText(`${trans.url}${sep}${qs.toString()}`, 7000);
            if (!resolveRes?.ok || !resolveRes.text) continue;
            const resolvedJson = JSON.parse(resolveRes.text) as { url?: string };
            const finalUrl = resolvedJson.url || '';
            if (
              finalUrl.startsWith('https://') &&
              !finalUrl.toLowerCase().includes('encrypted')
            ) {
              const isMp4 = trans.mimeType.includes('mp4') || finalUrl.includes('aac_');
              const audioExt: 'm4a' | 'mp3' = isMp4 ? 'm4a' : 'mp3';
              const found = {
                audioUrl: finalUrl,
                audioExt,
                isHls: trans.protocol === 'hls' || finalUrl.includes('.m3u8'),
              };
              if (audioExt === preferredExt) {
                return found;
              }
              if (!fallbackNonPreferred && !options?.exactOnly) {
                fallbackNonPreferred = found;
              }
            }
          } catch {
            // Try next transcoding
          }
        }
      }
    } catch {
      // Try next query
    }
  }

  return fallbackNonPreferred;
}

let cachedServerProbe: { available: boolean; expiresAt: number } | null = null;

async function probeServerApiAvailable(): Promise<boolean> {
  if (typeof window === 'undefined') return true;
  const isCapacitorHost =
    (hasNativeMediaDownloadBridge() || hasNativePublicDownloadBridge()) &&
    (window.location.protocol === 'capacitor:' || window.location.hostname === 'localhost');
  if (!isCapacitorHost) {
    return true;
  }
  if (cachedServerProbe && cachedServerProbe.expiresAt > Date.now()) {
    return cachedServerProbe.available;
  }
  try {
    const probe = await fetch('/api/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(1800),
    });
    const ok = Boolean(
      probe.ok && (probe.headers.get('content-type') || '').includes('application/json')
    );
    cachedServerProbe = { available: ok, expiresAt: Date.now() + 25_000 };
    return ok;
  } catch {
    cachedServerProbe = { available: false, expiresAt: Date.now() + 25_000 };
    return false;
  }
}

export async function fetchStreamFormatSizes(
  track: Track
): Promise<{
  sizes: Partial<Record<DownloadFormatId, number>>;
  durationSeconds: number;
}> {
  const durationSeconds = Math.max(10, track.duration || 210);
  if (!isStreamDownloadableTrack(track)) {
    return { sizes: {}, durationSeconds };
  }

  try {
    const params = new URLSearchParams();
    if (track.youtubeId) params.set('youtubeId', track.youtubeId);
    if (track.streamUrl) params.set('streamUrl', track.streamUrl);
    params.set('duration', String(Math.round(durationSeconds)));

    const res = await fetch(`/api/stream/formats?${params.toString()}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) {
      const data = (await res.json()) as {
        sizes?: Partial<Record<DownloadFormatId, number>>;
        durationSeconds?: number;
      };
      if (data.sizes) {
        return {
          sizes: data.sizes,
          durationSeconds: data.durationSeconds || durationSeconds,
        };
      }
    }
  } catch {
    // Fall back to native / duration estimation below
  }

  const nativeResolved = await resolveTrackDirectMediaNative(track);
  if (nativeResolved) {
    const dur = nativeResolved.durationSeconds || durationSeconds;
    const sizes: Partial<Record<DownloadFormatId, number>> = {};
    const audioBytes = nativeResolved.audioContentLength || 0;
    for (const opt of DOWNLOAD_FORMAT_OPTIONS) {
      if (opt.id === 'm4a-128' && audioBytes > 0) {
        sizes[opt.id] = audioBytes;
      } else if (opt.category === 'video' && opt.resolutionLabel) {
        const resKey = opt.resolutionLabel as '144p' | '240p' | '360p' | '480p' | '720p';
        const vInfo = nativeResolved.videoStreams[resKey];
        if (vInfo?.contentLength && audioBytes > 0) {
          sizes[opt.id] = vInfo.contentLength + audioBytes;
        } else if (opt.id === 'mp4-360p' && nativeResolved.muxed360Length) {
          sizes[opt.id] = nativeResolved.muxed360Length;
        } else {
          sizes[opt.id] = estimateFormatSizeBytes(dur, opt);
        }
      } else {
        sizes[opt.id] = estimateFormatSizeBytes(dur, opt);
      }
    }
    return { sizes, durationSeconds: dur };
  }

  const fallbackSizes: Partial<Record<DownloadFormatId, number>> = {};
  for (const opt of DOWNLOAD_FORMAT_OPTIONS) {
    fallbackSizes[opt.id] = estimateFormatSizeBytes(durationSeconds, opt);
  }
  return { sizes: fallbackSizes, durationSeconds };
}

async function fetchBlobWithProgress(
  url: string,
  fallbackMime: string,
  onProgress?: (info: DownloadProgressInfo) => void
): Promise<Blob> {
  const res = await fetch(url, {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const contentType = (res.headers.get('content-type') || fallbackMime).toLowerCase();

  if (!res.ok) {
    const rawBody = await res.text().catch(() => '');
    if (contentType.includes('application/json') || rawBody.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(rawBody) as { error?: string };
        if (parsed.error) throw new Error(parsed.error);
      } catch (jsonErr) {
        if (jsonErr instanceof Error && jsonErr.message && !jsonErr.message.includes('JSON')) {
          throw jsonErr;
        }
      }
    }
    const cleanText = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    throw new Error(
      cleanText && cleanText.length <= 180
        ? cleanText
        : `Download request failed (${res.status}).`
    );
  }

  if (contentType.includes('text/html')) {
    throw new HtmlResponseFallbackError(
      'Download endpoint returned a web page instead of audio/video. Refresh once to update offline service worker cache.'
    );
  }

  const totalHeader = Number(res.headers.get('content-length') || 0);
  if (!res.body) {
    const blob = await res.blob();
    if (blob.type.toLowerCase().includes('text/html')) {
      throw new HtmlResponseFallbackError(
        'Download endpoint returned a web page instead of audio/video.'
      );
    }
    onProgress?.({ percent: 100, loadedBytes: blob.size, totalBytes: blob.size });
    return blob;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      loadedBytes += value.byteLength;
      const percent =
        totalHeader > 0
          ? Math.min(99, Math.round((loadedBytes / totalHeader) * 100))
          : Math.min(94, Math.round(12 + 82 * (1 - Math.exp(-loadedBytes / 2_800_000))));
      onProgress?.({
        percent,
        loadedBytes,
        totalBytes: totalHeader > 0 ? totalHeader : undefined,
      });
    }
  }

  const combined = new Uint8Array(loadedBytes);
  let pos = 0;
  for (const part of chunks) {
    combined.set(part, pos);
    pos += part.byteLength;
  }
  const blob = new Blob([combined as unknown as BlobPart], { type: contentType });
  onProgress?.({ percent: 100, loadedBytes: blob.size, totalBytes: blob.size });
  return blob;
}

function buildServerDownloadUrl(track: Track, formatId: DownloadFormatId): string {
  const params = new URLSearchParams({
    format: formatId,
    title: track.title || 'Track',
    artist: track.artist || 'Unknown Artist',
  });
  if (track.album) params.set('album', track.album);
  if (track.youtubeId) params.set('youtubeId', track.youtubeId);
  if (track.streamUrl) params.set('streamUrl', track.streamUrl);
  const artworkUrl = resolveTrackArtworkUrl(track);
  if (artworkUrl) params.set('artworkUrl', artworkUrl);
  if (track.duration && Number.isFinite(track.duration) && track.duration > 0) {
    params.set('duration', String(Math.round(track.duration)));
  }
  return `/api/stream/download?${params.toString()}`;
}

async function resolveBrowserAudiusMirrorUrl(
  track: Track,
  options?: { exactOnly?: boolean }
): Promise<string | null> {
  if (track.streamUrl && track.streamUrl.includes('audius.co')) {
    return track.streamUrl;
  }
  try {
    const query = [track.artist, track.title].filter(Boolean).join(' ').trim();
    if (!query) return null;
    const searchUrl = `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=8`;
    let data: {
      data?: Array<{
        id?: string;
        title?: string;
        duration?: number;
        user?: { name?: string };
      }>;
    } | null = null;

    if (hasNativeHttpBridge()) {
      const nativeRes = await nativeFetchText(searchUrl, 6500);
      if (nativeRes?.ok && nativeRes.text) {
        data = JSON.parse(nativeRes.text);
      }
    }
    if (!data) {
      const res = await fetch(searchUrl, {
        signal: AbortSignal.timeout(5500),
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      data = await res.json();
    }

    const candidates: AudioMirrorCandidate[] = (data?.data || [])
      .filter((item) => Boolean(item.id && item.title && item.duration))
      .map((item) => ({
        title: item.title || '',
        artist: item.user?.name || '',
        durationSec: Math.round(item.duration || 0),
        streamUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(item.id!)}/stream`,
        provider: 'audius' as const,
      }));
    const picked = pickVerifiedAudioMirrorCandidate(
      candidates,
      track.title,
      track.artist,
      track.duration
    );
    if (!picked) return null;
    if (
      options?.exactOnly &&
      !isExactAudioMirrorMatch(picked, track.title, track.artist, track.duration)
    ) {
      return null;
    }
    return picked.streamUrl;
  } catch {
    return null;
  }
}

/**
 * Mode 1: Save inside kaGO.PIaY's private IndexedDB storage (Spotify Premium model).
 * Hidden from public device Downloads; plays 100% offline with full WebAudio DSP.
 */
export async function downloadTrackToAppStorage(
  track: Track,
  onProgress?: (info: DownloadProgressInfo) => void
): Promise<{ track: Track; blob: Blob }> {
  if (!isStreamDownloadableTrack(track)) {
    throw new Error('Only streamed songs can be saved for offline listening.');
  }

  let downloadedBlob: Blob | null = null;
  let formatLabel = track.youtubeId ? 'M4A 128K' : 'MP3 Stream';
  let lastError: string | null = null;

  const serverAvailable = await probeServerApiAvailable();

  // 1. Try server endpoint (Web/PWA & tethered APK only)
  if (serverAvailable) {
    try {
      const serverUrl = buildServerDownloadUrl(track, track.youtubeId ? 'm4a-128' : 'mp3-160');
      const candidateBlob = await fetchBlobWithProgress(serverUrl, 'audio/mp4', onProgress);
      if (candidateBlob.size >= 4096 && !candidateBlob.type.toLowerCase().includes('text/html')) {
        downloadedBlob = candidateBlob;
      }
    } catch (err) {
      if (!(err instanceof HtmlResponseFallbackError)) {
        lastError = err instanceof Error ? err.message : null;
      }
    }
  }

  const tryNativeCacheDownload = async (
    url: string,
    ext: 'm4a' | 'webm' | 'mp3',
    label: string
  ): Promise<boolean> => {
    const nativeCached = await downloadToCacheNative(url, (loadedBytes, totalBytes) => {
      const percent =
        totalBytes > 0 ? Math.min(96, Math.round((loadedBytes / totalBytes) * 100)) : 45;
      onProgress?.({ percent, loadedBytes, totalBytes });
    });
    if (nativeCached.ok && nativeCached.totalBytes > 4096) {
      const bytes = readCachedDownloadBytes(nativeCached.requestId, nativeCached.totalBytes);
      if (bytes && bytes.byteLength > 4096) {
        const mime = ext === 'webm' ? 'audio/webm' : ext === 'mp3' ? 'audio/mpeg' : 'audio/mp4';
        downloadedBlob = new Blob([bytes as unknown as BlobPart], { type: mime });
        formatLabel = label;
        onProgress?.({ percent: 100, loadedBytes: downloadedBlob.size, totalBytes: downloadedBlob.size });
        return true;
      }
    } else if (nativeCached.error && !lastError) {
      lastError = nativeCached.error;
    }
    return false;
  };

  // 2. Native Android standalone fallback chain: try EVERY YouTube Innertube client (adaptive audio + muxed itag=18)
  // before falling back to strictly-verified SoundCloud / Audius mirrors
  if (!downloadedBlob && hasNativeMediaDownloadBridge()) {
    onProgress?.({ percent: 8, loadedBytes: 0 });
    const resolvedCandidates = await resolveAllTrackDirectMediaCandidatesNative(track);
    const audioCandidates = collectUniqueAudioCandidates(resolvedCandidates);

    for (const candidate of audioCandidates) {
      const ext = candidate.ext;
      const label = candidate.isMuxedFallback
        ? 'MP4 Audio'
        : ext === 'webm'
          ? 'OPUS Audio'
          : ext === 'mp3'
            ? 'MP3 Audio'
            : 'M4A 128K';
      const ok = await tryNativeCacheDownload(candidate.url, ext, label);
      if (ok) break;
    }

    if (!downloadedBlob) {
      const scMirror = await resolveNativeSoundCloudMirror(track);
      if (scMirror?.audioUrl) {
        await tryNativeCacheDownload(
          scMirror.audioUrl,
          scMirror.audioExt,
          scMirror.audioExt === 'm4a' ? 'M4A 160K' : 'MP3 Audio'
        );
      }
    }

    if (!downloadedBlob) {
      const audiusUrl = await resolveBrowserAudiusMirrorUrl(track);
      if (audiusUrl) {
        await tryNativeCacheDownload(audiusUrl, 'mp3', 'MP3 Audio');
      }
    }
  }

  // 3. Direct Audius CORS / proxy fallback (Web/PWA)
  if (!downloadedBlob) {
    const directAudioUrl =
      (track.streamUrl && track.streamUrl.startsWith('http') ? track.streamUrl : null) ||
      (await resolveBrowserAudiusMirrorUrl(track));
    if (directAudioUrl) {
      try {
        const directBlob = await fetchBlobWithProgress(directAudioUrl, 'audio/mpeg', onProgress);
        if (directBlob.size >= 4096 && !directBlob.type.toLowerCase().includes('text/html')) {
          downloadedBlob = directBlob;
          formatLabel = directBlob.type.includes('mp4') ? 'M4A 128K' : 'MP3 Audio';
        }
      } catch (directErr) {
        if (serverAvailable && track.streamUrl && track.streamUrl.startsWith('http')) {
          try {
            const fallbackBlob = await fetchBlobWithProgress(
              `/api/stream/proxy?url=${encodeURIComponent(track.streamUrl)}`,
              'audio/mpeg',
              onProgress
            );
            if (fallbackBlob.size >= 4096 && !fallbackBlob.type.toLowerCase().includes('text/html')) {
              downloadedBlob = fallbackBlob;
              formatLabel = fallbackBlob.type.includes('mp4') ? 'M4A 128K' : 'MP3 Audio';
            }
          } catch (proxyErr) {
            if (!lastError) {
              lastError =
                (proxyErr instanceof Error && proxyErr.message) ||
                (directErr instanceof Error && directErr.message) ||
                null;
            }
          }
        } else if (!lastError && directErr instanceof Error && directErr.message) {
          lastError = directErr.message;
        }
      }
    }
  }

  if (!downloadedBlob || downloadedBlob.size < 4096) {
    const friendlyError =
      lastError && /HTTP\s*403/i.test(lastError)
        ? 'This song stream blocked direct offline download (HTTP 403). Try another upload from search.'
        : lastError;
    throw new Error(
      friendlyError ||
        'Could not download this song on device right now. Try another version from search.'
    );
  }

  const savedTrack: Track = {
    ...track,
    isAppDownload: true,
    downloadedAt: Date.now(),
    downloadSizeBytes: downloadedBlob.size,
    downloadFormat: formatLabel,
  };

  return { track: savedTrack, blob: downloadedBlob };
}

function triggerBrowserFileDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }, 45000);
}

/**
 * Mode 2: Download locally to public device storage in chosen Music or Video format.
 */
export async function downloadTrackToLocalDevice(
  track: Track,
  formatId: DownloadFormatId,
  onProgress?: (info: DownloadProgressInfo) => void
): Promise<{ filename: string; sizeBytes: number; actualFormatLabel: string }> {
  if (!isStreamDownloadableTrack(track)) {
    throw new Error('Only streamed content can be downloaded locally.');
  }

  const option = DOWNLOAD_FORMAT_MAP[formatId] || DOWNLOAD_FORMAT_MAP[DEFAULT_LOCAL_DOWNLOAD_FORMAT];
  const targetFilename = sanitizeDownloadFilename(track.title, track.artist, option.ext);

  const serverReachable = await probeServerApiAvailable();
  let serverError: Error | null = null;
  if (serverReachable) {
    try {
      const serverDownloadUrl = buildServerDownloadUrl(track, option.id);
      const blob = await fetchBlobWithProgress(serverDownloadUrl, option.mimeType, onProgress);
      if (blob.size >= 4096 && !blob.type.toLowerCase().includes('text/html')) {
        triggerBrowserFileDownload(blob, targetFilename);
        return {
          filename: targetFilename,
          sizeBytes: blob.size,
          actualFormatLabel: option.title,
        };
      }
      serverError = new Error('Download returned an invalid or empty media response.');
    } catch (err) {
      serverError = err instanceof Error ? err : new Error('Failed to download file.');
    }
  }

  // Standalone Android APK fallback: write directly to MediaStore.Downloads/kaGO.PIaY with embedded thumbnail & metadata
  if (hasNativePublicDownloadBridge()) {
    onProgress?.({ percent: 8, loadedBytes: 0 });
    let lastNativeErr: string | null = null;
    const artworkUrl = resolveTrackArtworkUrl(track);
    const wantsMp3 = option.ext === 'mp3';

    const tryNativeSaveMusic = async (
      audioUrl: string,
      ext: 'm4a' | 'mp3' | 'mp4',
      actualFormatLabel: string
    ): Promise<{ filename: string; sizeBytes: number; actualFormatLabel: string } | null> => {
      const nativeFilename = sanitizeDownloadFilename(track.title, track.artist, ext);
      const nativeMime = ext === 'mp3' ? 'audio/mpeg' : ext === 'mp4' ? 'video/mp4' : 'audio/mp4';
      const nativeResult = await saveNativeMediaToPublicDownloads({
        primaryUrl: audioUrl,
        fileName: nativeFilename,
        mimeType: nativeMime,
        title: track.title || 'Track',
        artist: track.artist || 'Unknown Artist',
        album: track.album || 'kaGO.PIaY',
        artworkUrl,
        onProgress: (loadedBytes, totalBytes) => {
          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 50;
          onProgress?.({ percent, loadedBytes, totalBytes });
        },
      });
      if (nativeResult.ok && nativeResult.totalBytes > 4096) {
        onProgress?.({
          percent: 100,
          loadedBytes: nativeResult.totalBytes,
          totalBytes: nativeResult.totalBytes,
        });
        return {
          filename: nativeFilename,
          sizeBytes: nativeResult.totalBytes,
          actualFormatLabel,
        };
      }
      if (nativeResult.error) lastNativeErr = nativeResult.error;
      return null;
    };

    const resolvedCandidates = await resolveAllTrackDirectMediaCandidatesNative(track);
    const resolved = resolvedCandidates[0] ?? null;

    if (option.category === 'video' && option.resolutionLabel) {
      type VideoRes = '144p' | '240p' | '360p' | '480p' | '720p';
      const requestedRes = option.resolutionLabel as VideoRes;
      const allResOrder: VideoRes[] = ['720p', '480p', '360p', '240p', '144p'];
      const requestedIdx = allResOrder.indexOf(requestedRes);
      const fallbackResOrder = allResOrder.slice(requestedIdx >= 0 ? requestedIdx : 0);

      // Pair adaptive video strictly with AAC/MP4 audio (Android MediaMuxer rejects WebM/Opus in MP4)
      const bestGlobalMp4AudioUrl = resolvedCandidates.find((r) => r.mp4AudioUrl)?.mp4AudioUrl;

      const trySaveVideoAttempt = async (
        primaryUrl: string,
        secondaryAudio: string | undefined,
        actualLabel: string
      ): Promise<{ filename: string; sizeBytes: number; actualFormatLabel: string } | null> => {
        const nativeResult = await saveNativeMediaToPublicDownloads({
          primaryUrl,
          secondaryAudioUrl: secondaryAudio,
          fileName: targetFilename,
          mimeType: 'video/mp4',
          title: track.title || 'Video',
          artist: track.artist || 'Unknown Artist',
          album: track.album || 'kaGO.PIaY',
          artworkUrl,
          onProgress: (loadedBytes, totalBytes) => {
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 50;
            onProgress?.({
              percent,
              loadedBytes,
              totalBytes,
              label: secondaryAudio ? `Saving & muxing ${actualLabel}…` : `Saving ${actualLabel}…`,
            });
          },
        });

        if (nativeResult.ok && nativeResult.totalBytes > 4096) {
          onProgress?.({
            percent: 100,
            loadedBytes: nativeResult.totalBytes,
            totalBytes: nativeResult.totalBytes,
            label: `Saved ${actualLabel}`,
          });
          return {
            filename: targetFilename,
            sizeBytes: nativeResult.totalBytes,
            actualFormatLabel: actualLabel,
          };
        }
        if (nativeResult.error) lastNativeErr = nativeResult.error;
        return null;
      };

      const triedVideoKeys = new Set<string>();

      // Pass 1: For 360p, prefer universal muxed itag=18 first (instant, zero muxing overhead, guaranteed A/V sync)
      if (requestedRes === '360p') {
        for (const cand of resolvedCandidates) {
          if (!cand.muxed360Url) continue;
          const key = `mux:${cand.muxed360Url}`;
          if (triedVideoKeys.has(key)) continue;
          triedVideoKeys.add(key);
          const saved = await trySaveVideoAttempt(cand.muxed360Url, undefined, option.title);
          if (saved) return saved;
        }
      }

      // Pass 2: Try the EXACT requested resolution across ALL Innertube clients before considering lower pixels
      for (const cand of resolvedCandidates) {
        const adaptiveVideo = cand.videoStreams[requestedRes];
        const mp4Audio = cand.mp4AudioUrl || bestGlobalMp4AudioUrl;
        if (!adaptiveVideo?.url || !mp4Audio) continue;
        const key = `${adaptiveVideo.url}|${mp4Audio}`;
        if (triedVideoKeys.has(key)) continue;
        triedVideoKeys.add(key);
        const saved = await trySaveVideoAttempt(adaptiveVideo.url, mp4Audio, option.title);
        if (saved) return saved;
      }

      // Pass 3: Try nearest available MP4 resolution across ALL clients if requested pixels aren't published or all blocked
      for (const resKey of fallbackResOrder) {
        if (resKey === requestedRes) continue;
        const fallbackLabel = `MP4 (${resKey} fallback)`;
        for (const cand of resolvedCandidates) {
          const adaptiveVideo = cand.videoStreams[resKey];
          const mp4Audio = cand.mp4AudioUrl || bestGlobalMp4AudioUrl;
          if (!adaptiveVideo?.url || !mp4Audio) continue;
          const key = `${adaptiveVideo.url}|${mp4Audio}`;
          if (triedVideoKeys.has(key)) continue;
          triedVideoKeys.add(key);
          const saved = await trySaveVideoAttempt(adaptiveVideo.url, mp4Audio, fallbackLabel);
          if (saved) return saved;
        }
      }

      // Pass 4: Universal muxed 360p (itag=18) fallback for any resolution
      for (const cand of resolvedCandidates) {
        if (!cand.muxed360Url) continue;
        const key = `mux:${cand.muxed360Url}`;
        if (triedVideoKeys.has(key)) continue;
        triedVideoKeys.add(key);
        const saved = await trySaveVideoAttempt(
          cand.muxed360Url,
          undefined,
          requestedRes === '360p' ? option.title : 'Fast (360p fallback)'
        );
        if (saved) return saved;
      }

      if (resolved && !lastNativeErr) {
        throw new Error(`Video stream ${option.resolutionLabel} unavailable for this item.`);
      }
      throw new Error(
        lastNativeErr ||
          (serverError && !(serverError instanceof HtmlResponseFallbackError)
            ? serverError.message
            : 'Could not resolve this video on device. Try a Music format (M4A/MP3) instead.')
      );
    }

    // Music on standalone APK:
    // Accuracy first! NEVER let a fuzzy/wrong third-party song hijack a real YouTube download.
    const audioCandidates = collectUniqueAudioCandidates(resolvedCandidates);
    const adaptiveAudioCandidates = audioCandidates.filter((c) => !c.isMuxedFallback);
    const muxedAudioCandidates = audioCandidates.filter((c) => c.isMuxedFallback);

    const targetMp3Kbps = normalizeMp3Bitrate(option.estimatedBitrateKbps);
    const mp3Filename = sanitizeDownloadFilename(track.title, track.artist, 'mp3');

    const tryDownloadAndConvertToMp3OnDevice = async (
      audioUrl: string,
      alreadyMp3: boolean
    ): Promise<
      { filename: string; sizeBytes: number; actualFormatLabel: string } | 'download_failed' | null
    > => {
      if (!hasNativeMediaDownloadBridge() || !hasNativePublicUploadBridge()) {
        return null;
      }
      if (alreadyMp3) {
        return tryNativeSaveMusic(audioUrl, 'mp3', `Classic MP3 (${targetMp3Kbps}K)`);
      }

      onProgress?.({ percent: 6, loadedBytes: 0, label: 'Fetching original audio…' });
      const cached = await downloadToCacheNative(audioUrl, (loadedBytes, totalBytes) => {
        const dlPct =
          totalBytes > 0 ? Math.min(48, Math.round((loadedBytes / totalBytes) * 48)) : 28;
        onProgress?.({
          percent: dlPct,
          loadedBytes,
          totalBytes: totalBytes > 0 ? totalBytes : undefined,
          label: 'Fetching original audio…',
        });
      });

      if (!cached.ok || cached.totalBytes <= 4096) {
        if (cached.error) lastNativeErr = cached.error;
        return 'download_failed';
      }

      const sourceBytes = readCachedDownloadBytes(cached.requestId, cached.totalBytes);
      if (!sourceBytes || sourceBytes.byteLength <= 4096) {
        return 'download_failed';
      }

      try {
        onProgress?.({
          percent: 50,
          loadedBytes: sourceBytes.byteLength,
          totalBytes: sourceBytes.byteLength,
          label: `Converting to MP3 (${targetMp3Kbps}K)…`,
        });
        const mp3Bytes = await convertAudioBytesToMp3(sourceBytes, targetMp3Kbps, (encPct) => {
          const mapped = Math.min(91, 50 + Math.round((encPct / 100) * 41));
          onProgress?.({
            percent: mapped,
            loadedBytes: sourceBytes.byteLength,
            totalBytes: sourceBytes.byteLength,
            label: `Converting to MP3 (${targetMp3Kbps}K)… ${encPct}%`,
          });
        });

        if (mp3Bytes.byteLength > 4096) {
          onProgress?.({
            percent: 93,
            loadedBytes: 0,
            totalBytes: mp3Bytes.byteLength,
            label: 'Embedding cover art…',
          });
          const saved = await saveNativeBytesToPublicDownloads({
            bytes: mp3Bytes,
            fileName: mp3Filename,
            mimeType: 'audio/mpeg',
            title: track.title || 'Track',
            artist: track.artist || 'Unknown Artist',
            album: track.album || 'kaGO.PIaY',
            artworkUrl,
            onProgress: (loadedBytes, totalBytes) => {
              const savePct =
                totalBytes > 0 ? Math.min(99, 93 + Math.round((loadedBytes / totalBytes) * 6)) : 96;
              onProgress?.({
                percent: savePct,
                loadedBytes,
                totalBytes,
                label: 'Embedding cover art…',
              });
            },
          });
          if (saved.ok && saved.totalBytes > 4096) {
            onProgress?.({
              percent: 100,
              loadedBytes: saved.totalBytes,
              totalBytes: saved.totalBytes,
              label: 'Saved MP3 with cover art',
            });
            return {
              filename: mp3Filename,
              sizeBytes: saved.totalBytes,
              actualFormatLabel: `Classic MP3 (${targetMp3Kbps}K)`,
            };
          }
          if (saved.error) lastNativeErr = saved.error;
        }
      } catch (convErr) {
        if (!lastNativeErr && convErr instanceof Error && convErr.message) {
          lastNativeErr = convErr.message;
        }
      }
      return null;
    };

    if (wantsMp3) {
      // Only prefer a third-party MP3 ahead of the real YouTube stream when it is an EXACT title+artist+duration match
      const exactAudiusUrl = await resolveBrowserAudiusMirrorUrl(track, { exactOnly: true });
      if (exactAudiusUrl) {
        const saved = await tryNativeSaveMusic(exactAudiusUrl, 'mp3', 'Classic MP3 (Artwork Embedded)');
        if (saved) return saved;
      }

      const exactScMp3Mirror = await resolveNativeSoundCloudMirror(track, 'mp3', { exactOnly: true });
      if (exactScMp3Mirror?.audioUrl && exactScMp3Mirror.audioExt === 'mp3') {
        const saved = await tryNativeSaveMusic(
          exactScMp3Mirror.audioUrl,
          'mp3',
          'Classic MP3 (Artwork Embedded)'
        );
        if (saved) return saved;
      }

      // Snaptube-style engine: download the REAL original YouTube audio across all Innertube clients,
      // convert it on-device to genuine MP3 at the exact chosen bitrate, and embed its YouTube thumbnail!
      for (const candidate of adaptiveAudioCandidates) {
        const isAlreadyMp3 = candidate.ext === 'mp3';
        if (hasNativePublicUploadBridge() && hasNativeMediaDownloadBridge()) {
          const converted = await tryDownloadAndConvertToMp3OnDevice(candidate.url, isAlreadyMp3);
          if (converted === 'download_failed') continue;
          if (converted) return converted;
        }
        const nativeExt = isAlreadyMp3 ? 'mp3' : 'm4a';
        const saved = await tryNativeSaveMusic(
          candidate.url,
          nativeExt,
          nativeExt === 'mp3' ? 'Classic MP3 (Artwork Embedded)' : 'M4A 128K (Direct)'
        );
        if (saved) return saved;
      }
      for (const candidate of muxedAudioCandidates) {
        if (hasNativePublicUploadBridge() && hasNativeMediaDownloadBridge()) {
          const converted = await tryDownloadAndConvertToMp3OnDevice(candidate.url, false);
          if (converted === 'download_failed') continue;
          if (converted) return converted;
        }
        const saved = await tryNativeSaveMusic(
          candidate.url,
          'mp4',
          'MP4 Audio (Direct)'
        );
        if (saved) return saved;
      }

      // Final fallback only if all YouTube clients failed: strictly verified SoundCloud/Audius mirrors
      const verifiedScMirror = await resolveNativeSoundCloudMirror(track, 'mp3');
      if (verifiedScMirror?.audioUrl) {
        let scDownloadFailed = false;
        if (
          verifiedScMirror.audioExt !== 'mp3' &&
          hasNativePublicUploadBridge() &&
          hasNativeMediaDownloadBridge()
        ) {
          const converted = await tryDownloadAndConvertToMp3OnDevice(
            verifiedScMirror.audioUrl,
            false
          );
          if (converted === 'download_failed') {
            scDownloadFailed = true;
          } else if (converted) {
            return converted;
          }
        }
        if (!scDownloadFailed) {
          const saved = await tryNativeSaveMusic(
            verifiedScMirror.audioUrl,
            verifiedScMirror.audioExt,
            verifiedScMirror.audioExt === 'mp3'
              ? 'Classic MP3 (Artwork Embedded)'
              : 'M4A 160K (Direct)'
          );
          if (saved) return saved;
        }
      }

      const verifiedAudiusUrl = await resolveBrowserAudiusMirrorUrl(track);
      if (verifiedAudiusUrl) {
        const saved = await tryNativeSaveMusic(
          verifiedAudiusUrl,
          'mp3',
          'Classic MP3 (Artwork Embedded)'
        );
        if (saved) return saved;
      }
    } else {
      // M4A requested: try every real YouTube client first -> strictly verified SoundCloud M4A -> Audius MP3
      for (const candidate of adaptiveAudioCandidates) {
        const nativeExt = candidate.ext === 'mp3' ? 'mp3' : 'm4a';
        const saved = await tryNativeSaveMusic(
          candidate.url,
          nativeExt,
          nativeExt === 'mp3' ? 'Classic MP3 (Artwork Embedded)' : 'Fast M4A (128K)'
        );
        if (saved) return saved;
      }
      for (const candidate of muxedAudioCandidates) {
        const saved = await tryNativeSaveMusic(candidate.url, 'mp4', 'MP4 Audio (Fallback)');
        if (saved) return saved;
      }

      const scMirror = await resolveNativeSoundCloudMirror(track, 'm4a');
      if (scMirror?.audioUrl) {
        const saved = await tryNativeSaveMusic(
          scMirror.audioUrl,
          scMirror.audioExt,
          scMirror.audioExt === 'm4a' ? 'Fast M4A (160K)' : 'Classic MP3 (Artwork Embedded)'
        );
        if (saved) return saved;
      }

      const audiusUrl = await resolveBrowserAudiusMirrorUrl(track);
      if (audiusUrl) {
        const saved = await tryNativeSaveMusic(audiusUrl, 'mp3', 'Classic MP3 (Artwork Embedded)');
        if (saved) return saved;
      }
    }

    const friendlyNativeErr =
      lastNativeErr && /HTTP\s*403/i.test(lastNativeErr)
        ? 'This song stream blocked direct download (HTTP 403). Try another upload from search.'
        : lastNativeErr;

    throw new Error(
      friendlyNativeErr ||
        (serverError && !(serverError instanceof HtmlResponseFallbackError)
          ? serverError.message
          : 'No verified full-length copy of this song is available on device right now (only DRM-protected streams or remixes/edits were found). Try another search result or use App Downloads.')
    );
  }

  // Web browser direct CORS audio fallback when static hosting or offline SW returned HTML
  if (option.category === 'music') {
    const corsAudioUrl =
      (track.streamUrl && track.streamUrl.startsWith('http') ? track.streamUrl : null) ||
      (serverError instanceof HtmlResponseFallbackError
        ? await resolveBrowserAudiusMirrorUrl(track)
        : null);

    if (corsAudioUrl) {
      try {
        const fallbackBlob = await fetchBlobWithProgress(corsAudioUrl, 'audio/mpeg', onProgress);
        if (fallbackBlob.size >= 4096 && !fallbackBlob.type.toLowerCase().includes('text/html')) {
          const actualExt = fallbackBlob.type.includes('mp4') ? 'm4a' : 'mp3';
          const fallbackName = sanitizeDownloadFilename(track.title, track.artist, actualExt);
          triggerBrowserFileDownload(fallbackBlob, fallbackName);
          return {
            filename: fallbackName,
            sizeBytes: fallbackBlob.size,
            actualFormatLabel: actualExt === 'm4a' ? 'Fast M4A (128K)' : 'Classic MP3',
          };
        }
      } catch {
        // Fall through to report primary server error
      }
    }
  }

  throw serverError || new Error('Could not complete download on this device.');
}

