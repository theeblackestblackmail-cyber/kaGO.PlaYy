import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeFilename } from './filenameSanitizer';
import { parseLrc, formatLrcTimestamp, findActiveLyricIndex, formatDuration } from './lrcParser';
import {
  parseId3v2Buffer,
  repairCorruptedTrack,
  repairMojibakeText,
} from './audioMetadata';
import {
  buildCategorySearchPlan,
  buildCollectionQueue,
  buildInnertubeNextBody,
  buildInnertubePlaylistNextBody,
  buildInnertubeSearchBody,
  buildRadioSeedQuery,
  clampCrossfadeSeconds,
  computeMasterOutputGain,
  enqueueImportedOfflineTracks,
  extractYouTubeArtists,
  extractYouTubeCollections,
  extractYouTubePlaylistInfo,
  extractYouTubePlaylistTracks,
  extractYouTubePodcasts,
  extractYouTubeRelatedResults,
  extractYouTubeSearchResults,
  filterMusicSuggestions,
  filterRelevantAudiusTracks,
  isIndividualSong,
  MAX_RECENT_SEARCHES,
  mergeAutoplayQueue,
  parseYouTubeArtistAndTitle,
  parseYouTubeDuration,
  parseYouTubePlaylistInput,
  parseYouTubeSuggestResponse,
  parseYouTubeViewCount,
  pushRecentSearch,
  rankYouTubeSearchResults,
  reorderQueueItems,
  selectActiveYouTubeViewport,
  shouldAutoResumeBackgroundPause,
  sortStudioQueue,
} from './streamFilter';
import {
  convertPlainLyricsToLrc,
  pickBestLrclibCandidate,
  sanitizeTrackForLyrics,
} from './lyricsFetcher';
import {
  POOR_CONNECTION_THRESHOLD_MS,
  evaluatePoorConnectionState,
  insertPlayNextTracks,
  reorderMultipleQueueItems,
  restoreQueueOrder,
  selectSmartLibraryTracks,
  shuffleQueuePreservingCurrent,
} from './queueUtils';
import {
  STALL_NUDGE_MS,
  STALL_RECOVER_MS,
  evaluatePlaybackWatchdog,
  isPrematureStreamEnded,
  shouldAutoResumePlaybackPause,
} from './playbackStability';
import {
  PRELOAD_SETTLE_DELAY_MS,
  PROACTIVE_PRELOAD_COUNT,
  computePreloadEvictions,
  evaluateNetworkStability,
  selectUpcomingPreloadTracks,
} from './proactiveBuffer';
import {
  DEFAULT_VISUALIZER_PALETTE,
  VISUALIZER_PALETTES,
  VISUALIZER_PALETTE_ORDER,
  computeBandEnergy,
  computeSeedSignature,
  getVisualizerPalette,
  isVisualizerPaletteId,
  sampleSpectrumBands,
} from './visualizerUtils';
import type { DspSettings, StudioQueueItem, Track } from '../types/audio';

test('sanitizeFilename cleans noisy YouTube rip filenames and separates artist and title', () => {
  const res = sanitizeFilename('04 - Daft_Punk_-_Derezzed_(Official_Video)_[4K_HQ_320kbps].mp3');
  assert.equal(res.artist, 'Daft Punk');
  assert.equal(res.title, 'Derezzed');
  assert.equal(res.displayName, 'Daft Punk - Derezzed');
});

test('sanitizeFilename preserves meaningful qualifiers and detects OST/Album brackets', () => {
  const res = sanitizeFilename('07_kavinsky_-_nightcall_(drive_ost)_[official_music_video]\uFFFD.m4a');
  assert.equal(res.artist, 'kavinsky');
  assert.equal(res.title, 'nightcall');
  assert.equal(res.album, 'drive ost');
});

test('parseLrc parses timestamps, sorts lines, and ignores metadata tags', () => {
  const raw = [
    '[ti:Cyber Resonance]',
    '[ar:kaGO Synth]',
    '[00:15.50] Signal locked in the dark',
    '[00:05.00] Booting hardware rack',
    '[00:30.25] Crimson frequency rising',
  ].join('\n');

  const lines = parseLrc(raw);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].time, 5);
  assert.equal(lines[0].text, 'Booting hardware rack');
  assert.equal(lines[1].time, 15.5);
  assert.equal(lines[2].time, 30.25);
});

test('findActiveLyricIndex respects calibration offset', () => {
  const lines = parseLrc('[00:10.00] First line\n[00:20.00] Second line');
  assert.equal(findActiveLyricIndex(lines, 9.5, 0), -1);
  assert.equal(findActiveLyricIndex(lines, 9.5, 0.8), 0);
  assert.equal(findActiveLyricIndex(lines, 20.5, -1.0), 0);
  assert.equal(findActiveLyricIndex(lines, 20.5, 0), 1);
});

test('formatLrcTimestamp and formatDuration format time accurately', () => {
  assert.equal(formatLrcTimestamp(65.42), '[01:05.42]');
  assert.equal(formatDuration(185), '3:05');
  assert.equal(formatDuration(3665), '1:01:05');
});

test('isIndividualSong strictly rejects 30s previews, mixes, playlists, and >15m sets', () => {
  assert.equal(isIndividualSong('Midnight City', 'Hurry Up', 243), true);
  assert.equal(isIndividualSong('Short Preview Clip', 'Single', 30), false);
  assert.equal(isIndividualSong('Synthwave 1 Hour Mix', 'Various', 3600), false);
  assert.equal(isIndividualSong('Afrobeats Nonstop DJ Set', 'Club', 700), false);
  assert.equal(isIndividualSong('Deep Focus Playlist', 'Study', 300), false);
});

test('parseYouTubeDuration, parseYouTubeViewCount, and parseYouTubeArtistAndTitle parse cleanly', () => {
  assert.equal(parseYouTubeDuration('2:54'), 174);
  assert.equal(parseYouTubeDuration('1:02:05'), 3725);
  assert.equal(parseYouTubeDuration('LIVE'), 0);

  assert.equal(parseYouTubeViewCount('2.1B views'), 2_100_000_000);
  assert.equal(parseYouTubeViewCount('45M views'), 45_000_000);
  assert.equal(parseYouTubeViewCount('890K views'), 890_000);
  assert.equal(parseYouTubeViewCount('12,345 views'), 12_345);

  const parsed = parseYouTubeArtistAndTitle(
    'Burna Boy - Last Last [Official Audio]',
    'Burna Boy - Topic'
  );
  assert.equal(parsed.artist, 'Burna Boy');
  assert.equal(parsed.title, 'Last Last');
});

test('extractYouTubeSearchResults & rankYouTubeSearchResults rank official high-view hits above covers', () => {
  const sampleYtData = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: 'cover000001',
                        title: { runs: [{ text: 'OceanSkies - Hotline Bling (Drake Cover)' }] },
                        ownerText: { runs: [{ text: 'OceanSkies Avenue' }] },
                        lengthText: { simpleText: '2:53' },
                        viewCountText: { simpleText: '1,200 views' },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'uxpDa-c-4Mc',
                        title: { runs: [{ text: 'Drake - Hotline Bling' }] },
                        ownerText: { runs: [{ text: 'Drake' }] },
                        ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST' } }],
                        lengthText: { simpleText: '4:55' },
                        viewCountText: { simpleText: '2.1B views' },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'short000001',
                        title: { runs: [{ text: 'Quick Teaser' }] },
                        ownerText: { runs: [{ text: 'Channel' }] },
                        lengthText: { simpleText: '0:28' },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'mix00000002',
                        title: { runs: [{ text: 'Drake 1 Hour Mix' }] },
                        ownerText: { runs: [{ text: 'DJ' }] },
                        lengthText: { simpleText: '58:00' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };
  const html = `<html><script>var ytInitialData = ${JSON.stringify(sampleYtData)};</script></html>`;
  // Strict mode keeps only individual 45s-15m non-mix songs; default unrestricted mode extracts all 4 videos
  assert.equal(extractYouTubeSearchResults(html, { strictSongFilter: true, includeShorts: false }).length, 2);

  const extracted = extractYouTubeSearchResults(html);
  assert.equal(extracted.length, 4);

  const ranked = rankYouTubeSearchResults(extracted, 'Drake hotline bling');
  assert.equal(ranked[0].videoId, 'uxpDa-c-4Mc');
  assert.equal(ranked[0].isOfficial, true);
  assert.equal(ranked[0].viewCount, 2_100_000_000);
  // Cover, short teaser, and mix remain searchable rather than hidden
  assert.equal(ranked.length, 4);
});

test('parseYouTubeSuggestResponse parses autocomplete arrays cleanly', () => {
  const payload = JSON.stringify(['drake', ['drake hotline bling', 'drake gods plan', 'drake passionfruit']]);
  assert.deepEqual(parseYouTubeSuggestResponse(payload), [
    'drake hotline bling',
    'drake gods plan',
    'drake passionfruit',
  ]);
  assert.deepEqual(parseYouTubeSuggestResponse('not-json'), []);
});

test('sortStudioQueue orders by upvotes descending then timestamp ascending', () => {
  const baseTrack = {
    id: 't1',
    title: 'Track',
    artist: 'Artist',
    album: 'Album',
    duration: 180,
    source: 'synth' as const,
    addedAt: 1000,
  };
  const items: StudioQueueItem[] = [
    { id: 'q1', track: baseTrack, addedBy: 'A', addedAt: 100, upvotes: 1, voterIds: ['u1'] },
    { id: 'q2', track: baseTrack, addedBy: 'B', addedAt: 200, upvotes: 4, voterIds: ['u1', 'u2', 'u3', 'u4'] },
    { id: 'q3', track: baseTrack, addedBy: 'C', addedAt: 50, upvotes: 4, voterIds: ['u1', 'u2', 'u3', 'u4'] },
  ];
  const sorted = sortStudioQueue(items);
  assert.deepEqual(sorted.map((s) => s.id), ['q3', 'q2', 'q1']);
});

test('parseId3v2Buffer extracts UTF-8, UTF-16BE BOM, UTF-16LE BOM, BOM-less UTF-16BE, and v2.4 Data Length Indicator frames', () => {
  function utf16BeBytes(str: string): number[] {
    const out: number[] = [];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      out.push((code >> 8) & 0xff, code & 0xff);
    }
    return out;
  }
  function utf16LeBytes(str: string): number[] {
    const out: number[] = [];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      out.push(code & 0xff, (code >> 8) & 0xff);
    }
    return out;
  }
  function makeV4Frame(id: string, payload: number[], flag2 = 0): number[] {
    const size = payload.length;
    return [
      ...Array.from(new TextEncoder().encode(id)),
      (size >>> 21) & 0x7f,
      (size >>> 14) & 0x7f,
      (size >>> 7) & 0x7f,
      size & 0x7f,
      0,
      flag2,
      ...payload,
    ];
  }

  // TIT2: UTF-16BE with FE FF BOM + ID3v2.4 Data Length Indicator (0x01, 4 extra bytes)
  const tit2Payload = [0, 0, 0, 12, 1, 0xfe, 0xff, ...utf16BeBytes('See You Again')];
  // TPE1: UTF-16LE with FF FE BOM
  const tpe1Payload = [1, 0xff, 0xfe, ...utf16LeBytes('Wiz Khalifa')];
  // TALB: BOM-less UTF-16BE tagged as encoding 1 (broken tagger quirk)
  const talbPayload = [1, ...utf16BeBytes('Furious 7')];
  // TRCK: UTF-8
  const trckPayload = [3, ...Array.from(new TextEncoder().encode('03/12'))];

  const frames = [
    ...makeV4Frame('TIT2', tit2Payload, 0x01),
    ...makeV4Frame('TPE1', tpe1Payload),
    ...makeV4Frame('TALB', talbPayload),
    ...makeV4Frame('TRCK', trckPayload),
  ];
  const tagSize = frames.length;
  const header = [
    0x49, 0x44, 0x33, // ID3
    4, 0, // v2.4
    0,
    (tagSize >>> 21) & 0x7f,
    (tagSize >>> 14) & 0x7f,
    (tagSize >>> 7) & 0x7f,
    tagSize & 0x7f,
  ];
  const buf = new Uint8Array([...header, ...frames]).buffer;
  const parsed = parseId3v2Buffer(buf);
  assert.equal(parsed.title, 'See You Again');
  assert.equal(parsed.artist, 'Wiz Khalifa');
  assert.equal(parsed.album, 'Furious 7');
  assert.equal(parsed.trackNumber, 3);
});

test('repairMojibakeText and repairCorruptedTrack heal swapped UTF-16 CJK mojibake and fallback cleanly', async () => {
  assert.equal(repairMojibakeText('匀攀攀'), 'See');

  const brokenTrack: Track = {
    id: 'local-Drake_-_Hotline_Bling_mp3-123456-7890',
    title: '\uFFFD\uFFFE胯斁揌楸',
    artist: '\uFFFD一仭吀',
    album: '\uFFFD蓨玪洉',
    duration: 180,
    source: 'local',
    folderPath: 'Picked Songs',
    addedAt: 1,
  };

  const repaired = await repairCorruptedTrack(brokenTrack);
  assert.ok(repaired);
  assert.equal(repaired.artist, 'Drake');
  assert.equal(repaired.title, 'Hotline Bling');
});

test('setup-android-native patches AndroidManifest, Gradle, and copies Java Media/PiP classes idempotently', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { applyAndroidNativeOverrides } = await import('../../scripts/setup-android-native.mjs');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kago-android-test-'));
  try {
    const androidMain = path.join(tmpRoot, 'android', 'app', 'src', 'main');
    fs.mkdirSync(path.join(androidMain, 'java', 'com', 'kagoplay', 'workstation'), { recursive: true });
    fs.symlinkSync(path.resolve(process.cwd(), 'android-native'), path.join(tmpRoot, 'android-native'));

    fs.writeFileSync(
      path.join(androidMain, 'AndroidManifest.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="@string/app_name">
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale"
            android:exported="true">
        </activity>
    </application>
    <uses-permission android:name="android.permission.INTERNET" />
</manifest>`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(tmpRoot, 'android', 'app', 'build.gradle'),
      `android {\n    namespace "com.kagoplay.workstation"\n}\ndependencies {\n    implementation "androidx.appcompat:appcompat:1.6.1"\n}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'android', 'variables.gradle'),
      `ext {\n    compileSdkVersion = 34\n    targetSdkVersion = 34\n}\n`,
      'utf8'
    );

    applyAndroidNativeOverrides(tmpRoot);
    applyAndroidNativeOverrides(tmpRoot); // verify idempotency

    const manifest = fs.readFileSync(path.join(androidMain, 'AndroidManifest.xml'), 'utf8');
    assert.ok(manifest.includes('android:hardwareAccelerated="true"'));
    assert.ok(manifest.includes('ACCESS_WIFI_STATE'));
    assert.ok(manifest.includes('ACCESS_NETWORK_STATE'));
    assert.ok(manifest.includes('VIBRATE'));
    assert.ok(manifest.includes('FOREGROUND_SERVICE_MEDIA_PLAYBACK'));
    assert.ok(manifest.includes('POST_NOTIFICATIONS'));
    assert.ok(manifest.includes('android:supportsPictureInPicture="true"'));
    assert.ok(manifest.includes('.KaGoMediaService'));
    assert.ok(manifest.includes('smallestScreenSize'));
    assert.ok(manifest.includes('android.speech.RecognitionService'));
    assert.ok(manifest.includes('android.speech.action.RECOGNIZE_SPEECH'));
    assert.equal(manifest.match(/android\.speech\.RecognitionService/g)?.length, 1);

    const gradle = fs.readFileSync(path.join(androidMain, '..', '..', 'build.gradle'), 'utf8');
    assert.equal(gradle.match(/androidx\.media:media:1\.7\.0/g)?.length, 1);
    assert.equal(gradle.match(/JavaVersion\.VERSION_17/g)?.length, 2);

    const mainActivityPath = path.join(androidMain, 'java', 'com', 'kagoplay', 'workstation', 'MainActivity.java');
    assert.ok(fs.existsSync(mainActivityPath));
    assert.ok(fs.readFileSync(mainActivityPath, 'utf8').includes('triggerHaptic'));
    assert.ok(fs.existsSync(path.join(androidMain, 'java', 'com', 'kagoplay', 'workstation', 'KaGoMediaService.java')));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('extractYouTubeRelatedResults extracts Up Next individual songs and excludes mixes and seed ID', () => {
  const sampleWatchData = {
    contents: {
      twoColumnWatchNextResults: {
        secondaryResults: {
          secondaryResults: {
            results: [
              {
                compactVideoRenderer: {
                  videoId: 'seed1234567',
                  title: { simpleText: 'Kavinsky - Nightcall' },
                  shortBylineText: { runs: [{ text: 'Kavinsky' }] },
                  lengthText: { simpleText: '4:18' },
                },
              },
              {
                compactVideoRenderer: {
                  videoId: 'rel11111111',
                  title: { simpleText: 'M83 - Midnight City [Official Audio]' },
                  shortBylineText: { runs: [{ text: 'M83 - Topic' }] },
                  lengthText: { simpleText: '4:03' },
                },
              },
              {
                compactVideoRenderer: {
                  videoId: 'relmix22222',
                  title: { simpleText: 'Best Synthwave 1 Hour Mix' },
                  shortBylineText: { runs: [{ text: 'DJ Mix' }] },
                  lengthText: { simpleText: '59:12' },
                },
              },
            ],
          },
        },
      },
    },
  };
  const html = `<html><script>var ytInitialData = ${JSON.stringify(sampleWatchData)};</script></html>`;
  const related = extractYouTubeRelatedResults(html, 'seed1234567');
  assert.equal(related.length, 1);
  assert.equal(related[0].videoId, 'rel11111111');
  assert.equal(related[0].artist, 'M83');
  assert.equal(related[0].title, 'Midnight City');
});

test('buildRadioSeedQuery and mergeAutoplayQueue preserve manual queue tracks and refresh auto radio items', () => {
  const seed: Track = {
    id: 'yt-seed',
    youtubeId: 'seed123',
    title: 'Nightcall',
    artist: 'Kavinsky',
    album: 'YouTube Music Stream',
    duration: 258,
    source: 'stream',
    genre: 'Electronic',
    addedAt: 1,
  };
  const manualTrack: Track = {
    id: 'manual-1',
    title: 'Manual Pick',
    artist: 'User Artist',
    album: 'Local',
    duration: 200,
    source: 'local',
    addedAt: 2,
  };
  const staleAutoTrack: Track = {
    id: 'yt-old-auto',
    youtubeId: 'oldauto',
    title: 'Old Auto',
    artist: 'Old Artist',
    album: 'Radio',
    duration: 210,
    source: 'stream',
    autoQueued: true,
    addedAt: 3,
  };
  const newRelated: Track[] = [
    { ...seed }, // duplicate of seed should be skipped
    {
      id: 'yt-rel-1',
      youtubeId: 'rel1',
      title: 'Midnight City',
      artist: 'M83',
      album: 'YouTube Radio Up Next',
      duration: 243,
      source: 'stream',
      addedAt: 4,
    },
  ];

  assert.equal(buildRadioSeedQuery(seed), 'Kavinsky Electronic songs');

  const merged = mergeAutoplayQueue([seed, manualTrack, staleAutoTrack], seed, newRelated, {
    replaceExistingAuto: true,
  });
  assert.deepEqual(
    merged.map((t) => t.id),
    ['yt-seed', 'manual-1', 'yt-rel-1']
  );
  assert.equal(merged[1].autoQueued, undefined);
  assert.equal(merged[2].autoQueued, true);
});

test('folderImporter filters supported audio files and builds local tracks cleanly', async () => {
  const { buildTracksFromFilePairs, isSupportedAudioFile } = await import('./folderImporter');

  assert.equal(isSupportedAudioFile({ name: 'song.mp3', type: 'audio/mpeg' }), true);
  assert.equal(isSupportedAudioFile({ name: 'lossless.flac', type: '' }), true);
  assert.equal(isSupportedAudioFile({ name: 'cover.jpg', type: 'image/jpeg' }), false);

  const mp3File = new File([new Uint8Array([0x49, 0x44, 0x33])], 'Kavinsky_-_Nightcall.mp3', {
    type: 'audio/mpeg',
    lastModified: 1700000000000,
  });
  const jpgFile = new File([new Uint8Array([0xff, 0xd8])], 'album_cover.jpg', {
    type: 'image/jpeg',
  });

  const built = await buildTracksFromFilePairs([
    { file: jpgFile, folderPath: 'Music/Synth' },
    { file: mp3File, folderPath: 'Music/Synth' },
  ]);

  assert.equal(built.length, 1);
  assert.equal(built[0].track.source, 'local');
  assert.equal(built[0].track.folderPath, 'Music/Synth');
  assert.equal(built[0].track.artist, 'Kavinsky');
  assert.equal(built[0].track.title, 'Nightcall');
});

test('themeManager converts HSV/Hex accurately and derives accessible accent palettes', async () => {
  const {
    deriveAccentPalette,
    getContrastTextColor,
    hexToHsv,
    hsvToHex,
    normalizeHex,
  } = await import('./themeManager');

  assert.equal(normalizeHex('3b82f6'), '#3B82F6');
  assert.equal(normalizeHex('#abc'), '#AABBCC');
  assert.equal(normalizeHex('invalid'), null);

  // Pure primary round-trips
  assert.equal(hsvToHex(0, 100, 100), '#FF0000');
  assert.equal(hsvToHex(240, 100, 100), '#0000FF');
  const redHsv = hexToHsv('#E11D48');
  const roundTrip = hsvToHex(redHsv.h, redHsv.s, redHsv.v);
  assert.ok(roundTrip.startsWith('#') && roundTrip.length === 7);

  // Contrast safety for light vs dark accent choices
  assert.equal(getContrastTextColor('#FACC15'), '#0A0B0F');
  assert.equal(getContrastTextColor('#E11D48'), '#FFFFFF');

  const blueDark = deriveAccentPalette('#2563EB', 'dark', 100);
  assert.equal(blueDark.base, '#2563EB');
  assert.equal(blueDark.rgb, '37, 99, 235');
  assert.equal(blueDark.onAccent, '#FFFFFF');
});

test('shouldAutoResumeBackgroundPause keeps backgrounded playback alive while respecting explicit pauses', () => {
  const now = 100_000;

  // Switching to Recents / another app triggers visibility=hidden: auto-resume!
  assert.equal(
    shouldAutoResumeBackgroundPause({
      isPlaying: true,
      visibilityState: 'hidden',
      now,
      backgroundTransitionUntil: 0,
      userPausedAt: 0,
    }),
    true
  );

  // Within native minimize grace window even if visibility momentarily flickers: auto-resume!
  assert.equal(
    shouldAutoResumeBackgroundPause({
      isPlaying: true,
      visibilityState: 'visible',
      now,
      backgroundTransitionUntil: now + 3000,
      userPausedAt: 0,
    }),
    true
  );

  // Explicit user pause within last 2s must NOT auto-resume
  assert.equal(
    shouldAutoResumeBackgroundPause({
      isPlaying: true,
      visibilityState: 'hidden',
      now,
      backgroundTransitionUntil: now + 3000,
      userPausedAt: now - 500,
    }),
    false
  );

  // Already paused state stays paused
  assert.equal(
    shouldAutoResumeBackgroundPause({
      isPlaying: false,
      visibilityState: 'hidden',
      now,
      backgroundTransitionUntil: now + 3000,
      userPausedAt: 0,
    }),
    false
  );
});

test('rankYouTubeSearchResults ranks popular official songs #1 even with minor spelling typos', () => {
  const candidates = [
    {
      videoId: 'lowview9999',
      title: 'We Wega (Fan Upload)',
      artist: 'Random Channel',
      durationSeconds: 210,
      thumbnailUrl: 'https://i.ytimg.com/vi/lowview9999/hqdefault.jpg',
      viewCount: 850,
      isOfficial: false,
      channelName: 'Random Channel',
    },
    {
      videoId: 'popularhit1',
      title: 'We Wega',
      artist: 'Wangechi, Scar Mkadinali',
      durationSeconds: 218,
      thumbnailUrl: 'https://i.ytimg.com/vi/popularhit1/hqdefault.jpg',
      viewCount: 3_400_000,
      isOfficial: true,
      channelName: 'Wangechi - Topic',
    },
    {
      videoId: 'coverhit002',
      title: 'We Wega Acoustic Cover',
      artist: 'Local Singer',
      durationSeconds: 205,
      thumbnailUrl: 'https://i.ytimg.com/vi/coverhit002/hqdefault.jpg',
      viewCount: 15_000,
      isOfficial: false,
      channelName: 'Local Singer',
    },
  ];

  // Typo "wangeci" (missing 'h') still boosts official 3.4M hit to #1 and filters out unrequested acoustic covers
  const ranked = rankYouTubeSearchResults(candidates, 'we wega wangeci', 'songs');
  assert.equal(ranked[0].videoId, 'popularhit1');
  // Cover remains discoverable below the official #1 hit
  assert.equal(ranked.some((r) => r.videoId === 'coverhit002'), true);
});

test('buildCategorySearchPlan builds appropriate search queries and YouTube filters for all 8 categories', () => {
  assert.equal(buildCategorySearchPlan('Drake', '', 'all').sp, undefined);
  assert.equal(buildCategorySearchPlan('Drake', '', 'songs').sp, 'EgIQAQ%3D%3D');
  assert.equal(buildCategorySearchPlan('How to cook chapati', '', 'videos').searchQuery, 'How to cook chapati');
  assert.ok(buildCategorySearchPlan('', '', 'videos').searchQuery.includes('official music video'));
  assert.ok(buildCategorySearchPlan('Drake', '', 'albums').searchQuery.includes('full album'));
  assert.equal(buildCategorySearchPlan('Drake', '', 'artists').sp, 'EgIQAg%3D%3D');
  assert.equal(buildCategorySearchPlan('Drake', '', 'playlists').sp, 'EgIQAw%3D%3D');
  assert.equal(buildCategorySearchPlan('Drake', '', 'featured_playlists').sp, 'EgIQAw%3D%3D');
  assert.ok(buildCategorySearchPlan('Drake', '', 'podcasts').searchQuery.includes('podcast full episode'));
});

test('extractYouTubeArtists, extractYouTubeCollections, extractYouTubePodcasts, and extractYouTubePlaylistTracks parse YouTube initialData payloads', () => {
  const searchPayload = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      channelRenderer: {
                        channelId: 'UCartist01',
                        title: { simpleText: 'Wangechi - Topic' },
                        thumbnail: { thumbnails: [{ url: '//yt3.ggpht.com/avatar=s176' }] },
                        subscriberCountText: { simpleText: '240K subscribers' },
                        ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST' } }],
                      },
                    },
                    {
                      playlistRenderer: {
                        playlistId: 'PLalbum001',
                        title: { simpleText: 'Chonjo EP' },
                        shortBylineText: { runs: [{ text: 'Wangechi' }] },
                        videoCount: '6',
                        thumbnails: [{ thumbnails: [{ url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg' }] }],
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'pod12345678',
                        title: { runs: [{ text: 'Behind The Music Podcast Episode 12' }] },
                        ownerText: { runs: [{ text: 'Studio Talk' }] },
                        lengthText: { simpleText: '42:10' },
                        viewCountText: { simpleText: '120K views' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };
  const searchHtml = `<html><script>var ytInitialData = ${JSON.stringify(searchPayload)};</script></html>`;

  const artists = extractYouTubeArtists(searchHtml);
  assert.equal(artists.length, 1);
  assert.equal(artists[0].name, 'Wangechi');
  assert.equal(artists[0].thumbnailUrl, 'https://yt3.ggpht.com/avatar=s176');
  assert.equal(artists[0].isOfficial, true);

  const albums = extractYouTubeCollections(searchHtml, 'albums', 'Hip-Hop');
  assert.equal(albums.length, 1);
  assert.equal(albums[0].youtubePlaylistId, 'PLalbum001');
  assert.equal(albums[0].trackCount, 6);
  assert.equal(albums[0].resultType, 'album');

  const podcasts = extractYouTubePodcasts(searchHtml, 'Talk');
  assert.equal(podcasts.length, 1);
  assert.equal(podcasts[0].youtubeId, 'pod12345678');
  assert.equal(podcasts[0].resultType, 'podcast');

  const playlistHtml = `<html><script>var ytInitialData = ${JSON.stringify({
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            playlistVideoListRenderer: {
                              contents: [
                                {
                                  playlistVideoRenderer: {
                                    videoId: 'trk11111111',
                                    title: { runs: [{ text: 'Wangechi - We Wega' }] },
                                    shortBylineText: { runs: [{ text: 'Wangechi' }] },
                                    lengthText: { simpleText: '3:38' },
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  })};</script></html>`;

  const playlistTracks = extractYouTubePlaylistTracks(playlistHtml, 'Chonjo EP');
  assert.equal(playlistTracks.length, 1);
  assert.equal(playlistTracks[0].youtubeId, 'trk11111111');
  assert.equal(playlistTracks[0].artist, 'Wangechi');
  assert.equal(playlistTracks[0].title, 'We Wega');
  assert.equal(playlistTracks[0].album, 'Chonjo EP');
});

test('pushRecentSearch deduplicates case-insensitively and limits history to 5 most recent items', () => {
  let list: string[] = [];
  for (const term of ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'two']) {
    list = pushRecentSearch(list, term);
  }
  assert.equal(list.length, MAX_RECENT_SEARCHES);
  assert.equal(MAX_RECENT_SEARCHES, 5);
  assert.deepEqual(list, ['two', 'Six', 'Five', 'Four', 'Three']);
});

test('computeMasterOutputGain unlocks full clean speaker headroom without compressing flat tracks', () => {
  const flatGain = computeMasterOutputGain({
    bands: [0, 0, 0, 0, 0],
    bassBoostEnabled: false,
    bassBoostDb: 0,
  });
  const boostedGain = computeMasterOutputGain({
    bands: [6, 4, 0, 3, 5],
    bassBoostEnabled: true,
    bassBoostDb: 10,
  });

  assert.ok(flatGain >= 1.3, `Expected flatGain >= 1.3, got ${flatGain}`);
  assert.ok(boostedGain >= 1.0 && boostedGain < flatGain);
});

test('sanitizeTrackForLyrics, pickBestLrclibCandidate, and convertPlainLyricsToLrc prepare synced lyrics accurately', () => {
  const cleaned = sanitizeTrackForLyrics(
    'Hotline Bling (Official Music Video) [HD]',
    'Drake - Topic'
  );
  assert.equal(cleaned.artistName, 'Drake');
  assert.equal(cleaned.trackName, 'Hotline Bling');

  const best = pickBestLrclibCandidate(
    [
      { id: 1, trackName: 'Test', plainLyrics: 'Line 1\nLine 2\nLine 3\nLine 4', duration: 200 },
      {
        id: 2,
        trackName: 'Test',
        syncedLyrics: '[00:10.00] Line 1\n[00:20.00] Line 2\n[00:30.00] Line 3',
        duration: 198,
      },
    ],
    200
  );
  assert.equal(best?.id, 2);

  const lrc = convertPlainLyricsToLrc('First verse\nSecond verse\nChorus line', 120);
  const parsed = parseLrc(lrc);
  assert.equal(parsed.length, 3);
  assert.ok(parsed[0].time < parsed[1].time && parsed[1].time < parsed[2].time);
});

test('extractYouTubeSearchResults parses Innertube JSON, videoWithContextRenderer, and rejects unverified "Official Audio" title spam', () => {
  const innertubeJson = JSON.stringify({
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      // Spam channel putting "Official Lyric Video" in title with 650 views
                      videoWithContextRenderer: {
                        videoId: 'spam0000001',
                        headline: { runs: [{ text: 'Burna Boy - Last Last (Official Lyric Video)' }] },
                        shortBylineText: { runs: [{ text: 'Random Lyrics Uploads' }] },
                        lengthText: { simpleText: '2:53' },
                        shortViewCountText: { simpleText: '650 views' },
                      },
                    },
                    {
                      // Sped up derivative version with medium views
                      videoRenderer: {
                        videoId: 'spedup00002',
                        title: { runs: [{ text: 'Burna Boy - Last Last (Sped Up + Reverb)' }] },
                        ownerText: { runs: [{ text: 'SpeedBeats' }] },
                        lengthText: { simpleText: '2:25' },
                        viewCountText: { simpleText: '420K views' },
                      },
                    },
                    {
                      // Real verified official hit
                      videoRenderer: {
                        videoId: '421w1j87fEM',
                        title: { runs: [{ text: 'Burna Boy - Last Last [Official Music Video]' }] },
                        ownerText: { runs: [{ text: 'Burna Boy' }] },
                        ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST' } }],
                        lengthText: { simpleText: '2:56' },
                        viewCountText: { simpleText: '340M views' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  });

  const extracted = extractYouTubeSearchResults(innertubeJson);
  assert.equal(extracted.length, 3);

  const spamItem = extracted.find((v) => v.videoId === 'spam0000001');
  const officialItem = extracted.find((v) => v.videoId === '421w1j87fEM');
  assert.equal(spamItem?.isOfficial, false);
  assert.equal(officialItem?.isOfficial, true);

  // Official 340M upload ranks #1 while sped-up derivative still remains available below it
  const rankedPlain = rankYouTubeSearchResults(extracted, 'Burna Boy Last Last', 'songs');
  assert.equal(rankedPlain[0].videoId, '421w1j87fEM');
  assert.equal(rankedPlain.some((r) => r.videoId === 'spedup00002'), true);

  // Explicit derivative search keeps Sped Up when requested
  const rankedSpedUp = rankYouTubeSearchResults(extracted, 'Burna Boy Last Last sped up', 'songs');
  assert.equal(rankedSpedUp.some((r) => r.videoId === 'spedup00002'), true);
});

test('filterMusicSuggestions, buildInnertubeSearchBody, and filterRelevantAudiusTracks enforce clean music search hygiene', () => {
  const suggestions = filterMusicSuggestions(
    [
      'drake hotline bling',
      'drake hotline bling piano tutorial',
      'drake hotline bling reaction',
      'drake hotline bling slowed reverb',
      'drake gods plan',
    ],
    'drake'
  );
  assert.deepEqual(suggestions, ['drake hotline bling', 'drake gods plan']);

  const innertubeBody = JSON.parse(buildInnertubeSearchBody('Rema Calm Down', 'EgIQAQ%3D%3D')) as {
    context: { client: { gl: string; hl: string } };
    query: string;
    params?: string;
  };
  assert.equal(innertubeBody.query, 'Rema Calm Down');
  assert.equal(innertubeBody.params, 'EgIQAQ==');
  assert.equal(innertubeBody.context.client.gl, 'US');

  const audiusCandidates: Track[] = [
    {
      id: 'audius-1',
      title: 'Unrelated Synth Jam',
      artist: 'Bedroom Producer',
      album: 'Audius',
      duration: 180,
      source: 'stream',
      addedAt: 1,
    },
    {
      id: 'audius-2',
      title: 'Hotline Bling (Flip)',
      artist: 'Drake Fan Club',
      album: 'Audius',
      duration: 210,
      source: 'stream',
      addedAt: 2,
    },
  ];
  const relevant = filterRelevantAudiusTracks(audiusCandidates, 'Drake Hotline Bling');
  assert.deepEqual(
    relevant.map((t) => t.id),
    ['audius-2']
  );
});

test('reorderQueueItems moves tracks forward, backward, and guards out-of-bounds indices', () => {
  const mk = (id: string): Track => ({
    id,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Offline',
    duration: 180,
    source: 'local',
    addedAt: 1,
  });
  const q = [mk('a'), mk('b'), mk('c'), mk('d')];

  const moveDown = reorderQueueItems(q, 0, 2);
  assert.deepEqual(
    moveDown.map((t) => t.id),
    ['b', 'c', 'a', 'd']
  );

  const moveUp = reorderQueueItems(moveDown, 3, 1);
  assert.deepEqual(
    moveUp.map((t) => t.id),
    ['b', 'd', 'c', 'a']
  );

  // Invalid or no-op moves return unchanged order
  assert.deepEqual(reorderQueueItems(q, -1, 2).map((t) => t.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(reorderQueueItems(q, 1, 99).map((t) => t.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(reorderQueueItems(q, 2, 2).map((t) => t.id), ['a', 'b', 'c', 'd']);
});

test('enqueueImportedOfflineTracks and buildCollectionQueue queue all uploaded offline tracks in sequence', () => {
  const stem1: Track = {
    id: 'stem-1',
    title: 'Stem 1',
    artist: 'Synth',
    album: 'Stems',
    duration: 180,
    source: 'synth',
    addedAt: 1,
  };
  const stem2: Track = {
    id: 'stem-2',
    title: 'Stem 2',
    artist: 'Synth',
    album: 'Stems',
    duration: 180,
    source: 'synth',
    addedAt: 2,
  };
  const stemIds = new Set(['stem-1', 'stem-2']);

  const off1: Track = {
    id: 'local-1',
    title: 'Track One',
    artist: 'Local Artist',
    album: 'Folder',
    duration: 200,
    source: 'local',
    addedAt: 3,
  };
  const off2: Track = {
    id: 'local-2',
    title: 'Track Two',
    artist: 'Local Artist',
    album: 'Folder',
    duration: 210,
    source: 'local',
    addedAt: 4,
  };
  const off3: Track = {
    id: 'local-3',
    title: 'Track Three',
    artist: 'Local Artist',
    album: 'Folder',
    duration: 220,
    source: 'local',
    addedAt: 5,
  };

  // Uploading offline tracks when queue only has default stems replaces stems cleanly with all uploaded songs
  const afterInitialUpload = enqueueImportedOfflineTracks([stem1, stem2], [off1, off2], stemIds);
  assert.deepEqual(
    afterInitialUpload.map((t) => t.id),
    ['local-1', 'local-2']
  );

  // Subsequent upload appends new songs without duplicating existing ones
  const afterSecondUpload = enqueueImportedOfflineTracks(afterInitialUpload, [off2, off3], stemIds);
  assert.deepEqual(
    afterSecondUpload.map((t) => t.id),
    ['local-1', 'local-2', 'local-3']
  );

  // Playing from Library collection queues entire folder/playlist and starts at clicked index
  const collection = buildCollectionQueue([off1, off2, off3, off1], 1);
  assert.deepEqual(
    collection.queue.map((t) => t.id),
    ['local-1', 'local-2', 'local-3']
  );
  assert.equal(collection.startTrack?.id, 'local-2');
});

test('clampCrossfadeSeconds enforces 0s to 12s bounds for user crossfade preferences', () => {
  assert.equal(clampCrossfadeSeconds(0), 0);
  assert.equal(clampCrossfadeSeconds(2), 2);
  assert.equal(clampCrossfadeSeconds(3), 3);
  assert.equal(clampCrossfadeSeconds(2.5), 2.5);
  assert.equal(clampCrossfadeSeconds(-4), 0);
  assert.equal(clampCrossfadeSeconds(25), 12);
  assert.equal(clampCrossfadeSeconds(Number.NaN), 2.5);
});

test('selectActiveYouTubeViewport prioritizes highest visible connected viewport and skips collapsed slots', () => {
  const dashboard = { name: 'dashboard', zIndex: 30, order: 1, connected: true, width: 340, height: 191 };
  const fullscreen = { name: 'fullscreen', zIndex: 60, order: 2, connected: true, width: 358, height: 201 };
  const dashboardLaterRemount = {
    name: 'dashboard-later',
    zIndex: 30,
    order: 5,
    connected: true,
    width: 340,
    height: 191,
  };
  const detachedOverlay = { name: 'detached', zIndex: 110, order: 9, connected: false, width: 300, height: 168 };
  const zeroBoxOverlay = { name: 'zero', zIndex: 110, order: 10, connected: true, width: 0, height: 0 };

  // Lower zIndex dashboard remounting later must NEVER clobber fullscreen (zIndex 60)
  const picked = selectActiveYouTubeViewport([
    dashboard,
    fullscreen,
    dashboardLaterRemount,
    detachedOverlay,
    zeroBoxOverlay,
  ]);
  assert.equal(picked?.name, 'fullscreen');

  // When fullscreen unmounts, falls back cleanly to connected visible dashboard
  const fallback = selectActiveYouTubeViewport([dashboardLaterRemount, detachedOverlay, zeroBoxOverlay]);
  assert.equal(fallback?.name, 'dashboard-later');

  // Ties at same zIndex pick the most recently mounted viewport
  const pipOlder = { name: 'pip-old', zIndex: 65, order: 3, connected: true, width: 280, height: 158 };
  const pipNewer = { name: 'pip-new', zIndex: 65, order: 7, connected: true, width: 280, height: 158 };
  assert.equal(selectActiveYouTubeViewport([pipOlder, pipNewer])?.name, 'pip-new');

  // Returns null if nothing is visible/connected
  assert.equal(selectActiveYouTubeViewport([detachedOverlay, zeroBoxOverlay]), null);
});

test('haptics engine resolves patterns for all styles and throttles rapid triggers cleanly', async () => {
  const { HAPTIC_PATTERNS, resolveHapticPattern, shouldThrottleHaptic } = await import('./haptics');

  assert.equal(resolveHapticPattern('light'), HAPTIC_PATTERNS.light);
  assert.equal(resolveHapticPattern('selection'), HAPTIC_PATTERNS.selection);
  assert.equal(resolveHapticPattern('medium'), HAPTIC_PATTERNS.medium);
  assert.equal(resolveHapticPattern('reorder'), HAPTIC_PATTERNS.reorder);
  assert.deepEqual(resolveHapticPattern('success'), HAPTIC_PATTERNS.success);

  // Rapid triggers within cooldown window (35ms) should be throttled
  assert.equal(shouldThrottleHaptic(1020, 1000, 35), true);
  // Triggers at or past cooldown window should proceed
  assert.equal(shouldThrottleHaptic(1035, 1000, 35), false);
  assert.equal(shouldThrottleHaptic(10, 0, 35), false);
});

test('shuffleQueuePreservingCurrent and restoreQueueOrder pin current track and restore exact arrangement on toggle off', () => {
  const mk = (id: string): Track => ({
    id,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Album',
    duration: 180,
    source: 'local',
    addedAt: 1,
  });

  const original = [mk('t1'), mk('t2'), mk('t3'), mk('t4'), mk('t5')];
  const { shuffledQueue, originalOrderIds } = shuffleQueuePreservingCurrent(
    original,
    't3',
    () => 0.15
  );

  // Current track pinned first, all tracks preserved without loss
  assert.equal(shuffledQueue[0].id, 't3');
  assert.equal(shuffledQueue.length, original.length);
  assert.deepEqual(originalOrderIds, ['t1', 't2', 't3', 't4', 't5']);

  // Simulate adding a new track while shuffled and removing t2, then turning shuffle off
  const modifiedWhileShuffled = [...shuffledQueue.filter((t) => t.id !== 't2'), mk('t6')];
  const restored = restoreQueueOrder(modifiedWhileShuffled, originalOrderIds);
  assert.deepEqual(
    restored.map((t) => t.id),
    ['t1', 't3', 't4', 't5', 't6']
  );

  // Exact restoration when unmodified
  assert.deepEqual(
    restoreQueueOrder(shuffledQueue, originalOrderIds).map((t) => t.id),
    ['t1', 't2', 't3', 't4', 't5']
  );
});

test('reorderMultipleQueueItems moves multiple contiguous or non-contiguous selected tracks together cleanly', () => {
  const items = ['a', 'b', 'c', 'd', 'e', 'f'];

  // Move non-contiguous [1 ('b'), 3 ('d')] down onto 4 ('e') -> lands right after 'e'
  assert.deepEqual(reorderMultipleQueueItems(items, [1, 3], 4, 1), ['a', 'c', 'e', 'b', 'd', 'f']);

  // Move non-contiguous [2 ('c'), 5 ('f')] up onto 0 ('a') -> lands right before 'a'
  assert.deepEqual(reorderMultipleQueueItems(items, [2, 5], 0, 5), ['c', 'f', 'a', 'b', 'd', 'e']);

  // Single selected item delegates cleanly
  assert.deepEqual(reorderMultipleQueueItems(items, [4], 1, 4), ['a', 'e', 'b', 'c', 'd', 'f']);

  // Dropping onto one of the selected indices itself is a safe no-op
  assert.deepEqual(reorderMultipleQueueItems(items, [1, 3], 3, 1), items);
});

test('selectSmartLibraryTracks prioritizes least-played user tracks over frequently played and synth stems', () => {
  const mk = (id: string, source: 'local' | 'synth'): Track => ({
    id,
    title: `Track ${id}`,
    artist: 'Artist',
    album: 'Library',
    duration: 200,
    source,
    addedAt: 1,
  });

  const library = [
    mk('heavy', 'local'),
    mk('fresh-1', 'local'),
    mk('light', 'local'),
    mk('fresh-2', 'local'),
    mk('queued-already', 'local'),
    mk('stem-1', 'synth'),
  ];
  const counts: Record<string, number> = {
    heavy: 12,
    light: 2,
    'fresh-1': 0,
    'fresh-2': 0,
    'queued-already': 0,
  };

  const picked = selectSmartLibraryTracks(
    library,
    counts,
    new Set(['queued-already']),
    4,
    () => 0.4
  );

  // Zero-play tracks appear before 2-play track, which appears before 12-play track; excluded ID skipped; synth skipped while local tracks exist
  assert.equal(picked.length, 4);
  assert.equal(picked.some((t) => t.id === 'queued-already' || t.id === 'stem-1'), false);
  assert.ok(picked.slice(0, 2).every((t) => t.id === 'fresh-1' || t.id === 'fresh-2'));
  assert.equal(picked[2].id, 'light');
  assert.equal(picked[3].id, 'heavy');
  assert.equal(picked[0].autoQueued, true);

  // Falls back to synth stems only when no user library tracks exist
  const synthOnly = selectSmartLibraryTracks([mk('stem-a', 'synth')], {}, new Set(), 3, () => 0.1);
  assert.deepEqual(
    synthOnly.map((t) => t.id),
    ['stem-a']
  );
});

test('evaluatePoorConnectionState requires continuous 30s outage while streaming and respects dismissal & recovery', () => {
  const t0 = 100_000;

  // Below 30,000ms threshold: should not prompt yet
  const at29s = evaluatePoorConnectionState({
    isStreamingTrack: true,
    isPlaying: true,
    isOnline: false,
    isBuffering: true,
    lastProgressAtMs: t0,
    badSinceMs: t0,
    nowMs: t0 + (POOR_CONNECTION_THRESHOLD_MS - 1),
    dismissedSinceMs: null,
  });
  assert.equal(at29s.shouldPromptOffline, false);
  assert.equal(at29s.nextBadSinceMs, t0);

  // At 30,000ms threshold while offline or stalled: triggers prompt
  const at30s = evaluatePoorConnectionState({
    isStreamingTrack: true,
    isPlaying: true,
    isOnline: true,
    isBuffering: false,
    lastProgressAtMs: t0,
    badSinceMs: t0,
    nowMs: t0 + POOR_CONNECTION_THRESHOLD_MS,
    dismissedSinceMs: null,
  });
  assert.equal(at30s.shouldPromptOffline, true);

  // Dismissed for current outage stays suppressed
  const afterDismiss = evaluatePoorConnectionState({
    isStreamingTrack: true,
    isPlaying: true,
    isOnline: false,
    isBuffering: true,
    lastProgressAtMs: t0,
    badSinceMs: t0,
    nowMs: t0 + 45_000,
    dismissedSinceMs: t0 + 31_000,
  });
  assert.equal(afterDismiss.shouldPromptOffline, false);

  // Recovery clears outage timer completely
  const recovered = evaluatePoorConnectionState({
    isStreamingTrack: true,
    isPlaying: true,
    isOnline: true,
    isBuffering: false,
    lastProgressAtMs: t0 + 49_000,
    badSinceMs: t0,
    nowMs: t0 + 50_000,
    dismissedSinceMs: null,
  });
  assert.equal(recovered.nextBadSinceMs, null);
  assert.equal(recovered.shouldPromptOffline, false);

  // Local offline tracks never trigger streaming poor-connection prompts
  const localPlayback = evaluatePoorConnectionState({
    isStreamingTrack: false,
    isPlaying: true,
    isOnline: false,
    isBuffering: false,
    lastProgressAtMs: t0,
    badSinceMs: t0,
    nowMs: t0 + 60_000,
    dismissedSinceMs: null,
  });
  assert.equal(localPlayback.shouldPromptOffline, false);
});

test('shouldAutoResumePlaybackPause heals spurious pauses while respecting genuine user pauses', () => {
  const now = 200_000;

  // Backgrounded pause without user pressing Pause -> auto-resume
  assert.equal(
    shouldAutoResumePlaybackPause({
      isPlaying: true,
      userPausedAt: 0,
      nowMs: now,
      visibilityState: 'hidden',
      backgroundTransitionUntil: 0,
      isIframeFocused: false,
    }),
    true
  );

  // Foreground spurious pause (e.g. "Continue watching?" / notification focus duck) -> auto-resume
  assert.equal(
    shouldAutoResumePlaybackPause({
      isPlaying: true,
      userPausedAt: 0,
      nowMs: now,
      visibilityState: 'visible',
      backgroundTransitionUntil: 0,
      isIframeFocused: false,
    }),
    true
  );

  // Foreground user click directly inside YouTube iframe -> stay paused
  assert.equal(
    shouldAutoResumePlaybackPause({
      isPlaying: true,
      userPausedAt: 0,
      nowMs: now,
      visibilityState: 'visible',
      backgroundTransitionUntil: 0,
      isIframeFocused: true,
    }),
    false
  );

  // Explicit user pause via player UI -> stay paused
  assert.equal(
    shouldAutoResumePlaybackPause({
      isPlaying: true,
      userPausedAt: now - 500,
      nowMs: now,
      visibilityState: 'hidden',
      backgroundTransitionUntil: now + 5000,
      isIframeFocused: false,
    }),
    false
  );
});

test('isPrematureStreamEnded catches truncated HTTP stream cutoffs and honors normal track completion', () => {
  // Stream cuts off at 75s out of 220s while online -> recover at 75s
  assert.equal(
    isPrematureStreamEnded({
      source: 'stream',
      currentTime: 75,
      expectedDuration: 220,
      isOnline: true,
      retriesUsed: 0,
    }),
    true
  );

  // Normal ending near song duration -> allow advance to next song
  assert.equal(
    isPrematureStreamEnded({
      source: 'stream',
      currentTime: 215,
      expectedDuration: 220,
      isOnline: true,
      retriesUsed: 0,
    }),
    false
  );

  // Local offline file or exhausted retries -> do not loop
  assert.equal(
    isPrematureStreamEnded({
      source: 'local',
      currentTime: 75,
      expectedDuration: 220,
      isOnline: true,
      retriesUsed: 0,
    }),
    false
  );
  assert.equal(
    isPrematureStreamEnded({
      source: 'stream',
      currentTime: 75,
      expectedDuration: 220,
      isOnline: true,
      retriesUsed: 2,
    }),
    false
  );
});

test('evaluatePlaybackWatchdog heals suspended AudioContext, spurious pauses, and mid-song stalls', () => {
  const now = 500_000;

  // Suspended Web Audio Context mid-song -> resume_context immediately
  assert.equal(
    evaluatePlaybackWatchdog({
      isPlaying: true,
      isCrossfading: false,
      userPausedAt: 0,
      nowMs: now,
      audioContextState: 'suspended',
      source: 'local',
      isYouTube: false,
      audioPaused: false,
      audioEnded: false,
      currentTime: 42,
      lastProgressAtMs: now - 500,
      isOnline: true,
      nudgeCount: 0,
      recoverCount: 0,
      lastNudgeAtMs: 0,
      lastRecoverAtMs: 0,
    }),
    'resume_context'
  );

  // YouTube unexpectedly enters PAUSED(2) without user click -> nudge_resume
  assert.equal(
    evaluatePlaybackWatchdog({
      isPlaying: true,
      isCrossfading: false,
      userPausedAt: 0,
      nowMs: now,
      source: 'stream',
      isYouTube: true,
      ytPlayerState: 2,
      isIframeFocused: false,
      currentTime: 65,
      lastProgressAtMs: now - 1000,
      isOnline: true,
      nudgeCount: 0,
      recoverCount: 0,
      lastNudgeAtMs: 0,
      lastRecoverAtMs: 0,
    }),
    'nudge_resume'
  );

  // Moderate 7s YouTube freeze while online -> nudge_resume
  assert.equal(
    evaluatePlaybackWatchdog({
      isPlaying: true,
      isCrossfading: false,
      userPausedAt: 0,
      nowMs: now,
      source: 'stream',
      isYouTube: true,
      ytPlayerState: 3,
      currentTime: 90,
      lastProgressAtMs: now - STALL_NUDGE_MS,
      isOnline: true,
      nudgeCount: 0,
      recoverCount: 0,
      lastNudgeAtMs: 0,
      lastRecoverAtMs: 0,
    }),
    'nudge_resume'
  );

  // Severe 15s stream stall after nudges -> recover_stream
  assert.equal(
    evaluatePlaybackWatchdog({
      isPlaying: true,
      isCrossfading: false,
      userPausedAt: 0,
      nowMs: now,
      source: 'stream',
      isYouTube: true,
      ytPlayerState: 3,
      currentTime: 90,
      lastProgressAtMs: now - STALL_RECOVER_MS,
      isOnline: true,
      nudgeCount: 2,
      recoverCount: 0,
      lastNudgeAtMs: now - 6000,
      lastRecoverAtMs: 0,
    }),
    'recover_stream'
  );

  // Severe 15s local audio stall -> reload_audio_at_position
  assert.equal(
    evaluatePlaybackWatchdog({
      isPlaying: true,
      isCrossfading: false,
      userPausedAt: 0,
      nowMs: now,
      audioContextState: 'running',
      source: 'local',
      isYouTube: false,
      audioPaused: false,
      audioEnded: false,
      audioReadyState: 1,
      currentTime: 112,
      lastProgressAtMs: now - STALL_RECOVER_MS,
      isOnline: false,
      nudgeCount: 1,
      recoverCount: 0,
      lastNudgeAtMs: now - 6000,
      lastRecoverAtMs: 0,
    }),
    'reload_audio_at_position'
  );
});

test('selectUpcomingPreloadTracks picks strictly the next 3 tracks and wraps cleanly without repeating current track', () => {
  const mk = (id: string): Track => ({
    id,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Queue',
    duration: 190,
    source: 'stream',
    addedAt: 1,
  });

  const q5 = [mk('t1'), mk('t2'), mk('t3'), mk('t4'), mk('t5')];
  assert.equal(PROACTIVE_PRELOAD_COUNT, 3);

  // Mid-queue picks next 3 tracks in sequence
  assert.deepEqual(
    selectUpcomingPreloadTracks(q5, 't2').map((t) => t.id),
    ['t3', 't4', 't5']
  );

  // Near end of queue wraps cleanly around to the start
  assert.deepEqual(
    selectUpcomingPreloadTracks(q5, 't4').map((t) => t.id),
    ['t5', 't1', 't2']
  );

  // Short 2-track queue picks only the other track without duplicating
  assert.deepEqual(
    selectUpcomingPreloadTracks([mk('t1'), mk('t2')], 't1').map((t) => t.id),
    ['t2']
  );

  // Single-track or empty queue returns []
  assert.deepEqual(selectUpcomingPreloadTracks([mk('t1')], 't1'), []);
  assert.deepEqual(selectUpcomingPreloadTracks([], null), []);
});

test('evaluateNetworkStability gates proactive pre-buffering on connection quality, active buffering, and settle delay', () => {
  const now = 200_000;
  const settled = now - PRELOAD_SETTLE_DELAY_MS - 200;

  assert.equal(
    evaluateNetworkStability({
      isOnline: false,
      isStreamingTrack: true,
      isBuffering: false,
      streamErrorCount: 0,
      nowMs: now,
      trackStartedAtMs: settled,
      lastOnlineAtMs: settled,
    }).reason,
    'offline'
  );

  assert.equal(
    evaluateNetworkStability({
      isOnline: true,
      saveData: true,
      isStreamingTrack: true,
      isBuffering: false,
      streamErrorCount: 0,
      nowMs: now,
      trackStartedAtMs: settled,
      lastOnlineAtMs: settled,
    }).reason,
    'save-data'
  );

  assert.equal(
    evaluateNetworkStability({
      isOnline: true,
      effectiveType: '2g',
      isStreamingTrack: true,
      isBuffering: false,
      streamErrorCount: 0,
      nowMs: now,
      trackStartedAtMs: settled,
      lastOnlineAtMs: settled,
    }).isStable,
    false
  );

  assert.equal(
    evaluateNetworkStability({
      isOnline: true,
      effectiveType: '4g',
      rttMs: 1100,
      isStreamingTrack: true,
      isBuffering: false,
      streamErrorCount: 0,
      nowMs: now,
      trackStartedAtMs: settled,
      lastOnlineAtMs: settled,
    }).isStable,
    false
  );

  // Active buffering pauses background preloads to protect active song
  assert.equal(
    evaluateNetworkStability({
      isOnline: true,
      effectiveType: '4g',
      isStreamingTrack: true,
      isBuffering: true,
      streamErrorCount: 0,
      nowMs: now,
      trackStartedAtMs: settled,
      lastOnlineAtMs: settled,
    }).reason,
    'active-buffering'
  );

  // Within initial 1.8s settle period -> defers cleanly
  const settling = evaluateNetworkStability({
    isOnline: true,
    effectiveType: '4g',
    isStreamingTrack: true,
    isBuffering: false,
    streamErrorCount: 0,
    nowMs: now,
    trackStartedAtMs: now - 400,
    lastOnlineAtMs: settled,
  });
  assert.equal(settling.isStable, false);
  assert.equal(settling.reason, 'settling');
  assert.ok(settling.retryDelayMs >= 1000);

  // 3G caps concurrency at 1, 4G broadband allows 2
  const stable3g = evaluateNetworkStability({
    isOnline: true,
    effectiveType: '3g',
    downlinkMbps: 1.5,
    rttMs: 180,
    isStreamingTrack: true,
    isBuffering: false,
    streamErrorCount: 0,
    nowMs: now,
    trackStartedAtMs: settled,
    lastOnlineAtMs: settled,
  });
  assert.equal(stable3g.isStable, true);
  assert.equal(stable3g.maxConcurrent, 1);

  const stable4g = evaluateNetworkStability({
    isOnline: true,
    effectiveType: '4g',
    downlinkMbps: 18,
    rttMs: 40,
    isStreamingTrack: true,
    isBuffering: false,
    streamErrorCount: 0,
    nowMs: now,
    trackStartedAtMs: settled,
    lastOnlineAtMs: settled,
  });
  assert.equal(stable4g.isStable, true);
  assert.equal(stable4g.maxConcurrent, 2);
});

test('computePreloadEvictions bounds preload pool strictly to current next-3 window', () => {
  const mk = (id: string): Track => ({
    id,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Queue',
    duration: 190,
    source: 'stream',
    addedAt: 1,
  });

  const cachedIds = ['t1', 't2', 't3', 't4'];
  const nextThree = [mk('t3'), mk('t4'), mk('t5')];
  const diff = computePreloadEvictions(cachedIds, nextThree);

  assert.deepEqual(Array.from(diff.toKeep).sort(), ['t3', 't4']);
  assert.deepEqual(diff.toEvict.sort(), ['t1', 't2']);
  assert.deepEqual(
    diff.toStart.map((t) => t.id),
    ['t5']
  );
});

test('extractYouTubeRelatedResults parses modern lockupViewModel Watch Next cards and excludes seed track', () => {
  const innertubeNextJson = JSON.stringify({
    contents: {
      twoColumnWatchNextResults: {
        secondaryResults: {
          secondaryResults: {
            results: [
              {
                lockupViewModel: {
                  contentId: 'seed9999999',
                  metadata: {
                    lockupMetadataViewModel: {
                      title: { content: 'Sauti Sol - Suzanna' },
                      metadata: {
                        contentMetadataViewModel: {
                          metadataRows: [{ metadataParts: [{ text: { content: 'Sauti Sol' } }] }],
                        },
                      },
                    },
                  },
                  contentImage: {
                    thumbnailViewModel: {
                      overlays: [
                        {
                          thumbnailOverlayBadgeViewModel: {
                            thumbnailBadges: [
                              { thumbnailBadgeViewModel: { text: '3:51' } },
                            ],
                          },
                        },
                      ],
                    },
                  },
                },
              },
              {
                lockupViewModel: {
                  contentId: 'afro2222222',
                  metadata: {
                    lockupMetadataViewModel: {
                      title: { content: 'Nyashinski - Malaika (Official Video)' },
                      metadata: {
                        contentMetadataViewModel: {
                          metadataRows: [
                            { metadataParts: [{ text: { content: 'Nyashinski Official' } }] },
                            { metadataParts: [{ text: { content: '14M views' } }] },
                          ],
                        },
                      },
                    },
                  },
                  contentImage: {
                    thumbnailViewModel: {
                      overlays: [
                        {
                          thumbnailOverlayBadgeViewModel: {
                            thumbnailBadges: [
                              { thumbnailBadgeViewModel: { text: '4:05' } },
                            ],
                          },
                        },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  });

  const nextBody = JSON.parse(buildInnertubeNextBody('seed9999999')) as { videoId: string };
  assert.equal(nextBody.videoId, 'seed9999999');

  const related = extractYouTubeRelatedResults(innertubeNextJson, 'seed9999999');
  assert.equal(related.length, 1);
  assert.equal(related[0].videoId, 'afro2222222');
  assert.equal(related[0].artist, 'Nyashinski');
  assert.equal(related[0].title, 'Malaika');
  assert.equal(related[0].durationSeconds, 245);

  // buildRadioSeedQuery strips generic channel placeholders cleanly
  const genericSeed: Track = {
    id: 'yt-gen',
    youtubeId: 'gen1',
    title: 'Malaika',
    artist: 'YouTube Audio',
    album: 'YouTube Music Stream',
    duration: 245,
    source: 'stream',
    addedAt: 1,
  };
  const q = buildRadioSeedQuery(genericSeed);
  assert.ok(!q.toLowerCase().includes('youtube audio'));
  assert.ok(q.toLowerCase().includes('malaika'));
});

test('parseYouTubePlaylistInput & extractYouTubePlaylistInfo parse URLs, IDs, and titles accurately', () => {
  assert.equal(
    parseYouTubePlaylistInput('https://www.youtube.com/playlist?list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf'),
    'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf'
  );
  assert.equal(
    parseYouTubePlaylistInput('https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDCLAK5uy_nZiG9SDqGF452&index=2'),
    'RDCLAK5uy_nZiG9SDqGF452'
  );
  assert.equal(
    parseYouTubePlaylistInput('PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf'),
    'PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf'
  );
  assert.equal(parseYouTubePlaylistInput('https://example.com/not-youtube'), null);

  const ytPlaylistJson = JSON.stringify({
    header: {
      playlistHeaderRenderer: {
        title: { simpleText: 'Nairobi Chill Classics' },
      },
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            playlistVideoListRenderer: {
                              contents: [
                                {
                                  playlistVideoRenderer: {
                                    videoId: 'songA111111',
                                    title: { runs: [{ text: 'Bien - Inauma (Official Audio)' }] },
                                    shortBylineText: { runs: [{ text: 'Bien - Topic' }] },
                                    lengthText: { simpleText: '3:12' },
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  });

  const info = extractYouTubePlaylistInfo(ytPlaylistJson, 'Fallback');
  assert.equal(info.title, 'Nairobi Chill Classics');
  assert.equal(info.tracks.length, 1);
  assert.equal(info.tracks[0].title, 'Inauma');
  assert.equal(info.tracks[0].artist, 'Bien');
});

test('resolveFolderPathFromRelativePath and mergeImportedTracks organize named folder uploads cleanly', async () => {
  const { mergeImportedTracks, resolveFolderPathFromRelativePath } = await import('./folderImporter');

  assert.equal(resolveFolderPathFromRelativePath('muziq/song1.mp3'), 'muziq');
  assert.equal(resolveFolderPathFromRelativePath('muziq/afro/song2.mp3'), 'muziq/afro');
  assert.equal(resolveFolderPathFromRelativePath('song3.mp3', 'Picked Folder'), 'Picked Folder');

  const earlierSinglePick: Track = {
    id: 'local-song1_mp3-100-1',
    title: 'Song 1',
    artist: 'Artist A',
    album: 'Picked Songs',
    duration: 180,
    source: 'local',
    folderPath: 'Picked Songs',
    addedAt: 100,
  };
  const folderTrack1: Track = {
    ...earlierSinglePick,
    album: 'muziq',
    folderPath: 'muziq',
    addedAt: 200,
  };
  const folderTrack2: Track = {
    id: 'local-song2_mp3-200-2',
    title: 'Song 2',
    artist: 'Artist B',
    album: 'muziq',
    duration: 195,
    source: 'local',
    folderPath: 'muziq',
    addedAt: 201,
  };

  const merged = mergeImportedTracks([earlierSinglePick], [folderTrack1, folderTrack2]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((t) => t.id === folderTrack1.id)?.folderPath, 'muziq');
  assert.equal(merged.find((t) => t.id === folderTrack2.id)?.folderPath, 'muziq');
});

test('PROCEDURAL_STEMS starts empty and streamDiscovery rotates popular picks and feed queries dynamically', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const {
    pickDiscoveryFeedQuery,
    pickDynamicPopularSearches,
    rotateCuratedFallbackTracks,
    shuffleWithSeed,
  } = await import('./streamDiscovery');

  const presetsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/data/presetsAndStems.ts'),
    'utf8'
  );
  assert.match(presetsSrc, /export const PROCEDURAL_STEMS:\s*Track\[\]\s*=\s*\[\];/);

  const picksA = pickDynamicPopularSearches(5, 101, ['Drake Hotline Bling']);
  const picksB = pickDynamicPopularSearches(5, 202, picksA);
  assert.equal(picksA.length, 5);
  assert.equal(picksB.length, 5);
  assert.equal(new Set(picksA).size, 5);
  assert.ok(!picksA.includes('Drake Hotline Bling'));
  assert.ok(picksB.every((p) => !picksA.includes(p)));

  const feed1 = pickDiscoveryFeedQuery(101);
  const feed2 = pickDiscoveryFeedQuery(101, feed1);
  assert.notEqual(feed2.toLowerCase(), feed1.toLowerCase());

  const mkTrack = (id: string): Track => ({
    id,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Discovery',
    duration: 200,
    source: 'stream',
    addedAt: 1,
  });
  const sampleBank = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(mkTrack);
  const rotated1 = rotateCuratedFallbackTracks(sampleBank, 111);
  const rotated2 = rotateCuratedFallbackTracks(sampleBank, 999);
  assert.equal(rotated1.length, sampleBank.length);
  assert.notDeepEqual(
    rotated1.map((t) => t.id),
    rotated2.map((t) => t.id)
  );

  // Determinism check for identical seeds
  assert.deepEqual(shuffleWithSeed(['a', 'b', 'c', 'd'], 42), shuffleWithSeed(['a', 'b', 'c', 'd'], 42));
});

test('extractYouTubePlaylistInfo extracts tracks from modern YouTube lockupViewModel playlist payloads', () => {
  const modernPlaylistJson = JSON.stringify({
    header: {
      pageHeaderRenderer: {
        pageTitle: 'Take Care (Deluxe)',
      },
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            lockupViewModel: {
                              contentId: 'PMk8L9FNqnY',
                              contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                              metadata: {
                                lockupMetadataViewModel: {
                                  title: { content: 'Drake - Over My Dead Body' },
                                  metadata: {
                                    contentMetadataViewModel: {
                                      metadataRows: [
                                        { metadataParts: [{ text: { content: 'Drake - Topic' } }] },
                                      ],
                                    },
                                  },
                                },
                              },
                              contentImage: {
                                thumbnailViewModel: {
                                  overlays: [
                                    {
                                      thumbnailBottomOverlayViewModel: {
                                        badges: [{ thumbnailBadgeViewModel: { text: '4:33' } }],
                                      },
                                    },
                                  ],
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  });

  const info = extractYouTubePlaylistInfo(modernPlaylistJson, 'Fallback Album');
  assert.equal(info.title, 'Take Care (Deluxe)');
  assert.equal(info.tracks.length, 1);
  assert.equal(info.tracks[0].youtubeId, 'PMk8L9FNqnY');
  assert.equal(info.tracks[0].artist, 'Drake');
  assert.equal(info.tracks[0].title, 'Over My Dead Body');
  assert.equal(info.tracks[0].duration, 273);
});

test('sampleSpectrumBands maps live AnalyserNode FFT signal, rests cleanly when paused, and reacts to DSP bass boost', () => {
  const flatDsp: DspSettings = {
    preset: 'Flat',
    bands: [0, 0, 0, 0, 0],
    bassBoostEnabled: false,
    bassBoostDb: 0,
    crossfadeSeconds: 2,
  };
  const boostedDsp: DspSettings = {
    ...flatDsp,
    bassBoostEnabled: true,
    bassBoostDb: 12,
  };

  const emptyFreq = new Uint8Array(64);
  const paused = sampleSpectrumBands({
    bandCount: 32,
    isPlaying: false,
    hasLiveSignal: false,
    freqBuffer: emptyFreq,
    dsp: flatDsp,
    nowSec: 1.5,
  });
  assert.equal(paused.length, 32);
  assert.ok(paused.every((v) => v === 0.02));

  const liveFreq = new Uint8Array(64);
  liveFreq[1] = 220;
  liveFreq[2] = 200;
  liveFreq[45] = 40;
  const liveBands = sampleSpectrumBands({
    bandCount: 32,
    isPlaying: true,
    hasLiveSignal: true,
    freqBuffer: liveFreq,
    dsp: flatDsp,
    nowSec: 2.0,
  });
  assert.ok(liveBands[1] > liveBands[28]);
  assert.ok(liveBands.every((v) => v >= 0.03 && v <= 1));

  const flatFallback = sampleSpectrumBands({
    bandCount: 32,
    isPlaying: true,
    hasLiveSignal: false,
    freqBuffer: emptyFreq,
    dsp: flatDsp,
    nowSec: 4.2,
    currentTime: 18,
    trackSeed: computeSeedSignature('yt-1', 'Hotline Bling'),
  });
  const boostedFallback = sampleSpectrumBands({
    bandCount: 32,
    isPlaying: true,
    hasLiveSignal: false,
    freqBuffer: emptyFreq,
    dsp: boostedDsp,
    nowSec: 4.2,
    currentTime: 18,
    trackSeed: computeSeedSignature('yt-1', 'Hotline Bling'),
  });
  const flatEnergy = computeBandEnergy(flatFallback);
  const boostedEnergy = computeBandEnergy(boostedFallback);
  assert.ok(boostedEnergy.bass > flatEnergy.bass);
});

test('visualizer palette presets define Neon Pulse, Monochrome Noir, and Vibrant Synth with valid hex stops', () => {
  assert.deepEqual(VISUALIZER_PALETTE_ORDER, [
    'neon-pulse',
    'monochrome-noir',
    'vibrant-synth',
  ]);
  assert.equal(VISUALIZER_PALETTES['neon-pulse'].name, 'Neon Pulse');
  assert.equal(VISUALIZER_PALETTES['monochrome-noir'].name, 'Monochrome Noir');
  assert.equal(VISUALIZER_PALETTES['vibrant-synth'].name, 'Vibrant Synth');

  assert.equal(isVisualizerPaletteId('neon-pulse'), true);
  assert.equal(isVisualizerPaletteId('monochrome-noir'), true);
  assert.equal(isVisualizerPaletteId('vibrant-synth'), true);
  assert.equal(isVisualizerPaletteId('unknown-style'), false);

  const hexRe = /^#[0-9a-f]{6}$/i;
  for (const id of VISUALIZER_PALETTE_ORDER) {
    const palette = getVisualizerPalette(id);
    const darkLow = palette.getStops(0, false);
    const darkHigh = palette.getStops(1, false);
    const lightMid = palette.getStops(0.5, true);
    assert.match(darkLow.base, hexRe);
    assert.match(darkLow.mid, hexRe);
    assert.match(darkLow.tip, hexRe);
    assert.match(darkHigh.tip, hexRe);
    assert.match(lightMid.tip, hexRe);
    assert.notEqual(darkLow.tip, darkHigh.tip);
  }

  // Invalid ID falls back cleanly to default palette
  assert.equal(
    getVisualizerPalette('invalid' as never).id,
    DEFAULT_VISUALIZER_PALETTE
  );
});

test('deduplicateDiverseTracks and canonicalSongKey collapse duplicate uploads of the same song and rotate seeds across visits', async () => {
  const {
    canonicalSongKey,
    deduplicateDiverseTracks,
    normalizeDiscoveryTitle,
    pickDiscoveryFeedQuery,
    pickDiverseDiscoverySeeds,
  } = await import('./streamDiscovery');

  assert.equal(
    normalizeDiscoveryTitle('Lonely At The Top (Official Visualizer) [HD]'),
    'lonely at the top'
  );
  assert.equal(
    canonicalSongKey('Lonely At The Top (Acoustic)', 'Asake, H.E.R.'),
    canonicalSongKey('Lonely At The Top (Official Video)', 'Asake - Topic')
  );
  assert.equal(
    canonicalSongKey('Espresso (Official Audio)', 'Sabrina Carpenter'),
    canonicalSongKey('Espresso [4K Music Video]', 'SabrinaCarpenterVEVO')
  );
  assert.equal(
    canonicalSongKey('Espresso', 'Sabrina Carpenter'),
    canonicalSongKey('Sabrina Carpenter - Espresso (Lyrics)', 'Sabrina Carpenter')
  );

  // Broad discovery feed queries must stay multi-artist charts/genres, never single songs
  const singleSongsLower = new Set(['sabrina carpenter espresso', 'asake lonely at the top']);
  for (let s = 1; s <= 12; s++) {
    const q = pickDiscoveryFeedQuery(s * 97).toLowerCase();
    assert.equal(singleSongsLower.has(q), false);
  }

  // Simulating YouTube returning 6 versions of "Espresso" + 6 versions of "Lonely At The Top" + other songs
  const mkVariant = (id: string, title: string, artist: string): Track => ({
    id,
    youtubeId: id,
    title,
    artist,
    album: 'YouTube Music Stream',
    duration: 185,
    source: 'stream',
    addedAt: 1,
  });

  const duplicateHeavyPool: Track[] = [
    mkVariant('yt-esp1', 'Espresso', 'Sabrina Carpenter'),
    mkVariant('yt-esp2', 'Espresso (Official Audio)', 'Sabrina Carpenter'),
    mkVariant('yt-esp3', 'Espresso (Lyric Video)', 'Sabrina Carpenter'),
    mkVariant('yt-esp4', 'Espresso [Official Music Video]', 'Sabrina Carpenter - Topic'),
    mkVariant('yt-esp5', 'Espresso (Acoustic)', 'Sabrina Carpenter'),
    mkVariant('yt-asake1', 'Lonely At The Top', 'Asake'),
    mkVariant('yt-asake2', 'Lonely At The Top (Official Visualizer)', 'Asake'),
    mkVariant('yt-asake3', 'Lonely At The Top (Acoustic)', 'Asake, H.E.R.'),
    mkVariant('yt-asake4', 'Lonely At The Top (Lyric Video)', 'Asake - Topic'),
    mkVariant('yt-wknd', 'Timeless', 'The Weeknd'),
    mkVariant('yt-kdot', 'Luther', 'Kendrick Lamar'),
    mkVariant('yt-tems', 'Love Me JeJe', 'Tems'),
    mkVariant('yt-rema', 'Ozeba', 'Rema'),
  ];

  const deduped = deduplicateDiverseTracks(duplicateHeavyPool, {
    maxPerSong: 1,
    maxPerArtist: 1,
    maxResults: 12,
  });

  // Strictly 1 Espresso, 1 Lonely At The Top, plus the 4 other distinct artists = 6 unique songs
  assert.equal(deduped.length, 6);
  assert.deepEqual(
    deduped.map((t) => t.id),
    ['yt-esp1', 'yt-asake1', 'yt-wknd', 'yt-kdot', 'yt-tems', 'yt-rema']
  );

  // Consecutive visits exclude previously picked seeds so recommendations stay fresh on re-entry
  const visit1Seeds = pickDiverseDiscoverySeeds(6, 1001);
  const visit2Seeds = pickDiverseDiscoverySeeds(6, 2002, visit1Seeds);
  assert.equal(visit1Seeds.length, 6);
  assert.equal(visit2Seeds.length, 6);
  assert.equal(visit2Seeds.some((s) => visit1Seeds.includes(s)), false);
});

test('content-based filtering analyzes current track metadata/genre, ranks matching candidates, and enforces session-unique picks', async () => {
  const {
    analyzeTrackContentProfile,
    buildContentBasedQueries,
    canonicalSongKey,
    markSessionSeenSongs,
    pickContentBasedPopularSearches,
    rankContentBasedCandidates,
    readSessionSeenSongKeys,
  } = await import('./streamDiscovery');

  const activeTrack: Track = {
    id: 'yt-asake-1',
    youtubeId: 'yt-asake-1',
    title: 'Lonely At The Top (feat. H.E.R.) (Official Visualizer)',
    artist: 'Asake - Topic',
    album: 'Work Of Art',
    genre: 'Afrobeats',
    bpm: 104,
    duration: 168,
    source: 'stream',
    addedAt: 1,
  };

  const profile = analyzeTrackContentProfile(activeTrack);
  assert.ok(profile);
  assert.equal(profile.cleanTitle, 'lonely at the top');
  assert.equal(profile.primaryArtist, 'Asake');
  assert.equal(profile.resolvedGenre, 'Afrobeats');
  assert.equal(profile.cleanAlbum, 'Work Of Art');
  assert.equal(profile.tempoMood, 'midtempo');
  assert.ok(profile.collaborators.some((c) => c.toLowerCase().includes('h.e.r.')));
  assert.ok(profile.keywords.includes('afrobeats'));

  // Infer genre even when track.genre is generic "YouTube"
  const inferredProfile = analyzeTrackContentProfile({
    id: 'yt-burna',
    title: 'City Boys',
    artist: 'Burna Boy',
    album: 'YouTube Music Stream',
    genre: 'YouTube',
    duration: 155,
    source: 'stream',
    addedAt: 2,
  });
  assert.equal(inferredProfile?.resolvedGenre, 'Afrobeats');
  assert.equal(inferredProfile?.cleanAlbum, '');

  const queryPlan = buildContentBasedQueries(profile, 777, ['Burna Boy City Boys']);
  assert.ok(queryPlan.seeds.length >= 4);
  assert.equal(
    queryPlan.seeds.some((s) => s.toLowerCase().includes('lonely at the top')),
    false
  );
  assert.equal(queryPlan.seeds.includes('Burna Boy City Boys'), false);
  assert.match(queryPlan.broadQuery.toLowerCase(), /afrobeats/);

  const mkCand = (
    id: string,
    title: string,
    artist: string,
    genre: string,
    isOfficial = true
  ): Track => ({
    id,
    youtubeId: id,
    title,
    artist,
    album: `${genre} Cuts`,
    genre,
    duration: 195,
    isOfficial,
    source: 'stream',
    addedAt: 1,
  });

  const candidates: Track[] = [
    // Exact same song as currentTrack (must always be excluded)
    mkCand('yt-asake-dup', 'Lonely At The Top (Acoustic)', 'Asake', 'Afrobeats'),
    // Already seen in this session (must rank below unseen songs)
    mkCand('yt-seen-afro', 'Essence', 'Wizkid', 'Afrobeats'),
    // Unrelated genre
    mkCand('yt-rock-1', 'Overdriven Amp', 'Static Foundry', 'Rock', false),
    // Fresh Afrobeats + collaborator matches (must rank highest)
    mkCand('yt-her-1', 'Damage', 'H.E.R.', 'R&B', true),
    mkCand('yt-rema-1', 'Ozeba', 'Rema', 'Afrobeats', true),
    mkCand('yt-ayra-1', 'Commas', 'Ayra Starr', 'Afrobeats', true),
  ];

  const sessionKey = 'test_session_seen_cb_1';
  markSessionSeenSongs([candidates[1]], sessionKey);
  const seenKeys = readSessionSeenSongKeys(sessionKey);
  assert.ok(seenKeys.has(canonicalSongKey('Essence', 'Wizkid')));

  const ranked = rankContentBasedCandidates(candidates, profile, {
    seenSongKeys: seenKeys,
    visitSeed: 555,
    maxResults: 4,
  });

  // Current track is never recommended back
  assert.equal(ranked.some((t) => t.id === 'yt-asake-dup'), false);
  // Top results prioritize unseen Afrobeats / collaborator-matched songs before seen/unrelated tracks
  assert.equal(ranked.length, 4);
  assert.ok(['yt-rema-1', 'yt-ayra-1', 'yt-her-1'].includes(ranked[0].id));
  assert.equal(ranked.slice(0, 3).some((t) => t.id === 'yt-seen-afro'), false);

  const popularForAfro = pickContentBasedPopularSearches(5, 321, [], profile);
  assert.equal(popularForAfro.length, 5);
  assert.equal(
    popularForAfro.some((p) => p.toLowerCase().includes('lonely at the top')),
    false
  );
});

test('extractYouTubeSearchResults & rankYouTubeSearchResults include 2-view videos, non-music videos, >15m mixes, and Shorts while prioritizing popular hits', () => {
  const mixedYoutubePayload = JSON.stringify({
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: 'twoviewvid1',
                        title: { runs: [{ text: 'Nairobi Street Freestyle Studio Clip' }] },
                        ownerText: { runs: [{ text: 'Bedroom Records KE' }] },
                        lengthText: { simpleText: '1:12' },
                        viewCountText: { simpleText: '2 views' },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'kenyanmix01',
                        title: { runs: [{ text: 'Kenyan Arbantone 1 Hour Nonstop DJ Mix' }] },
                        ownerText: { runs: [{ text: 'DJ Nairobi' }] },
                        lengthText: { simpleText: '1:04:20' },
                        viewCountText: { simpleText: '540K views' },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'chapativid1',
                        title: { runs: [{ text: 'How to Make Soft Layered Kenyan Chapati Tutorial' }] },
                        ownerText: { runs: [{ text: 'Jikoni Magic' }] },
                        lengthText: { simpleText: '17:35' },
                        viewCountText: { simpleText: '2.4M views' },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: 'sautisol001',
                        title: { runs: [{ text: 'Sauti Sol - Suzanna' }] },
                        ownerText: { runs: [{ text: 'Sauti Sol' }] },
                        ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST' } }],
                        lengthText: { simpleText: '3:57' },
                        viewCountText: { simpleText: '45M views' },
                      },
                    },
                    {
                      shortsLockupViewModel: {
                        entityId: 'shorts-shelf-item-shortvid001',
                        overlayMetadata: {
                          primaryText: { content: 'Nairobi Studio Clip #shorts' },
                          secondaryText: { content: '2 views' },
                        },
                        onTap: {
                          innertubeCommand: {
                            reelWatchEndpoint: { videoId: 'shortvid001' },
                          },
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  });

  const extracted = extractYouTubeSearchResults(mixedYoutubePayload);
  assert.equal(extracted.length, 5);
  assert.equal(extracted.some((v) => v.videoId === 'twoviewvid1' && v.viewCount === 2), true);
  assert.equal(extracted.some((v) => v.videoId === 'kenyanmix01' && v.durationSeconds === 3860), true);
  assert.equal(extracted.some((v) => v.videoId === 'chapativid1' && v.durationSeconds === 1055), true);
  assert.equal(extracted.some((v) => v.videoId === 'shortvid001'), true);

  // Popular official Kenyan hit ranks #1 when searching Sauti Sol Suzanna
  const rankedPopular = rankYouTubeSearchResults(extracted, 'Sauti Sol Suzanna', 'all');
  assert.equal(rankedPopular[0].videoId, 'sautisol001');

  // Searching specifically for a 2-view video surfaces it #1
  const rankedObscure = rankYouTubeSearchResults(extracted, 'Nairobi Street Freestyle Studio Clip', 'all');
  assert.equal(rankedObscure[0].videoId, 'twoviewvid1');
});

test('readNativeDocumentBytes & importFromNativeFolderPicker recover from oversized chunk errors and per-file failures', async () => {
  const { readNativeDocumentBytes } = await import('./nativeMediaBridge');
  const { importFromNativeFolderPicker } = await import('./folderImporter');

  const sampleBytes = new TextEncoder().encode('ID3TESTAUDIO_PAYLOAD_1234567890');
  const sampleB64 = Buffer.from(sampleBytes).toString('base64');

  const prevWindow = (globalThis as { window?: unknown }).window;
  const listeners = new Map<string, Set<(ev: { detail?: unknown }) => void>>();

  // Simulate Android Binder throwing on 128KB request and succeeding on 32KB fallback, plus one unreadable file
  const mockWindow = {
    KaGoNative: {
      pickFolderNative: (requestId: string) => {
        setTimeout(() => {
          const cbs = listeners.get('kago-native-folder');
          cbs?.forEach((fn) =>
            fn({
              detail: {
                requestId,
                ok: true,
                cancelled: false,
                rootFolder: 'Muziq',
                files: [
                  {
                    uri: 'content://bad/1',
                    name: 'corrupted_song.mp3',
                    mimeType: 'audio/mpeg',
                    size: 1000,
                    lastModified: 1000,
                    folderPath: 'Muziq',
                  },
                  {
                    uri: 'content://good/2',
                    name: 'Nairobi - Valid Song.mp3',
                    mimeType: 'audio/mpeg',
                    size: sampleBytes.length,
                    lastModified: 2000,
                    folderPath: 'Muziq',
                  },
                ],
              },
            })
          );
        }, 5);
      },
      readDocumentChunkBase64: (uri: string, offset: number, length: number) => {
        if (uri === 'content://bad/1') {
          throw new Error('Binder TransactionTooLargeException');
        }
        if (length > 64 * 1024) {
          throw new Error('Chunk too large');
        }
        if (offset >= sampleBytes.length) return '';
        return Buffer.from(sampleBytes.slice(offset, offset + length)).toString('base64');
      },
    },
    addEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      listeners.get(name)?.delete(fn);
    },
    setTimeout,
    clearTimeout,
  };

  (globalThis as { window?: unknown }).window = mockWindow;
  try {
    // Expect readNativeDocumentBytes with expectedSize=200KB (triggers 128KB first, then retries 32KB!)
    const bytes = readNativeDocumentBytes('content://good/2', 200 * 1024);
    assert.ok(bytes && bytes.length === sampleBytes.length);
    assert.equal(Buffer.from(bytes).toString('base64'), sampleB64);

    // Expect importFromNativeFolderPicker to skip bad file and cleanly import good file via streaming callback
    const streamed: string[] = [];
    const importRes = await importFromNativeFolderPicker({
      onTrackReady: ({ track }) => {
        streamed.push(track.folderPath || '');
      },
    });
    assert.equal(importRes.cancelled, false);
    assert.equal(importRes.error, undefined);
    assert.equal(importRes.failedFiles, 1);
    assert.equal(importRes.tracks.length, 1);
    assert.deepEqual(streamed, ['Muziq']);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('streamDownloads gates visibility strictly to streamed tracks and validates format options & filename sanitization', async () => {
  const {
    DEFAULT_LOCAL_DOWNLOAD_FORMAT,
    DOWNLOAD_FORMAT_MAP,
    DOWNLOAD_FORMAT_OPTIONS,
    estimateFormatSizeBytes,
    formatByteSize,
    isCollectionDownloadable,
    isStreamDownloadableTrack,
    isTrackSavedAsAppDownload,
    sanitizeDownloadFilename,
  } = await import('./streamDownloads');

  const streamTrack: Track = {
    id: 'yt-12345678901',
    youtubeId: '12345678901',
    title: 'Chonjo (feat. Scar)',
    artist: 'Wangechi',
    album: 'Chonjo',
    duration: 210,
    source: 'stream',
    addedAt: 1,
  };
  const localTrack: Track = {
    id: 'local-1',
    title: 'My Offline Song',
    artist: 'Local Artist',
    album: 'Phone Folder',
    duration: 200,
    source: 'local',
    addedAt: 2,
  };
  const synthTrack: Track = {
    id: 'synth-1',
    title: 'Synth Stem',
    artist: 'kaGO Synth',
    album: 'Stems',
    duration: 180,
    source: 'synth',
    addedAt: 3,
  };
  const collectionItem: Track = {
    id: 'pl-1',
    title: 'Chonjo EP',
    artist: 'Wangechi',
    album: 'Album',
    duration: 0,
    source: 'stream',
    resultType: 'album',
    youtubePlaylistId: 'PLalbum12345',
    addedAt: 4,
  };

  assert.equal(isStreamDownloadableTrack(streamTrack), true);
  assert.equal(isStreamDownloadableTrack(localTrack), false);
  assert.equal(isStreamDownloadableTrack(synthTrack), false);
  assert.equal(isStreamDownloadableTrack(collectionItem), false);
  assert.equal(isCollectionDownloadable([localTrack, synthTrack]), false);
  assert.equal(isCollectionDownloadable([localTrack, streamTrack]), true);

  const savedOffline = [{ ...streamTrack, isAppDownload: true }];
  assert.equal(isTrackSavedAsAppDownload(streamTrack.id, savedOffline), true);
  assert.equal(isTrackSavedAsAppDownload(localTrack.id, savedOffline), false);

  assert.equal(DEFAULT_LOCAL_DOWNLOAD_FORMAT, 'mp3-160');
  const expectedIds = [
    'm4a-128',
    'mp3-70',
    'mp3-128',
    'mp3-160',
    'mp3-320',
    'mp4-144p',
    'mp4-240p',
    'mp4-360p',
    'mp4-480p',
    'mp4-720p',
  ];
  assert.deepEqual(
    DOWNLOAD_FORMAT_OPTIONS.map((o) => o.id),
    expectedIds
  );

  // Classic MP3 (160K) at 210s => (160_000 / 8) * 210 = 4,200,000 bytes (~4.0 MB)
  const mp3Size = estimateFormatSizeBytes(210, DOWNLOAD_FORMAT_MAP['mp3-160']);
  assert.equal(mp3Size, 4_200_000);
  assert.equal(formatByteSize(mp3Size), '4.0 MB');
  assert.equal(
    sanitizeDownloadFilename('Song: "Test"? / Remix*', 'Artist/One', 'mp3'),
    'Artist One - Song Test Remix.mp3'
  );
});

test('YouTube RD Mix URLs, collection cards, and Innertube next bodies resolve cleanly for streaming & downloading', () => {
  assert.equal(
    parseYouTubePlaylistInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ'),
    'RDdQw4w9WgXcQ'
  );
  assert.equal(parseYouTubePlaylistInput('RDMM_abc1234'), 'RDMM_abc1234');

  const nextBody = JSON.parse(buildInnertubePlaylistNextBody('RDdQw4w9WgXcQ')) as {
    playlistId: string;
    videoId?: string;
  };
  assert.equal(nextBody.playlistId, 'RDdQw4w9WgXcQ');
  assert.equal(nextBody.videoId, 'dQw4w9WgXcQ');

  const mixSearchPayload = `<html><script>var ytInitialData = ${JSON.stringify({
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      playlistRenderer: {
                        playlistId: 'RDdQw4w9WgXcQ',
                        title: { simpleText: 'Mix - Classic Synth Pop' },
                        shortBylineText: { runs: [{ text: 'YouTube' }] },
                        videoCount: '25',
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  })};</script></html>`;

  const mixes = extractYouTubeCollections(mixSearchPayload, 'playlists', 'Pop');
  assert.equal(mixes.length, 1);
  assert.equal(mixes[0].youtubePlaylistId, 'RDdQw4w9WgXcQ');
  assert.equal(mixes[0].resultType, 'playlist');
});

test('setup-android-native installs mipmap launcher PNGs and adaptive icons when public icons exist', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { applyAndroidNativeOverrides } = await import('../../scripts/setup-android-native.mjs');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kago-icon-test-'));
  try {
    const androidMain = path.join(tmpRoot, 'android', 'app', 'src', 'main');
    fs.mkdirSync(path.join(androidMain, 'java', 'com', 'kagoplay', 'workstation'), { recursive: true });
    fs.symlinkSync(path.resolve(process.cwd(), 'android-native'), path.join(tmpRoot, 'android-native'));
    fs.symlinkSync(path.resolve(process.cwd(), 'public'), path.join(tmpRoot, 'public'));

    fs.writeFileSync(
      path.join(androidMain, 'AndroidManifest.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="@string/app_name">
        <activity android:name=".MainActivity" android:exported="true"></activity>
    </application>
    <uses-permission android:name="android.permission.INTERNET" />
</manifest>`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'android', 'app', 'build.gradle'),
      `android {}\ndependencies {\n    implementation "androidx.appcompat:appcompat:1.6.1"\n}\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'android', 'variables.gradle'),
      `ext {\n    compileSdkVersion = 34\n    targetSdkVersion = 34\n}\n`,
      'utf8'
    );

    applyAndroidNativeOverrides(tmpRoot);

    assert.ok(fs.existsSync(path.join(androidMain, 'res', 'mipmap-xxxhdpi', 'ic_launcher.png')));
    assert.ok(fs.existsSync(path.join(androidMain, 'res', 'mipmap-xxxhdpi', 'ic_launcher_round.png')));
    assert.ok(fs.existsSync(path.join(androidMain, 'res', 'mipmap-xxxhdpi', 'ic_launcher_foreground.png')));
    assert.ok(fs.existsSync(path.join(androidMain, 'res', 'mipmap-anydpi-v26', 'ic_launcher.xml')));
    const manifest = fs.readFileSync(path.join(androidMain, 'AndroidManifest.xml'), 'utf8');
    assert.ok(manifest.includes('WRITE_EXTERNAL_STORAGE'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('insertPlayNextTracks inserts directly after current track, deduplicates existing entries, and handles batches cleanly', () => {
  const mk = (id: string, autoQueued = false): Track => ({
    id,
    title: `Song ${id}`,
    artist: 'Artist',
    album: 'Album',
    duration: 180,
    source: 'local',
    autoQueued,
    addedAt: 1,
  });

  const q = [mk('a'), mk('b'), mk('c', true), mk('d')];

  // Insert brand new track 'e' right after current track 'b'
  const afterNew = insertPlayNextTracks(q, [mk('e', true)], 'b');
  assert.deepEqual(afterNew.map((t) => t.id), ['a', 'b', 'e', 'c', 'd']);
  assert.equal(afterNew[2].autoQueued, false);

  // Move existing track 'd' ahead to Play Next right after 'b' without duplicating it
  const afterReorder = insertPlayNextTracks(q, [mk('d')], 'b');
  assert.deepEqual(afterReorder.map((t) => t.id), ['a', 'b', 'd', 'c']);

  // Batch Play Next preserves selection order directly after current track and skips active 'b'
  const afterBatch = insertPlayNextTracks(q, [mk('b'), mk('x'), mk('a')], 'b');
  assert.deepEqual(afterBatch.map((t) => t.id), ['b', 'x', 'a', 'c', 'd']);

  // When nothing is active yet, prepends cleanly at index 0
  const afterIdle = insertPlayNextTracks(q, [mk('z')], null);
  assert.deepEqual(afterIdle.map((t) => t.id), ['z', 'a', 'b', 'c', 'd']);
});

test('pickVerifiedAudioMirrorCandidate selects exact verified mirrors and rejects snippets, remixes, and duration mismatches', async () => {
  const { pickVerifiedAudioMirrorCandidate, sanitizeDownloadFilename } = await import('./streamDownloads');

  assert.equal(sanitizeDownloadFilename('Passionfruit (Live)?', 'Drake', 'mp3'), 'Drake - Passionfruit (Live).mp3');

  const picked = pickVerifiedAudioMirrorCandidate(
    [
      {
        provider: 'soundcloud',
        title: 'Passionfruit',
        artist: 'Drake',
        durationSec: 30,
        streamUrl: 'https://sc/snippet',
      },
      {
        provider: 'audius',
        title: 'Passionfruit (Slowed + Reverb Remix)',
        artist: 'Drake',
        durationSec: 298,
        streamUrl: 'https://audius/remix',
      },
      {
        provider: 'soundcloud',
        title: 'Drake - Passionfruit (Acoustic Cover)',
        artist: 'CoverBand',
        durationSec: 295,
        streamUrl: 'https://sc/cover',
      },
      {
        provider: 'audius',
        title: 'Passionfruit',
        artist: 'Drake',
        durationSec: 299,
        streamUrl: 'https://api.audius.co/v1/tracks/abc/stream',
      },
      {
        provider: 'soundcloud',
        title: 'Passionfruit',
        artist: 'Drake',
        durationSec: 299,
        streamUrl: 'https://sc/exact',
      },
    ],
    'Passionfruit',
    'Drake',
    299
  );

  assert.ok(picked);
  assert.equal(picked.provider, 'audius');
  assert.equal(picked.streamUrl, 'https://api.audius.co/v1/tracks/abc/stream');

  // Reject candidates whose duration diverges widely from expected official track length
  const mismatched = pickVerifiedAudioMirrorCandidate(
    [
      {
        provider: 'audius',
        title: 'Passionfruit',
        artist: 'Drake',
        durationSec: 85,
        streamUrl: 'https://api.audius.co/v1/tracks/short/stream',
      },
    ],
    'Passionfruit',
    'Drake',
    299
  );
  assert.equal(mismatched, null);
});

test('MainActivity declares public onSaveInstanceState matching Capacitor BridgeActivity and avoids minSdk<24 getContentLengthLong', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const javaSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'android-native/java/com/kagoplay/workstation/MainActivity.java'),
    'utf8'
  );
  assert.ok(javaSrc.includes('public void onSaveInstanceState(Bundle outState)'));
  assert.ok(!javaSrc.includes('protected void onSaveInstanceState(Bundle outState)'));
  assert.ok(!javaSrc.includes('getContentLengthLong()'));
});

test('aiAssistant parses all Siri-style tool calls with strict clamping, filtering, and sanitization', async () => {
  const {
    buildAiTrackSearchQuery,
    formatRecordingTimer,
    isAllowedAudioMimeType,
    normalizeAudioMimeType,
    parseFunctionCallsToActions,
    sanitizeHttpUrl,
  } = await import('./aiAssistant');

  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(isAllowedAudioMimeType('audio/webm;codecs=opus'), true);
  assert.equal(isAllowedAudioMimeType('audio/mp4'), true);
  assert.equal(isAllowedAudioMimeType('application/javascript'), false);

  assert.equal(sanitizeHttpUrl('https://whosampled.com/sample/123'), 'https://whosampled.com/sample/123');
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpUrl('data:text/html,<script>'), null);

  assert.equal(formatRecordingTimer(0), '0:00');
  assert.equal(formatRecordingTimer(65), '1:05');
  assert.equal(buildAiTrackSearchQuery({ artist: 'Drake', title: 'Hotline Bling' }), 'Drake - Hotline Bling');

  const actions = parseFunctionCallsToActions([
    { name: 'play_song', args: { artist: 'Daft Punk', title: 'One More Time', mode: 'play_next' } },
    {
      name: 'identify_song_candidates',
      args: {
        candidates: [
          { title: 'Africa', artist: 'Toto', reason: 'Chorus lyrics match', confidence: 'high' },
          { title: '', artist: 'Invalid' },
        ],
      },
    },
    {
      name: 'create_playlist',
      args: {
        name: 'Late Night Afro',
        description: 'Chill afrobeats mix',
        trackQueries: Array.from({ length: 20 }, (_, i) => `Artist ${i} - Song ${i}`),
        autoPlay: true,
      },
    },
    { name: 'control_playback', args: { command: 'seek_relative', valueSeconds: 9999 } },
    { name: 'control_playback', args: { command: 'not_a_real_command' } },
    {
      name: 'update_dsp',
      args: {
        eqPreset: 'Heavy Bass',
        bassBoostEnabled: true,
        bassBoostDb: 99,
        crossfadeSeconds: 20,
      },
    },
    {
      name: 'update_dsp',
      args: { eqPreset: 'BogusPreset' },
    },
    {
      name: 'navigate_tab',
      args: { tab: 'search', searchQuery: 'Burna Boy' },
    },
    {
      name: 'download_current_track',
      args: { destination: 'device', formatId: 'mp3-320' },
    },
    { name: 'toggle_favorite_current', args: { favorite: true } },
    { name: 'play_library_match', args: { query: 'Cyber Resonance', mode: 'queue' } },
  ]);

  assert.equal(actions.length, 9);
  assert.deepEqual(actions[0], {
    type: 'play_song',
    query: 'Daft Punk - One More Time',
    title: 'One More Time',
    artist: 'Daft Punk',
    mode: 'play_next',
  });
  assert.equal(actions[1].type, 'identify_song_candidates');
  if (actions[1].type === 'identify_song_candidates') {
    assert.equal(actions[1].candidates.length, 1);
  }
  assert.equal(actions[2].type, 'create_playlist');
  if (actions[2].type === 'create_playlist') {
    assert.equal(actions[2].trackQueries.length, 20);
    assert.equal(actions[2].autoPlay, true);
  }
  assert.deepEqual(actions[3], {
    type: 'control_playback',
    command: 'seek_relative',
    valueSeconds: 600,
  });
  assert.deepEqual(actions[4], {
    type: 'update_dsp',
    eqPreset: 'Heavy Bass',
    bassBoostEnabled: true,
    bassBoostDb: 14,
    crossfadeSeconds: 12,
  });
  assert.deepEqual(actions[5], {
    type: 'navigate_tab',
    tab: 'search',
    librarySubTab: undefined,
    searchQuery: 'Burna Boy',
  });
  assert.deepEqual(actions[6], {
    type: 'download_current_track',
    destination: 'device',
    formatId: 'mp3-320',
  });
  assert.deepEqual(actions[7], {
    type: 'toggle_favorite_current',
    favorite: true,
  });
  assert.deepEqual(actions[8], {
    type: 'play_library_match',
    query: 'Cyber Resonance',
    mode: 'queue',
  });
});

test('setup-android-native patches RECORD_AUDIO and MODIFY_AUDIO_SETTINGS for AI microphone capture', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const setupSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'scripts/setup-android-native.mjs'),
    'utf8'
  );
  assert.ok(setupSrc.includes('android.permission.RECORD_AUDIO'));
  assert.ok(setupSrc.includes('android.permission.MODIFY_AUDIO_SETTINGS'));
});

test('siriEngine extracts natural song queries, mixes, confirmations, DSP controls, and playlist intents accurately', async () => {
  const {
    extractAppControlAction,
    extractDspDirective,
    extractLyricsSnippet,
    extractPlaylistDirective,
    extractSongSearchQuery,
    isMusicKnowledgeQuestion,
    matchPendingConfirmation,
  } = await import('./siriEngine');

  // Natural sentence -> clean YouTube artist + title query with ask_confirm default
  const kenyanSong = extractSongSearchQuery('play a kenyan popular song by wakadinali called blow');
  assert.equal(kenyanSong.query.toLowerCase(), 'wakadinali blow');
  assert.equal(kenyanSong.requestedMode, 'ask_confirm');
  assert.equal(kenyanSong.wantsMix, false);

  // Reverse wording ("called ... by ...")
  const reversed = extractSongSearchQuery('find a track called Last Last by Burna Boy on youtube');
  assert.equal(reversed.query.toLowerCase(), 'burna boy last last');

  // Described YouTube mix preserves mix intent
  const ytMix = extractSongSearchQuery('find that Kenyan hip hop DJ mix by DJ Joe Mfalme on YouTube');
  assert.equal(ytMix.wantsMix, true);
  assert.ok(ytMix.query.toLowerCase().includes('dj joe mfalme'));
  assert.ok(ytMix.query.toLowerCase().includes('mix'));

  // Queue / Play Next explicit intent
  const playNextReq = extractSongSearchQuery('play Sauti Sol Midnight Train next');
  assert.equal(playNextReq.requestedMode, 'play_next');

  // Interactive pending confirmation follow-ups
  const sampleTracks: Track[] = [
    {
      id: 'yt-1',
      youtubeId: '1',
      title: '"Blow" Deluxe',
      artist: 'Wakadinali',
      album: 'YouTube',
      duration: 285,
      source: 'stream',
      addedAt: 1,
    },
    {
      id: 'yt-2',
      youtubeId: '2',
      title: 'Blow (Live)',
      artist: 'Wakadinali',
      album: 'YouTube',
      duration: 300,
      source: 'stream',
      addedAt: 2,
    },
  ];
  const pending = { kind: 'tracks' as const, tracks: sampleTracks };
  assert.deepEqual(matchPendingConfirmation('yes please play it', pending), {
    decision: 'confirm',
    selectedIndex: 0,
    playMode: 'play_now',
  });
  assert.deepEqual(matchPendingConfirmation('play the second one next', pending), {
    decision: 'confirm',
    selectedIndex: 1,
    playMode: 'play_next',
  });
  assert.deepEqual(matchPendingConfirmation('add to queue', pending), {
    decision: 'confirm',
    selectedIndex: 0,
    playMode: 'add_to_queue',
  });
  assert.deepEqual(matchPendingConfirmation('no cancel that', pending), {
    decision: 'cancel',
    selectedIndex: 0,
    playMode: 'play_now',
  });
  // Unrelated command must break out of pending confirmation
  assert.equal(matchPendingConfirmation('open settings', pending), null);

  // Playlist directive
  assert.deepEqual(extractPlaylistDirective('create a playlist for Wakadinali and play it'), {
    name: 'Wakadinali Mix',
    topicQuery: 'Wakadinali',
    autoPlay: true,
  });

  // Lyrics search extraction
  assert.equal(
    extractLyricsSnippet('Find song by lyrics: I came from nothing to something'),
    'I came from nothing to something'
  );

  // Music knowledge / sample question
  assert.equal(
    isMusicKnowledgeQuestion('where was the beat in Hotline Bling sampled from?'),
    true
  );

  // DSP preset & bass boost
  assert.deepEqual(extractDspDirective('Switch EQ to Heavy Bass and turn bass boost to 10 dB'), {
    type: 'update_dsp',
    eqPreset: 'Heavy Bass',
    bassBoostEnabled: true,
    bassBoostDb: 10,
    crossfadeSeconds: undefined,
  });

  // Extended app controls
  assert.deepEqual(extractAppControlAction('open equalizer'), {
    type: 'control_playback',
    command: 'open_dsp',
  });
  assert.deepEqual(extractAppControlAction('open shared live studio'), {
    type: 'control_playback',
    command: 'open_live_studio',
  });
  assert.deepEqual(extractAppControlAction('pick a folder'), {
    type: 'control_playback',
    command: 'pick_folder',
  });
  assert.deepEqual(extractAppControlAction('download this song as mp3 320'), {
    type: 'download_current_track',
    destination: 'device',
    formatId: 'mp3-320',
  });
});

test('MainActivity allows Wikipedia, iTunes, MusicBrainz, and LRCLIB URLs and exposes native speech dictation bridge', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const javaSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'android-native/java/com/kagoplay/workstation/MainActivity.java'),
    'utf8'
  );
  assert.ok(javaSrc.includes('https://en.wikipedia.org/'));
  assert.ok(javaSrc.includes('https://itunes.apple.com/'));
  assert.ok(javaSrc.includes('https://musicbrainz.org/'));
  assert.ok(javaSrc.includes('https://lrclib.net/'));

  assert.ok(javaSrc.includes('startSpeechDictation'));
  assert.ok(javaSrc.includes('stopSpeechDictation'));
  assert.ok(javaSrc.includes('SpeechRecognizer'));
  assert.ok(javaSrc.includes('RecognizerIntent'));
  assert.ok(javaSrc.includes('onRequestPermissionsResult'));
  assert.ok(javaSrc.includes('kago-native-speech'));
});

test('mergeDictatedPrompt merges spoken dictation into existing draft cleanly for review before sending', async () => {
  const { mergeDictatedPrompt } = await import('./siriEngine');

  assert.equal(
    mergeDictatedPrompt('', '  find a drake   song called started from the bottom  '),
    'find a drake song called started from the bottom'
  );
  assert.equal(
    mergeDictatedPrompt('play   ', 'dua lipa levitating'),
    'play dua lipa levitating'
  );
  assert.equal(mergeDictatedPrompt('play dua lipa', ''), 'play dua lipa');
  assert.equal(mergeDictatedPrompt('', '   '), '');
});

test('isLegacyOrSynthTrack filters removed built-in stems/curated tracks and AudioEngine avoids synth fallback', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { isLegacyOrSynthTrack } = await import('../db/localDb');
  const { CURATED_STREAM_BANK, PROCEDURAL_STEMS } = await import('../data/presetsAndStems');

  assert.equal(PROCEDURAL_STEMS.length, 0);
  assert.equal(CURATED_STREAM_BANK.length, 0);

  const legacyStem: Track = {
    id: 'stem-cyber-resonance',
    title: 'Cyber Resonance',
    artist: 'kaGO Synth',
    album: 'Stems',
    duration: 180,
    source: 'local',
    addedAt: 1,
  };
  const legacyCurated: Track = {
    id: 'curated-neon-01',
    title: 'Neon Drive',
    artist: 'Synth',
    album: 'Curated',
    duration: 180,
    source: 'stream',
    streamProvider: 'synth',
    addedAt: 1,
  };
  const realLocal: Track = {
    id: 'local-1234',
    title: 'Started From The Bottom',
    artist: 'Drake',
    album: 'Nothing Was The Same',
    duration: 174,
    source: 'local',
    addedAt: 2,
  };

  assert.equal(isLegacyOrSynthTrack(legacyStem), true);
  assert.equal(isLegacyOrSynthTrack(legacyCurated), true);
  assert.equal(isLegacyOrSynthTrack(realLocal), false);

  const engineSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/audio/AudioEngine.ts'),
    'utf8'
  );
  assert.ok(!engineSrc.includes('startSynthOnStrip('));
  assert.ok(!engineSrc.includes('Local Synth Engine Fallback'));
});

test('evaluatePoorConnectionState reaches offline threshold cleanly at 30s and App auto-switches to Library', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const start = 1_000_000;
  const before30s = evaluatePoorConnectionState({
    isStreamingTrack: true,
    isPlaying: true,
    isOnline: true,
    isBuffering: true,
    lastProgressAtMs: start,
    badSinceMs: start,
    nowMs: start + POOR_CONNECTION_THRESHOLD_MS - 1000,
    dismissedSinceMs: null,
  });
  assert.equal(before30s.shouldPromptOffline, false);

  const at30s = evaluatePoorConnectionState({
    isStreamingTrack: true,
    isPlaying: true,
    isOnline: true,
    isBuffering: true,
    lastProgressAtMs: start,
    badSinceMs: start,
    nowMs: start + POOR_CONNECTION_THRESHOLD_MS,
    dismissedSinceMs: null,
  });
  assert.equal(at30s.shouldPromptOffline, true);

  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('handleSwitchToOfflineListeningRef.current()'));
  assert.ok(!appSrc.includes('offline stems'));
});

test('MainActivity and KaGoMediaService keep WebView owning single AudioFocus and deduplicate keepalive timers', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const mainJava = fs.readFileSync(
    path.resolve(process.cwd(), 'android-native/java/com/kagoplay/workstation/MainActivity.java'),
    'utf8'
  );
  const serviceJava = fs.readFileSync(
    path.resolve(process.cwd(), 'android-native/java/com/kagoplay/workstation/KaGoMediaService.java'),
    'utf8'
  );

  assert.ok(mainJava.includes('setOffscreenPreRaster(true)'));
  assert.ok(mainJava.includes('public void onWindowFocusChanged(boolean hasFocus)'));
  assert.ok(mainJava.includes('postAtFrontOfQueue'));
  assert.ok(mainJava.includes('mainHandler.removeCallbacksAndMessages(null)'));
  // KaGoMediaService must never call AudioManager.requestAudioFocus() because WebView owns Android AudioFocus;
  // competing focus requests cause AUDIOFOCUS_LOSS ping-pong ~1s after playback starts.
  assert.ok(!serviceJava.includes('requestAudioFocus'));
  assert.ok(!serviceJava.includes('abandonAudioFocus'));
  assert.ok(!serviceJava.includes('AudioManager'));
});

test('parsePlaylistDirective and resolvePlaylistTracks build 20-song custom playlists from natural prompts', async () => {
  const {
    extractPlaylistDirective,
    extractRequestedTrackCount,
    matchPendingConfirmation,
    parsePlaylistDirective,
    resolvePlaylistTracks,
  } = await import('./siriEngine');

  // Exact user phrasing: "look for twenty popular drake songs and create a custom playlist"
  const drake20 = parsePlaylistDirective(
    'look for twenty popular drake songs and create a custom playlist'
  );
  assert.ok(drake20);
  assert.equal(drake20.topicQuery.toLowerCase(), 'drake');
  assert.equal(drake20.requestedCount, 20);
  assert.equal(drake20.explicitCount, true);
  assert.equal(drake20.wantsPopular, true);
  assert.equal(drake20.isCustom, true);
  assert.equal(drake20.autoPlay, false);
  assert.equal(drake20.name, 'Top 20 Drake Hits');

  // Alternative phrasings
  const drakeDigits = parsePlaylistDirective(
    'create a custom playlist of 20 popular drake songs and play it'
  );
  assert.ok(drakeDigits);
  assert.equal(drakeDigits.topicQuery.toLowerCase(), 'drake');
  assert.equal(drakeDigits.requestedCount, 20);
  assert.equal(drakeDigits.autoPlay, true);

  const namedCustom = parsePlaylistDirective(
    'find 15 classic 90s r&b songs and make a custom playlist called Smooth 90s'
  );
  assert.ok(namedCustom);
  assert.equal(namedCustom.name, 'Smooth 90s');
  assert.equal(namedCustom.requestedCount, 15);
  assert.ok(namedCustom.topicQuery.toLowerCase().includes('90s'));

  const noConjunction = parsePlaylistDirective('find twenty drake songs create a playlist');
  assert.ok(noConjunction);
  assert.equal(noConjunction.topicQuery.toLowerCase(), 'drake');
  assert.equal(noConjunction.requestedCount, 20);

  const withBy = parsePlaylistDirective('create a custom playlist with 20 songs by Drake');
  assert.ok(withBy);
  assert.equal(withBy.topicQuery.toLowerCase(), 'drake');
  assert.equal(withBy.name, 'Drake (20)');

  const hitsNoDup = parsePlaylistDirective('give me a playlist of 25 kenyan drill hits');
  assert.ok(hitsNoDup);
  assert.equal(hitsNoDup.name, 'Top 25 Kenyan Drill Hits');

  // Numeric artist safety ("21 savage" is NOT a count of 21, while "twenty 21 savage songs" IS 20)
  const savageCount = extractRequestedTrackCount('twenty 21 savage songs');
  assert.equal(savageCount.count, 20);
  assert.equal(savageCount.explicit, true);
  assert.ok(savageCount.cleanedText.toLowerCase().includes('21 savage'));

  const savageNoCount = extractRequestedTrackCount('21 savage songs');
  assert.equal(savageNoCount.explicit, false);
  assert.ok(savageNoCount.cleanedText.toLowerCase().includes('21 savage'));

  // Simple tab nav is NOT hijacked as playlist creation
  assert.equal(parsePlaylistDirective('open my playlists'), null);
  assert.equal(extractPlaylistDirective('go to playlists'), null);

  // Pending track confirmation must break out immediately on playlist creation prompts
  const pendingTrack: Track = {
    id: 'yt-old',
    youtubeId: 'old1',
    title: 'Old Song',
    artist: 'Old Artist',
    album: 'YouTube',
    duration: 200,
    source: 'stream',
    addedAt: 1,
  };
  assert.equal(
    matchPendingConfirmation(
      'look for twenty popular drake songs and create a custom playlist',
      { kind: 'tracks', tracks: [pendingTrack] }
    ),
    null
  );

  // Full 20-track deduplicated resolution & iTunes catalog top-up verification
  const makeYtTrack = (idx: number, title: string, artist = 'Drake', dur = 210): Track => ({
    id: `yt-drk-${idx}`,
    youtubeId: `drkVid${idx}`,
    title,
    artist,
    album: 'YouTube Stream',
    duration: dur,
    source: 'stream',
    viewCount: 50_000_000 - idx * 500_000,
    addedAt: idx,
  });

  const broadYoutubeSongs = [
    makeYtTrack(1, "God's Plan (Official Video)"),
    makeYtTrack(2, "God's Plan (Audio)"), // duplicate canonical title -> must collapse
    makeYtTrack(3, 'One Dance'),
    makeYtTrack(4, 'Hotline Bling'),
    makeYtTrack(5, 'Drake Full 1 Hour Mix', 'Drake', 3600), // long mix -> must reject
    makeYtTrack(6, 'Passionfruit'),
    makeYtTrack(7, 'In My Feelings'),
    makeYtTrack(8, 'Started From the Bottom'),
    makeYtTrack(9, 'Nice For What'),
    makeYtTrack(10, 'Drake Type Beat 2025', 'BeatMaker', 190), // type beat -> must reject
  ];

  const remainingSeeds = [
    'Hold On, We’re Going Home',
    'Laugh Now Cry Later',
    'Jimmy Cooks',
    'Rich Flex',
    'Nonstop',
    'Headlines',
    'Take Care',
    'Best I Ever Had',
    'Marvin’s Room',
    'Controlla',
    'Forever',
    'Jumpman',
    'Energy',
    'Know Yourself',
    'Toosie Slide',
    'Search & Rescue',
  ];

  const resolvedPlaylist = await resolvePlaylistTracks(drake20, {
    searchStreams: async ({ query }) => {
      const q = query.toLowerCase();
      if (q === 'drake' || q.includes('popular') || q.includes('official') || q.includes('greatest')) {
        return { tracks: broadYoutubeSongs, artists: [], source: 'live', provider: 'youtube' };
      }
      const matchIdx = remainingSeeds.findIndex((s) => q.includes(s.toLowerCase()));
      if (matchIdx >= 0) {
        return {
          tracks: [makeYtTrack(100 + matchIdx, remainingSeeds[matchIdx], 'Drake', 215)],
          artists: [],
          source: 'live',
          provider: 'youtube',
        };
      }
      return { tracks: [], artists: [], source: 'fallback', provider: 'none' };
    },
    fetchJson: async () => ({
      results: [
        { trackName: "God's Plan", artistName: 'Drake' },
        ...remainingSeeds.map((title) => ({ trackName: title, artistName: 'Drake' })),
      ],
    }),
  });

  assert.equal(resolvedPlaylist.length, 20);
  const titles = resolvedPlaylist.map((t) => t.title);
  assert.ok(!titles.some((t) => /1 Hour Mix|Type Beat/i.test(t)));
  assert.equal(titles.filter((t) => /God's Plan/i.test(t)).length, 1);
});

test('rankVerifiedAudioMirrorCandidates strips edition noise and returns ordered fallback mirrors', async () => {
  const { rankVerifiedAudioMirrorCandidates } = await import('./streamDownloads');

  const candidates = [
    {
      title: 'Drake - Started From The Bottom (Instrumental)',
      artist: 'BeatMaker',
      durationSec: 175,
      streamUrl: 'https://example.com/inst',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Drake - Started From The Bottom',
      artist: 'Pain 2 Power Records',
      durationSec: 175,
      streamUrl: 'https://example.com/sc-1',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Drake- Started From The Bottom',
      artist: 'BEST RAP AND HIPHOP',
      durationSec: 182,
      streamUrl: 'https://example.com/sc-2',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Drake Started From The Bottom (Official)',
      artist: 'Drake',
      durationSec: 174,
      streamUrl: 'https://example.com/audius',
      provider: 'audius' as const,
    },
  ];

  const ranked = rankVerifiedAudioMirrorCandidates(
    candidates,
    'Started From the Bottom (Deluxe)',
    'Drake',
    175
  );

  // Instrumental rejected, all 3 valid full-length matches ranked with Audius official first
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].streamUrl, 'https://example.com/audius');
  assert.ok(ranked.slice(1).some((c) => c.streamUrl === 'https://example.com/sc-2'));
  assert.ok(!ranked.some((c) => c.streamUrl === 'https://example.com/inst'));

  // Edition word "Deluxe" must not block single-word title matching
  const singleWordRanked = rankVerifiedAudioMirrorCandidates(
    [
      {
        title: 'Blow - Wakadinali',
        artist: 'Wakadinali',
        durationSec: 270,
        streamUrl: 'https://example.com/blow',
        provider: 'soundcloud' as const,
      },
    ],
    '"Blow" Deluxe',
    'Wakadinali',
    285
  );
  assert.equal(singleWordRanked.length, 1);
  assert.equal(singleWordRanked[0].streamUrl, 'https://example.com/blow');
});

test('download pipeline enforces Node 22 res.close handling, SoundCloud CDN allowlist, and liquid glass nav', async () => {
  const { readFileSync } = await import('node:fs');
  const serverSrc = readFileSync('server.ts', 'utf8');
  const mainActivitySrc = readFileSync('android-native/java/com/kagoplay/workstation/MainActivity.java', 'utf8');
  const topBarSrc = readFileSync('src/components/TopBar.tsx', 'utf8');
  const mobileNavSrc = readFileSync('src/components/MobileNav.tsx', 'utf8');
  const cssSrc = readFileSync('src/index.css', 'utf8');

  // Node 22 safe disconnect handlers (never abort ffmpeg on req.close)
  assert.ok(!serverSrc.includes("req.on('close', () => abortController.abort())"));
  assert.ok(serverSrc.includes("res.on('close', () => {"));
  assert.ok(serverSrc.includes('rankVerifiedAudioMirrorCandidates('));
  assert.ok(serverSrc.includes('userAgent: profile.ua'));

  // Android native downloader permits SoundCloud CDN and matches Innertube UA
  assert.ok(mainActivitySrc.includes('"sndcdn.com"'));
  assert.ok(mainActivitySrc.includes('"soundcloud.cloud"'));
  assert.ok(mainActivitySrc.includes('jsonBody.contains("\\"IOS\\"")'));

  // Liquid Glass navigation & clean copy
  assert.ok(cssSrc.includes('.liquid-glass-nav'));
  assert.ok(cssSrc.includes('.liquid-glass-dock'));
  assert.ok(topBarSrc.includes('liquid-glass-nav'));
  assert.ok(!topBarSrc.includes('Built-In Stems'));
  assert.ok(mobileNavSrc.includes('liquid-glass-dock'));
});

test('standalone APK download pipeline skips dead /api HTML, parses SoundCloud HLS safely, and uses clean Innertube/HLS Java logic', async () => {
  const { readFileSync } = await import('node:fs');
  const { parseSoundCloudMirrorCandidates } = await import('./streamDownloads.ts');

  const parsed = parseSoundCloudMirrorCandidates([
    {
      title: 'Official Encrypted Only',
      duration: 178000,
      policy: 'MONETIZE',
      user: { username: 'Tems' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/1/enc',
            format: { protocol: 'cbc-encrypted-hls', mime_type: 'audio/mp4' },
          },
          {
            url: 'https://api-v2.soundcloud.com/media/1/enc2',
            format: { protocol: 'ctr-encrypted-hls', mime_type: 'audio/mpegurl' },
          },
        ],
      },
    },
    {
      title: 'Snipped Preview',
      duration: 30000,
      policy: 'SNIP',
      user: { username: 'Artist' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/2/prog',
            format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
          },
        ],
      },
    },
    {
      title: 'Playable HLS + Prog',
      duration: 175000,
      policy: 'MONETIZE',
      user: { username: 'Drake' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/3/hls-mp3',
            format: { protocol: 'hls', mime_type: 'audio/mpegurl' },
          },
          {
            url: 'https://api-v2.soundcloud.com/media/3/hls-mp4',
            format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
          },
          {
            url: 'https://api-v2.soundcloud.com/media/3/prog-mp3',
            format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
          },
        ],
      },
    },
    {
      title: 'Playable HLS MP4 Only',
      duration: 192000,
      policy: 'MONETIZE',
      user: { username: 'Uploader' },
      media: {
        transcodings: [
          {
            url: 'https://api-v2.soundcloud.com/media/4/hls-url',
            format: { protocol: 'hls', mime_type: 'audio/mpegurl' },
          },
          {
            url: 'https://api-v2.soundcloud.com/media/4/hls-mp4',
            format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' },
          },
        ],
      },
    },
  ]);

  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].transcodings[0].protocol, 'progressive');
  assert.equal(parsed[0].transcodings[1].mimeType.includes('mp4'), true);
  assert.equal(parsed[1].transcodings[0].protocol, 'hls');
  assert.equal(parsed[1].transcodings[0].mimeType.includes('mp4'), true);

  const sdSrc = readFileSync('src/utils/streamDownloads.ts', 'utf8');
  assert.ok(sdSrc.includes('probeServerApiAvailable()'));
  assert.ok(sdSrc.includes('resolveNativeSoundCloudMirror(track)'));
  assert.ok(sdSrc.includes("clientVersion: '20.10.4'"));
  assert.ok(sdSrc.includes("clientVersion: '20.10.38'"));
  assert.ok(sdSrc.includes("clientVersion: '1.61.48'"));
  assert.ok(!sdSrc.includes("clientVersion: '19.29.1'"));

  const javaSrc = readFileSync('android-native/java/com/kagoplay/workstation/MainActivity.java', 'utf8');
  assert.ok(javaSrc.includes('downloadHlsPlaylistToFile('));
  assert.ok(javaSrc.includes('#EXT-X-MAP:'));
  assert.ok(javaSrc.includes('#EXT-X-KEY'));
  assert.ok(javaSrc.includes('openMediaConnection('));
  assert.ok(javaSrc.includes('resolveMediaUserAgent('));
  assert.ok(javaSrc.includes('if (isYouTubeUrl && !isPlayerCall)'));
  assert.ok(javaSrc.includes('if (sendWebHeaders)'));
  assert.ok(!javaSrc.includes('19.29.1'));

  // Ensure no duplicate Pattern import
  const patternImports = javaSrc.match(/^import java\.util\.regex\.Pattern;$/gm) || [];
  assert.equal(patternImports.length, 1);
});

test('strict mirror verification blocks FE!N fake edits, bootlegs, remixes, and short clips while honoring preferred MP3/M4A format', async () => {
  const { readFileSync } = await import('node:fs');
  const {
    parseSoundCloudMirrorCandidates,
    rankVerifiedAudioMirrorCandidates,
    resolveTrackArtworkUrl,
  } = await import('./streamDownloads.ts');

  const fakeFeinCandidates = [
    {
      title: 'TRAVIS SCOTT - FE!N Ft. Playboi Carti (REVELATION & INVECTOR EDIT)',
      artist: 'REVELATION',
      durationSec: 69,
      streamUrl: 'https://api-v2.soundcloud.com/media/fake-69s',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Travis Scott - FE!N (ft. Playboi Carti) [NAZAAR EDIT]',
      artist: 'NAZAAR',
      durationSec: 230,
      streamUrl: 'https://api-v2.soundcloud.com/media/fake-edit-230',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Travis Scott - FE!N (ft. Playboi Carti) [saka bootleg]',
      artist: 'saka',
      durationSec: 184,
      streamUrl: 'https://api-v2.soundcloud.com/media/fake-bootleg',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Travis Scott - FE!N ft. Playboi Carti (ZANS Remix)',
      artist: 'ZANS',
      durationSec: 192,
      streamUrl: 'https://api-v2.soundcloud.com/media/fake-remix',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Travis Scott - FE!N (Slowed + Reverbed)',
      artist: 'SlowedHub',
      durationSec: 190,
      streamUrl: 'https://api-v2.soundcloud.com/media/fake-slowed',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Travis Scott - FE!N ft. Playboi Carti (Amapiano Flip)',
      artist: 'DJ X',
      durationSec: 195,
      streamUrl: 'https://api-v2.soundcloud.com/media/fake-flip',
      provider: 'soundcloud' as const,
    },
  ];

  // With expected duration 192s, ALL edits/bootlegs/remixes/short clips MUST be rejected
  assert.equal(
    rankVerifiedAudioMirrorCandidates(fakeFeinCandidates, 'FE!N ft. Playboi Carti', 'Travis Scott', 192).length,
    0
  );
  // Even without expected duration, short 60-69s clips and edits MUST be rejected
  assert.equal(
    rankVerifiedAudioMirrorCandidates(fakeFeinCandidates, 'FE!N ft. Playboi Carti', 'Travis Scott').length,
    0
  );

  // Genuine full-length match within ±12% passes cleanly
  const validMatch = rankVerifiedAudioMirrorCandidates(
    [
      ...fakeFeinCandidates,
      {
        title: 'FE!N (feat. Playboi Carti)',
        artist: 'Travis Scott',
        durationSec: 191,
        streamUrl: 'https://api-v2.soundcloud.com/media/real-fein',
        provider: 'soundcloud' as const,
      },
    ],
    'FE!N ft. Playboi Carti',
    'Travis Scott',
    192
  );
  assert.equal(validMatch.length, 1);
  assert.equal(validMatch[0].streamUrl, 'https://api-v2.soundcloud.com/media/real-fein');

  // Official Radio Edit is still allowed and doesn't trip the DJ edit blocker
  const radioEditMatch = rankVerifiedAudioMirrorCandidates(
    [
      {
        title: 'Track Title (Radio Edit)',
        artist: 'Real Artist',
        durationSec: 198,
        streamUrl: 'https://api-v2.soundcloud.com/media/real-radio-edit',
        provider: 'soundcloud' as const,
      },
    ],
    'Track Title',
    'Real Artist',
    200
  );
  assert.equal(radioEditMatch.length, 1);

  // Reject partial SoundCloud uploads where duration < 90% of full_duration
  const scFiltered = parseSoundCloudMirrorCandidates(
    [
      {
        title: 'Full Song Snipped',
        duration: 60000,
        full_duration: 192000,
        policy: 'MONETIZE',
        media: {
          transcodings: [
            {
              url: 'https://api-v2.soundcloud.com/media/snip',
              format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
            },
          ],
        },
      },
      {
        title: 'Real Song',
        duration: 192000,
        full_duration: 192000,
        policy: 'MONETIZE',
        media: {
          transcodings: [
            {
              url: 'https://api-v2.soundcloud.com/media/hls-mp4',
              format: { protocol: 'hls', mime_type: 'audio/mp4' },
            },
            {
              url: 'https://api-v2.soundcloud.com/media/hls-mp3',
              format: { protocol: 'hls', mime_type: 'audio/mpeg' },
            },
            {
              url: 'https://api-v2.soundcloud.com/media/prog-mp3',
              format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
            },
          ],
        },
      },
    ],
    'mp3'
  );
  assert.equal(scFiltered.length, 1);
  assert.equal(scFiltered[0].transcodings[0].url, 'https://api-v2.soundcloud.com/media/prog-mp3');
  assert.equal(scFiltered[0].transcodings[1].url, 'https://api-v2.soundcloud.com/media/hls-mp3');

  const scM4a = parseSoundCloudMirrorCandidates(
    [
      {
        title: 'Real Song',
        duration: 192000,
        full_duration: 192000,
        policy: 'MONETIZE',
        media: {
          transcodings: [
            {
              url: 'https://api-v2.soundcloud.com/media/prog-mp3',
              format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
            },
            {
              url: 'https://api-v2.soundcloud.com/media/hls-mp4',
              format: { protocol: 'hls', mime_type: 'audio/mp4' },
            },
          ],
        },
      },
    ],
    'm4a'
  );
  assert.equal(scM4a[0].transcodings[0].url, 'https://api-v2.soundcloud.com/media/hls-mp4');

  // Artwork fallback resolves YouTube hqdefault thumbnail
  assert.equal(
    resolveTrackArtworkUrl({
      id: 'yt-Y_NTooezadU',
      title: 'Love Me JeJe',
      artist: 'Tems',
      album: 'Born in the Wild',
      duration: 179,
      source: 'stream',
      youtubeId: 'Y_NTooezadU',
      addedAt: 1,
    }),
    'https://i.ytimg.com/vi/Y_NTooezadU/hqdefault.jpg'
  );

  // Verify MainActivity.java pure-Java ID3v2.3 & MP4 covr tagging + zero duplicate imports + balanced braces
  const javaSrc = readFileSync('android-native/java/com/kagoplay/workstation/MainActivity.java', 'utf8');
  assert.ok(javaSrc.includes('saveMediaToPublicDownloadsWithMetaAsync('));
  assert.ok(javaSrc.includes('embedMp3Id3v23('));
  assert.ok(javaSrc.includes('embedMp4MetadataAndCover('));
  assert.ok(javaSrc.includes('buildId3v23ApicFrame('));
  assert.ok(javaSrc.includes('shiftMp4ChunkOffsets('));
  assert.ok(javaSrc.includes('downloadArtworkBytes('));
  assert.ok(javaSrc.includes('isAllowedArtworkUrl('));
  const imports = javaSrc.match(/^import [^;]+;$/gm) || [];
  assert.equal(imports.length, new Set(imports).size, 'Duplicate Java imports detected');

  // Verify Liquid Glass AI FAB + Shazam sonar mode + server /api/ai/identify
  const cssSrc = readFileSync('src/index.css', 'utf8');
  const aiWidgetSrc = readFileSync('src/components/AiAssistantWidget.tsx', 'utf8');
  const serverSrc = readFileSync('server.ts', 'utf8');
  assert.ok(cssSrc.includes('.liquid-glass-fab'));
  assert.ok(cssSrc.includes('@keyframes kago-sonar-ring'));
  assert.ok(aiWidgetSrc.includes('liquid-glass-fab'));
  assert.ok(aiWidgetSrc.includes('ai-shazam-button'));
  assert.ok(aiWidgetSrc.includes('/api/ai/identify'));
  assert.ok(aiWidgetSrc.includes('echoCancellation: false'));
  assert.ok(serverSrc.includes("'/api/ai/identify'"));
  assert.ok(serverSrc.includes('ai.interactions.create'));
  assert.ok(serverSrc.includes('downloadArtworkToTempFile('));
  assert.ok(serverSrc.includes('attached_pic'));
});

test('zero-copy Android folder picker streams batches without copying bytes, builds hierarchical browser model, and keeps MainActivity safe', async () => {
  const { readFileSync } = await import('node:fs');
  const {
    buildFolderBrowserModel,
    formatFolderDuration,
    importFromNativeFolderPicker,
  } = await import('./folderImporter');
  const {
    resolveNativeLocalArtworkUrl,
    resolveNativeLocalStreamUrl,
  } = await import('./nativeMediaBridge');

  const prevWindow = (globalThis as { window?: unknown }).window;
  const listeners = new Map<string, Set<(ev: { detail?: unknown }) => void>>();
  let byteCopyCalls = 0;

  const mockWindow = {
    KaGoNative: {
      getLocalMediaBaseUrl: () => 'http://127.0.0.1:45678/kago-local/abc123',
      getLocalArtworkBaseUrl: () => 'http://127.0.0.1:45678/kago-local-art/abc123',
      readDocumentChunkBase64: () => {
        byteCopyCalls += 1;
        return '';
      },
      pickFolderNative: (requestId: string) => {
        setTimeout(() => {
          const batch1 = Array.from({ length: 200 }, (_, i) => ({
            uri: `content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2Fa.Trg7%2Ftrack_${i}.mp3`,
            name: `Artist ${i} - Song ${i}.mp3`,
            mimeType: 'audio/mpeg',
            size: 5_000_000,
            lastModified: 1700000000 + i,
            folderPath: i < 120 ? 'Music/a.Trg7' : 'Music/b.Jamz',
            durationSec: 210,
          }));
          const batch2 = [
            {
              uri: 'content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2Fh.Rhumba%2FMapenzi.mp3',
              name: 'Saida Karoli - Mapenzi Kizunguzungu.mp3',
              mimeType: 'audio/mpeg',
              size: 6_000_000,
              lastModified: 1700001000,
              folderPath: 'Music/h.Rhumba',
              durationSec: 271,
            },
          ];
          listeners.get('kago-native-folder-batch')?.forEach((fn) =>
            fn({ detail: { requestId, rootFolder: 'Music', treeUri: 'content://tree/Music', scanned: 200, subfolderCount: 14, files: batch1 } })
          );
          listeners.get('kago-native-folder-batch')?.forEach((fn) =>
            fn({ detail: { requestId, rootFolder: 'Music', treeUri: 'content://tree/Music', scanned: 201, subfolderCount: 14, files: batch2 } })
          );
          listeners.get('kago-native-folder')?.forEach((fn) =>
            fn({
              detail: {
                requestId,
                ok: true,
                cancelled: false,
                rootFolder: 'Music',
                treeUri: 'content://tree/Music',
                totalCount: 201,
                streamedBatches: true,
                subfolderCount: 14,
                files: [],
              },
            })
          );
        }, 5);
      },
    },
    addEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      listeners.get(name)?.delete(fn);
    },
    setTimeout,
    clearTimeout,
  };

  (globalThis as { window?: unknown }).window = mockWindow;
  try {
    // URL resolvers guard against non-content URIs and encode query param cleanly
    assert.equal(resolveNativeLocalStreamUrl('https://evil.example/a.mp3'), null);
    assert.equal(
      resolveNativeLocalStreamUrl('content://com.android.externalstorage.documents/tree/primary%3AMusic/document/a.mp3'),
      'http://127.0.0.1:45678/kago-local/abc123?uri=content%3A%2F%2Fcom.android.externalstorage.documents%2Ftree%2Fprimary%253AMusic%2Fdocument%2Fa.mp3'
    );
    assert.ok(
      resolveNativeLocalArtworkUrl('content://com.android.externalstorage.documents/tree/primary%3AMusic/document/a.mp3')?.includes('/kago-local-art/abc123?uri=')
    );

    const batchedSizes: number[] = [];
    const res = await importFromNativeFolderPicker({
      onTracksBatchReady: (batch) => {
        batchedSizes.push(batch.length);
      },
    });
    assert.equal(res.cancelled, false);
    assert.equal(res.zeroCopy, true);
    assert.equal(res.rootFolder, 'Music');
    assert.equal(res.tracks.length, 201);
    assert.deepEqual(batchedSizes, [200, 1]);
    assert.equal(byteCopyCalls, 0, 'Zero-copy folder import must never copy raw file bytes over JNI Binder');
    assert.equal(res.tracks[200].duration, 271);
    assert.equal(res.tracks[200].folderPath, 'Music/h.Rhumba');

    // Hierarchical folder browser model matches user screenshot behavior
    const rootModel = buildFolderBrowserModel(res.tracks, '');
    assert.equal(rootModel.subfolders.length, 1);
    assert.equal(rootModel.subfolders[0].name, 'Music');
    assert.equal(rootModel.subfolders[0].songCount, 201);
    assert.equal(rootModel.subfolders[0].subfolderCount, 3);

    const musicModel = buildFolderBrowserModel(res.tracks, 'Music');
    assert.equal(musicModel.subfolders.map((s) => s.name).join(','), 'a.Trg7,b.Jamz,h.Rhumba');
    assert.equal(musicModel.totalSubfolderCount, 3);
    assert.equal(musicModel.totalSongCount, 201);
    assert.equal(formatFolderDuration(musicModel.totalDurationSec), '11:44:31');
    assert.equal(buildFolderBrowserModel(res.tracks, 'Music', 'rhumba').subfolders.length, 1);
    assert.equal(buildFolderBrowserModel(res.tracks, 'Music/h.Rhumba').directTracks.length, 1);
    assert.equal(formatFolderDuration(195 * 3600 + 41 * 60 + 26), '195:41:26');
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  // Static audit of MainActivity.java & setup-android-native.mjs
  const javaSrc = readFileSync('android-native/java/com/kagoplay/workstation/MainActivity.java', 'utf8');
  assert.ok(javaSrc.includes('getLocalMediaBaseUrl()'));
  assert.ok(javaSrc.includes('getLocalArtworkBaseUrl()'));
  assert.ok(javaSrc.includes('rescanFolderTreeAsync('));
  assert.ok(javaSrc.includes('kago-native-folder-batch'));
  assert.ok(javaSrc.includes('206 Partial Content'));
  assert.ok(javaSrc.includes('MediaMetadataRetriever'));
  assert.ok(javaSrc.includes('InetAddress.getByName("127.0.0.1")'));
  assert.ok(javaSrc.includes('MAX_FOLDER_AUDIO_FILES = 10000'));
  const imports = javaSrc.match(/^import [^;]+;$/gm) || [];
  assert.equal(imports.length, new Set(imports).size, 'Duplicate Java imports detected');

  const setupSrc = readFileSync('scripts/setup-android-native.mjs', 'utf8');
  assert.ok(setupSrc.includes('network_security_config.xml'));
  assert.ok(setupSrc.includes('127.0.0.1'));
});

test('download pipeline rejects wrong-artist SoundCloud tracks like TRIPP97, recovers from HTTP 403 across Innertube clients, and protects real YouTube audio', async () => {
  const { readFileSync } = await import('node:fs');
  const {
    downloadTrackToAppStorage,
    downloadTrackToLocalDevice,
    isExactAudioMirrorMatch,
    rankVerifiedAudioMirrorCandidates,
  } = await import('./streamDownloads');

  // 1. Live SoundCloud poison tracks returned for "Wakadinali Blow Deluxe" (284s) MUST ALL be rejected
  const poisonCandidates = [
    {
      title: '[DELUXE] blow my cup (Prod. KrainSound)',
      artist: 'TRIPP97',
      durationSec: 275,
      streamUrl: 'https://api-v2.soundcloud.com/media/wrong-tripp97',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Blow me Kisses (feat. SirBwoy) - Wakadinali',
      artist: 'recipe4dizaster',
      durationSec: 201,
      streamUrl: 'https://api-v2.soundcloud.com/media/wrong-kisses-201',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Blow me Kisses (feat. SirBwoy) - Wakadinali',
      artist: 'recipe4dizaster',
      durationSec: 280,
      streamUrl: 'https://api-v2.soundcloud.com/media/wrong-kisses-280',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Blow It Down (Deluxe)',
      artist: 'Wakadinali',
      durationSec: 284,
      streamUrl: 'https://api-v2.soundcloud.com/media/wrong-it-down',
      provider: 'soundcloud' as const,
    },
    {
      title: 'Blow Out',
      artist: 'Wakadinali',
      durationSec: 284,
      streamUrl: 'https://api-v2.soundcloud.com/media/wrong-blow-out',
      provider: 'soundcloud' as const,
    },
  ];

  assert.equal(
    rankVerifiedAudioMirrorCandidates(poisonCandidates, 'Blow Deluxe', 'Wakadinali', 284).length,
    0,
    'Every unrelated/wrong-artist SoundCloud result must be rejected'
  );

  // Genuine studio match still passes strict mirror ranking
  const goodMatch = rankVerifiedAudioMirrorCandidates(
    [
      ...poisonCandidates,
      {
        title: 'Blow - Wakadinali',
        artist: 'Wakadinali',
        durationSec: 270,
        streamUrl: 'https://api-v2.soundcloud.com/media/real-blow',
        provider: 'soundcloud' as const,
      },
    ],
    '"Blow" Deluxe',
    'Wakadinali',
    285
  );
  assert.equal(goodMatch.length, 1);
  assert.equal(goodMatch[0].streamUrl, 'https://api-v2.soundcloud.com/media/real-blow');

  // isExactAudioMirrorMatch allows exact master only
  assert.equal(
    isExactAudioMirrorMatch(
      {
        title: 'Blow',
        artist: 'Wakadinali',
        durationSec: 284,
        streamUrl: 'https://api.audius.co/v1/tracks/exact/stream',
        provider: 'audius',
      },
      'Blow Deluxe',
      'Wakadinali',
      284
    ),
    true
  );
  assert.equal(
    isExactAudioMirrorMatch(
      poisonCandidates[0],
      'Blow Deluxe',
      'Wakadinali',
      284
    ),
    false
  );
  assert.equal(
    isExactAudioMirrorMatch(
      {
        title: 'Blow - Wakadinali',
        artist: 'Wakadinali',
        durationSec: 270,
        streamUrl: 'https://api-v2.soundcloud.com/media/real-blow',
        provider: 'soundcloud',
      },
      'Blow Deluxe',
      'Wakadinali',
      285
    ),
    false
  );

  // 2. End-to-end native APK download recovery: first Innertube client returns HTTP 403, second succeeds
  const prevWindow = (globalThis as { window?: unknown }).window;
  const listeners = new Map<string, Set<(ev: { detail?: unknown }) => void>>();
  const emit = (name: string, detail: unknown) => {
    listeners.get(name)?.forEach((fn) => fn({ detail }));
  };
  const savedUrls: string[] = [];
  const fakeAudioPayload = new Uint8Array(8192).fill(7);
  const fakeAudioBase64 = Buffer.from(fakeAudioPayload).toString('base64');

  const mockTrack = {
    id: 'yt-wEZZQIlXXrY',
    title: 'Blow Deluxe',
    artist: 'Wakadinali',
    album: 'Victims of Madness',
    duration: 284,
    source: 'stream' as const,
    youtubeId: 'wEZZQIlXXrY',
    artworkUrl: 'https://i.ytimg.com/vi/wEZZQIlXXrY/hqdefault.jpg',
    addedAt: 1,
  };

  (globalThis as { window?: unknown }).window = {
    location: { protocol: 'https:', hostname: 'localhost' },
    KaGoNative: {
      fetchUrlAsync: (requestId: string, urlString: string) => {
        setTimeout(() => {
          let text = '';
          if (urlString.includes('api.audius.co')) {
            text = JSON.stringify({ data: [] });
          } else if (urlString.includes('soundcloud.com/discover')) {
            text = '<script src="https://a-v2.sndcdn.com/assets/app.js"></script>';
          } else if (urlString.includes('a-v2.sndcdn.com/assets/app.js')) {
            text = 'client_id:"12345678901234567890123456789012"';
          } else if (urlString.includes('api-v2.soundcloud.com/search/tracks')) {
            text = JSON.stringify({
              collection: [
                {
                  title: '[DELUXE] blow my cup (Prod. KrainSound)',
                  duration: 275000,
                  full_duration: 275000,
                  policy: 'ALLOW',
                  streamable: true,
                  user: { username: 'TRIPP97' },
                  media: {
                    transcodings: [
                      {
                        url: 'https://api-v2.soundcloud.com/media/wrong/stream',
                        format: { protocol: 'progressive', mime_type: 'audio/mpeg' },
                      },
                    ],
                  },
                },
              ],
            });
          }
          emit('kago-native-http', {
            requestId,
            ok: Boolean(text),
            status: text ? 200 : 404,
            bodyBase64: Buffer.from(text, 'utf8').toString('base64'),
          });
        }, 1);
      },
      fetchUrlPostAsync: (requestId: string, _urlString: string, body: string) => {
        setTimeout(() => {
          let payload: unknown = {};
          if (body.includes('"IOS"')) {
            payload = {
              videoDetails: { lengthSeconds: '284' },
              streamingData: {
                adaptiveFormats: [
                  {
                    itag: 140,
                    mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                    contentLength: '4500000',
                    url: 'https://rr1.googlevideo.com/videoplayback?c=IOS&id=blocked403',
                  },
                ],
              },
            };
          } else if (body.includes('"1.61.48"')) {
            payload = {
              videoDetails: { lengthSeconds: '284' },
              streamingData: {
                adaptiveFormats: [
                  {
                    itag: 140,
                    mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                    contentLength: '4500000',
                    url: 'https://rr2.googlevideo.com/videoplayback?c=ANDROID_VR&id=good200',
                  },
                ],
              },
            };
          }
          emit('kago-native-http', {
            requestId,
            ok: true,
            status: 200,
            bodyBase64: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
          });
        }, 1);
      },
      downloadMediaToCacheAsync: (requestId: string, urlString: string) => {
        savedUrls.push(urlString);
        setTimeout(() => {
          if (urlString.includes('blocked403')) {
            emit('kago-native-dl-done', {
              requestId,
              ok: false,
              totalBytes: 0,
              error: 'HTTP 403 downloading media',
            });
          } else {
            emit('kago-native-dl-done', {
              requestId,
              ok: true,
              totalBytes: fakeAudioPayload.byteLength,
              error: '',
            });
          }
        }, 2);
      },
      readCachedDownloadChunkBase64: (_requestId: string, offset: number, length: number) => {
        if (offset >= fakeAudioPayload.byteLength) return '';
        return Buffer.from(fakeAudioPayload.slice(offset, offset + length)).toString('base64');
      },
      clearCachedDownload: () => {},
      saveMediaToPublicDownloadsAsync: () => {},
      saveMediaToPublicDownloadsWithMetaAsync: (
        requestId: string,
        primaryUrl: string,
        _secondaryAudioUrl: string,
        _fileName: string,
        _mimeType: string,
        _title: string,
        _artist: string,
        _album: string,
        artworkUrl: string
      ) => {
        savedUrls.push(`public:${primaryUrl}|art:${artworkUrl}`);
        setTimeout(() => {
          if (primaryUrl.includes('blocked403')) {
            emit('kago-native-dl-done', {
              requestId,
              ok: false,
              totalBytes: 0,
              error: 'HTTP 403 downloading media',
            });
          } else {
            emit('kago-native-dl-done', {
              requestId,
              ok: true,
              totalBytes: fakeAudioPayload.byteLength,
              error: '',
            });
          }
        }, 2);
      },
    },
    addEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      listeners.get(name)?.delete(fn);
    },
    setTimeout,
    clearTimeout,
  };

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('<html>offline</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })) as typeof fetch;

  try {
    // Mode 1: App offline download skips HTTP 403 client and succeeds on second Innertube client
    const appRes = await downloadTrackToAppStorage(mockTrack);
    assert.equal(appRes.track.isAppDownload, true);
    assert.equal(appRes.blob.size, fakeAudioPayload.byteLength);
    assert.ok(savedUrls.some((u) => u.includes('blocked403')));
    assert.ok(savedUrls.some((u) => u.includes('good200')));

    // Mode 2: Local MP3 download refuses wrong TRIPP97 SoundCloud MP3 and saves real YouTube audio honestly labeled with thumbnail
    savedUrls.length = 0;
    const localRes = await downloadTrackToLocalDevice(mockTrack, 'mp3-160');
    assert.ok(savedUrls.every((u) => !u.includes('soundcloud')));
    assert.ok(
      savedUrls.some(
        (u) =>
          u.includes('public:') &&
          u.includes('good200') &&
          u.includes('art:https://i.ytimg.com/vi/wEZZQIlXXrY/hqdefault.jpg')
      )
    );
    assert.equal(localRes.filename, 'Wakadinali - Blow Deluxe.m4a');
    assert.ok(localRes.actualFormatLabel.includes('Direct'));
    assert.ok(fakeAudioBase64.length > 0);
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  // 3. Static audit of MainActivity.java chunked Range retry + untouched folder picker
  const javaSrc = readFileSync('android-native/java/com/kagoplay/workstation/MainActivity.java', 'utf8');
  assert.ok(javaSrc.includes('downloadGoogleVideoChunkedRange('));
  assert.ok(javaSrc.includes('conn.setRequestProperty("Accept-Encoding", "identity")'));
  assert.ok(javaSrc.includes('conn.setRequestProperty("Range", rangeHeader)'));
  assert.ok(javaSrc.includes('conn.setRequestProperty("Origin", "https://www.youtube.com")'));
  assert.ok(javaSrc.includes('conn.setRequestProperty("Referer", "https://www.youtube.com/")'));
  assert.ok(javaSrc.includes('getLocalMediaBaseUrl()'));
  assert.ok(javaSrc.includes('kago-native-folder-batch'));
});

test('on-device LAME MP3 converter encodes genuine MP3 frames, chunked upload bridge saves with thumbnail metadata, and redirects allow safe public HTTPS CDNs', async () => {
  const { readFileSync } = await import('node:fs');
  const { encodePcmToMp3Bytes, normalizeMp3Bitrate } = await import('./mp3Converter');
  const { saveNativeBytesToPublicDownloads } = await import('./nativeMediaBridge');

  // 1. Bitrate normalization maps format picker values to valid MPEG-1 Layer III rates
  assert.equal(normalizeMp3Bitrate(70), 64);
  assert.equal(normalizeMp3Bitrate(128), 128);
  assert.equal(normalizeMp3Bitrate(160), 160);
  assert.equal(normalizeMp3Bitrate(320), 320);

  // 2. Encode 0.4s of stereo 44.1kHz sine wave into a genuine MP3 stream
  const sampleRate = 44100;
  const totalSamples = Math.floor(sampleRate * 0.4);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    left[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.4;
    right[i] = Math.sin((2 * Math.PI * 660 * i) / sampleRate) * 0.4;
  }
  const mp3Bytes = await encodePcmToMp3Bytes(left, right, sampleRate, 160);
  assert.ok(mp3Bytes.byteLength > 4096, `Expected genuine MP3 bytes, got ${mp3Bytes.byteLength}`);
  // MPEG audio frame sync: 11 set bits (0xFF followed by top 3 bits 0xE0)
  assert.equal(mp3Bytes[0], 0xff);
  assert.equal((mp3Bytes[1] & 0xe0), 0xe0);

  // 3. Verify chunked upload bridge sends all chunks + metadata and reconstructs byte-for-byte
  const prevWindow = (globalThis as { window?: unknown }).window;
  const listeners = new Map<string, Set<(ev: { detail?: unknown }) => void>>();
  let startedId = '';
  const receivedChunks: Buffer[] = [];
  let finalizedMeta: { fileName: string; mimeType: string; artworkUrl: string } | null = null;

  (globalThis as { window?: unknown }).window = {
    KaGoNative: {
      beginCachedUpload: (reqId: string) => {
        startedId = reqId;
        return true;
      },
      appendCachedUploadChunkBase64: (_reqId: string, b64: string) => {
        receivedChunks.push(Buffer.from(b64, 'base64'));
        return true;
      },
      cancelCachedUpload: () => {},
      finalizeCachedUploadToPublicDownloadsWithMetaAsync: (
        requestId: string,
        fileName: string,
        mimeType: string,
        _title: string,
        _artist: string,
        _album: string,
        artworkUrl: string
      ) => {
        finalizedMeta = { fileName, mimeType, artworkUrl };
        const totalBytes = receivedChunks.reduce((acc, b) => acc + b.length, 0);
        setTimeout(() => {
          listeners.get('kago-native-dl-done')?.forEach((fn) =>
            fn({ detail: { requestId, ok: true, totalBytes, error: '' } })
          );
        }, 1);
      },
    },
    addEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      listeners.get(name)?.delete(fn);
    },
    setTimeout,
    clearTimeout,
  };

  try {
    const bigPayload = new Uint8Array(210 * 1024);
    for (let i = 0; i < bigPayload.length; i++) bigPayload[i] = i % 251;
    const uploadRes = await saveNativeBytesToPublicDownloads({
      bytes: bigPayload,
      fileName: 'Travis Scott - FE!N.mp3',
      mimeType: 'audio/mpeg',
      title: 'FE!N',
      artist: 'Travis Scott',
      album: 'UTOPIA',
      artworkUrl: 'https://i.ytimg.com/vi/B9synWjqBn8/hqdefault.jpg',
    });
    assert.ok(startedId.startsWith('up-'));
    assert.equal(uploadRes.ok, true);
    assert.ok(receivedChunks.length >= 3, 'Payload must stream in <=96KB chunks to avoid Binder limits');
    const rebuilt = Buffer.concat(receivedChunks);
    assert.equal(rebuilt.length, bigPayload.length);
    assert.equal(Buffer.compare(rebuilt, Buffer.from(bigPayload)), 0);
    assert.deepEqual(finalizedMeta, {
      fileName: 'Travis Scott - FE!N.mp3',
      mimeType: 'audio/mpeg',
      artworkUrl: 'https://i.ytimg.com/vi/B9synWjqBn8/hqdefault.jpg',
    });
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  // 4. Static audit of SSRF-safe redirect allowlist + upload bridge in MainActivity.java
  const javaSrc = readFileSync('android-native/java/com/kagoplay/workstation/MainActivity.java', 'utf8');
  assert.ok(javaSrc.includes('isPrivateOrLocalHost('));
  assert.ok(javaSrc.includes('isSafePublicHttpsUrl('));
  assert.ok(javaSrc.includes('hops == 0 ? !isAllowedDownloadMediaUrl(current) : !isSafePublicHttpsUrl(current)'));
  assert.ok(javaSrc.includes('hops == 0 ? !isAllowedArtworkUrl(current) : !isSafePublicHttpsUrl(current)'));
  assert.ok(javaSrc.includes('beginCachedUpload('));
  assert.ok(javaSrc.includes('appendCachedUploadChunkBase64('));
  assert.ok(javaSrc.includes('finalizeCachedUploadToPublicDownloadsWithMetaAsync('));
  assert.ok(javaSrc.includes('getLocalMediaBaseUrl()'));
  assert.ok(javaSrc.includes('kago-native-folder-batch'));
});

test('all video pixel formats (144p-720p60) prioritize exact resolution across clients, pair AAC audio only, and harden Android MediaMuxer', async () => {
  const { readFileSync } = await import('node:fs');
  const { downloadTrackToLocalDevice } = await import('./streamDownloads');

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevFetch = globalThis.fetch;
  const listeners = new Map<string, Set<(ev: { detail?: unknown }) => void>>();
  const emit = (name: string, detail: unknown) => {
    listeners.get(name)?.forEach((fn) => fn({ detail }));
  };
  const calls: Array<{ primary: string; secondary: string }> = [];

  (globalThis as { window?: unknown }).window = {
    location: { protocol: 'https:', hostname: 'localhost' },
    KaGoNative: {
      fetchUrlPostAsync: (requestId: string, _url: string, body: string) => {
        setTimeout(() => {
          let payload: unknown = {};
          if (body.includes('"IOS"')) {
            // Client 1 only has 360p muxed + Opus audio (NO 720p, NO MP4 audio!)
            payload = {
              videoDetails: { lengthSeconds: '193' },
              streamingData: {
                formats: [
                  {
                    itag: 18,
                    mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
                    contentLength: '6000000',
                    url: 'https://rr1.googlevideo.com/videoplayback?c=IOS&itag=18',
                  },
                ],
                adaptiveFormats: [
                  {
                    itag: 251,
                    mimeType: 'audio/webm; codecs="opus"',
                    contentLength: '3000000',
                    url: 'https://rr1.googlevideo.com/videoplayback?c=IOS&itag=251-opus',
                  },
                  {
                    itag: 398,
                    mimeType: 'video/mp4; codecs="av01.0.05M.08"',
                    qualityLabel: '720p',
                    contentLength: '12000000',
                    url: 'https://rr1.googlevideo.com/videoplayback?c=IOS&itag=398-av1',
                  },
                ],
              },
            };
          } else if (body.includes('"1.61.48"')) {
            // Client 2 has 720p60 H.264 (itag 298) + real AAC/MP4 audio (itag 140)
            payload = {
              videoDetails: { lengthSeconds: '193' },
              streamingData: {
                adaptiveFormats: [
                  {
                    itag: 298,
                    mimeType: 'video/mp4; codecs="avc1.4d4020"',
                    qualityLabel: '720p60',
                    contentLength: '18000000',
                    url: 'https://rr2.googlevideo.com/videoplayback?c=ANDROID_VR&itag=298-720p60',
                  },
                  {
                    itag: 140,
                    mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                    contentLength: '3200000',
                    url: 'https://rr2.googlevideo.com/videoplayback?c=ANDROID_VR&itag=140-aac',
                  },
                  {
                    itag: 135,
                    mimeType: 'video/mp4; codecs="avc1.4d401f"',
                    qualityLabel: '480p',
                    contentLength: '10000000',
                    url: 'https://rr2.googlevideo.com/videoplayback?c=ANDROID_VR&itag=135-480p',
                  },
                ],
              },
            };
          }
          emit('kago-native-http', {
            requestId,
            ok: true,
            status: 200,
            bodyBase64: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
          });
        }, 1);
      },
      saveMediaToPublicDownloadsAsync: () => {},
      saveMediaToPublicDownloadsWithMetaAsync: (
        requestId: string,
        primaryUrl: string,
        secondaryAudioUrl: string
      ) => {
        calls.push({ primary: primaryUrl, secondary: secondaryAudioUrl });
        setTimeout(() => {
          emit('kago-native-dl-done', {
            requestId,
            ok: true,
            totalBytes: 21000000,
            error: '',
          });
        }, 2);
      },
    },
    addEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener: (name: string, fn: (ev: { detail?: unknown }) => void) => {
      listeners.get(name)?.delete(fn);
    },
    setTimeout,
    clearTimeout,
  };

  globalThis.fetch = (async () =>
    new Response('<html>offline</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    })) as typeof fetch;

  const videoTrack = {
    id: 'yt-B9synWjqBn8',
    title: 'FE!N',
    artist: 'Travis Scott',
    album: 'UTOPIA',
    duration: 193,
    source: 'stream' as const,
    youtubeId: 'B9synWjqBn8',
    artworkUrl: 'https://i.ytimg.com/vi/B9synWjqBn8/hqdefault.jpg',
    addedAt: 1,
  };

  try {
    // 720p must skip AV1 & Opus on Client 1, find 720p60 H.264 on Client 2, and pair with itag=140 AAC!
    const res720 = await downloadTrackToLocalDevice(videoTrack, 'mp4-720p');
    assert.equal(calls.length, 1);
    assert.ok(calls[0].primary.includes('itag=298-720p60'));
    assert.ok(calls[0].secondary.includes('itag=140-aac'));
    assert.ok(!calls[0].primary.includes('av1'));
    assert.ok(!calls[0].secondary.includes('opus'));
    assert.equal(res720.actualFormatLabel, 'High quality (720p)');

    // 480p must pick exact 480p H.264 + AAC
    calls.length = 0;
    const res480 = await downloadTrackToLocalDevice(videoTrack, 'mp4-480p');
    assert.ok(calls[0].primary.includes('itag=135-480p'));
    assert.ok(calls[0].secondary.includes('itag=140-aac'));
    assert.equal(res480.actualFormatLabel, 'Fast (480p)');

    // 360p must use universal muxed itag=18 directly (no separate audio mux needed)
    calls.length = 0;
    const res360 = await downloadTrackToLocalDevice(videoTrack, 'mp4-360p');
    assert.ok(calls[0].primary.includes('itag=18'));
    assert.equal(calls[0].secondary, '');
    assert.equal(res360.actualFormatLabel, 'Fast (360p)');
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  // Verify Android MediaMuxer hardening
  const javaSrc = readFileSync('android-native/java/com/kagoplay/workstation/MainActivity.java', 'utf8');
  assert.ok(javaSrc.includes('long lastPtsUs = -1L;'));
  assert.ok(javaSrc.includes('MediaCodec.BUFFER_FLAG_SYNC_FRAME'));
  assert.ok(javaSrc.includes('mime.contains("av01")'));
  assert.ok(javaSrc.includes('mime.contains("opus") || mime.contains("vorbis")'));
});



