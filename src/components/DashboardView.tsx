import React, { useState } from 'react';
import {
  Disc3,
  FolderOpen,
  Mic2,
  Music,
  Pause,
  Play,
  Radio,
  Sliders,
  Video,
} from 'lucide-react';
import type { ActiveTab, AudioEngineSnapshot, DspSettings, Track } from '../types/audio';
import { triggerHaptic } from '../utils/haptics';
import { SpectrumVisualizer } from './SpectrumVisualizer';
import { VinylTurntable } from './VinylTurntable';
import { WatchVideoViewport } from './WatchVideoViewport';

interface DashboardViewProps {
  engine: AudioEngineSnapshot;
  dsp: DspSettings;
  storedTrackCount: number;
  recentTracks: Track[];
  isInAppPip: boolean;
  onToggleInAppPip: () => void;
  onQuickPlay: () => void;
  onTogglePlay: () => void;
  onPlayTrack: (track: Track) => void;
  onOpenDsp: () => void;
  onPickSong: () => void;
  onPickFolder: () => void;
  onNavigate: (tab: ActiveTab) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  engine,
  dsp,
  storedTrackCount,
  recentTracks,
  isInAppPip,
  onToggleInAppPip,
  onQuickPlay,
  onTogglePlay,
  onPlayTrack,
  onOpenDsp,
  onPickSong,
  onPickFolder,
  onNavigate,
}) => {
  const activeIsRunning = engine.isPlaying;
  const [deckMode, setDeckMode] = useState<'turntable' | 'video'>('turntable');
  const currentTrack = engine.currentTrack;

  return (
    <div className="space-y-8">
      {/* Editorial Now Playing Hero */}
      <section className="rounded-3xl border border-white/[0.08] bg-[#0B0C11] p-5 sm:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#9CA3AF]">
              {currentTrack
                ? `${activeIsRunning ? 'Now playing' : 'Paused'} · ${currentTrack.artist}`
                : storedTrackCount > 0
                  ? `${storedTrackCount} ${storedTrackCount === 1 ? 'song' : 'songs'} in your library`
                  : 'Your music, local and streamed'}
            </p>
            <h1 className="mt-1.5 font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-[#F4F3F0] text-balance leading-[1.05]">
              {currentTrack ? currentTrack.title : 'Listen without limits.'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium');
                if (currentTrack) {
                  onTogglePlay();
                } else {
                  onQuickPlay();
                }
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#E11D48] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#BE123C] transition-colors whitespace-nowrap cursor-pointer"
            >
              {activeIsRunning ? (
                <>
                  <Pause className="h-4 w-4 fill-current" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" />
                  <span>{currentTrack ? 'Resume' : 'Play music'}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onOpenDsp();
              }}
              className="liquid-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium text-[#F4F3F0] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sliders className="h-4 w-4 text-[#E11D48]" />
              <span>Equalizer</span>
            </button>
          </div>
        </div>

        {/* Live Frequency Spectrum */}
        <div className="mt-6">
          <SpectrumVisualizer isPlaying={activeIsRunning} dsp={dsp} />
        </div>

        {/* Clean Unboxed Quick Actions Strip */}
        <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2 border-t border-white/[0.07] pt-4">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onPickSong();
            }}
            className="kago-press-subtle flex min-h-[48px] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <Music className="h-4 w-4 shrink-0 text-[#E11D48]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F4F3F0] truncate">Add song</div>
              <div className="text-xs text-[#9CA3AF] truncate">From device</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onPickFolder();
            }}
            className="kago-press-subtle flex min-h-[48px] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <FolderOpen className="h-4 w-4 shrink-0 text-[#E11D48]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F4F3F0] truncate">Import folder</div>
              <div className="text-xs text-[#9CA3AF] truncate">Batch scan</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onNavigate('stream');
            }}
            className="kago-press-subtle flex min-h-[48px] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <Radio className="h-4 w-4 shrink-0 text-[#E11D48]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F4F3F0] truncate">Stream</div>
              <div className="text-xs text-[#9CA3AF] truncate">Search online</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onNavigate('lyrics');
            }}
            className="kago-press-subtle flex min-h-[48px] items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
          >
            <Mic2 className="h-4 w-4 shrink-0 text-[#E11D48]" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#F4F3F0] truncate">Lyrics</div>
              <div className="text-xs text-[#9CA3AF] truncate">Synced view</div>
            </div>
          </button>
        </div>
      </section>

      {/* Player Stage + Sound Profile */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Turntable / Video Stage */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Deck display mode"
              className="liquid-glass-pill-rail inline-flex items-center gap-1 rounded-full p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={deckMode === 'turntable'}
                onClick={() => {
                  triggerHaptic('light');
                  setDeckMode('turntable');
                }}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  deckMode === 'turntable'
                    ? 'liquid-glass-lens text-[#F4F3F0]'
                    : 'text-[#9CA3AF] hover:text-[#F4F3F0]'
                }`}
              >
                <Disc3 className="h-3.5 w-3.5 text-[#E11D48]" />
                <span>Turntable</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={deckMode === 'video'}
                onClick={() => {
                  triggerHaptic('light');
                  setDeckMode('video');
                }}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  deckMode === 'video'
                    ? 'liquid-glass-lens text-[#F4F3F0]'
                    : 'text-[#9CA3AF] hover:text-[#F4F3F0]'
                }`}
              >
                <Video className="h-3.5 w-3.5 text-[#E11D48]" />
                <span>Video</span>
              </button>
            </div>

            {currentTrack?.youtubeId && deckMode === 'turntable' && (
              <span className="text-xs text-[#9CA3AF]">Video ready</span>
            )}
          </div>

          <div className="rounded-3xl border border-white/[0.08] bg-[#0B0C11] p-4 sm:p-6">
            {deckMode === 'turntable' ? (
              <div className="kago-panel-enter">
                <VinylTurntable
                  track={currentTrack}
                  isPlaying={activeIsRunning}
                  onTogglePlay={() => {
                    triggerHaptic('light');
                    if (currentTrack) {
                      onTogglePlay();
                    } else {
                      onQuickPlay();
                    }
                  }}
                />
              </div>
            ) : (
              <WatchVideoViewport
                track={currentTrack}
                isPlaying={activeIsRunning}
                currentTime={engine.currentTime}
                zIndex={30}
                isInAppPip={isInAppPip}
                onToggleInAppPip={onToggleInAppPip}
                onOpenStream={() => onNavigate('stream')}
              />
            )}
          </div>
        </div>

        {/* Right: Clean Sound Settings Summary */}
        <div className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between min-h-[44px]">
            <h2 className="font-display text-lg font-bold text-[#F4F3F0]">Sound profile</h2>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onOpenDsp();
              }}
              className="text-xs font-semibold text-[#FF4D6D] hover:underline cursor-pointer whitespace-nowrap"
            >
              Tune audio
            </button>
          </div>

          <div className="rounded-3xl border border-white/[0.08] bg-[#0B0C11] px-5 py-2 sm:px-6">
            <dl className="divide-y divide-white/[0.07] text-sm">
              <div className="flex items-center justify-between py-3.5">
                <dt className="text-[#9CA3AF]">EQ preset</dt>
                <dd className="font-semibold text-[#F4F3F0]">{dsp.preset}</dd>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <dt className="text-[#9CA3AF]">Bass boost</dt>
                <dd
                  className={`font-mono-tabular font-semibold ${
                    dsp.bassBoostEnabled ? 'text-[#FF4D6D]' : 'text-[#9CA3AF]'
                  }`}
                >
                  {dsp.bassBoostEnabled ? `+${dsp.bassBoostDb} dB` : 'Off'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <dt className="text-[#9CA3AF]">Crossfade</dt>
                <dd className="font-mono-tabular font-semibold text-[#F4F3F0]">
                  {dsp.crossfadeSeconds <= 0 ? 'Off' : `${dsp.crossfadeSeconds.toFixed(1)}s`}
                </dd>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <dt className="text-[#9CA3AF]">Sample rate</dt>
                <dd className="font-mono-tabular font-semibold text-[#F4F3F0]">
                  {(engine.sampleRate / 1000).toFixed(1)} kHz
                </dd>
              </div>
              <div className="flex items-center justify-between py-3.5">
                <dt className="text-[#9CA3AF]">Saved tracks</dt>
                <dd className="font-mono-tabular font-semibold text-[#F4F3F0]">
                  {storedTrackCount}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* Recently Saved / Local Library */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#F4F3F0]">
              Recently added
            </h2>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              {recentTracks.length > 0
                ? 'Jump straight back into your offline downloads and local music'
                : 'Add local songs or save streams for offline listening'}
            </p>
          </div>
          {recentTracks.length > 0 && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onNavigate('library');
              }}
              className="text-xs font-semibold text-[#FF4D6D] hover:underline cursor-pointer whitespace-nowrap"
            >
              See all
            </button>
          )}
        </div>

        {recentTracks.length === 0 ? (
          <div className="flex flex-col items-start justify-between gap-4 rounded-3xl border border-white/[0.08] bg-[#0B0C11] p-6 sm:flex-row sm:items-center">
            <div className="max-w-md">
              <h3 className="font-display text-base font-bold text-[#F4F3F0]">
                Your library is empty
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#9CA3AF]">
                Import songs or a folder from your device, or search and stream music online.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onPickFolder();
                }}
                className="liquid-glass-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-[#F4F3F0] cursor-pointer whitespace-nowrap"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#E11D48]" />
                <span>Import folder</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onNavigate('stream');
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#E11D48] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BE123C] cursor-pointer whitespace-nowrap"
              >
                <Radio className="h-3.5 w-3.5" />
                <span>Explore stream</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.07] rounded-3xl border border-white/[0.08] bg-[#0B0C11] overflow-hidden">
            {recentTracks.slice(0, 6).map((track) => {
              const isCurrent = currentTrack?.id === track.id;
              const isTrackPlaying = isCurrent && activeIsRunning;

              return (
                <div
                  key={track.id}
                  onClick={() => {
                    triggerHaptic('selection');
                    if (isCurrent) {
                      onTogglePlay();
                    } else {
                      onPlayTrack(track);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isCurrent) onTogglePlay();
                      else onPlayTrack(track);
                    }
                  }}
                  className={`flex items-center gap-3.5 px-4 py-3 sm:px-5 transition-colors cursor-pointer ${
                    isCurrent ? 'bg-[#E11D48]/[0.08]' : 'hover:bg-white/[0.035]'
                  }`}
                >
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/[0.06]">
                    {track.artworkUrl ? (
                      <img
                        src={track.artworkUrl}
                        alt={track.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Music className="h-5 w-5 text-[#E11D48]" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <h3
                      className={`truncate text-sm font-semibold ${
                        isCurrent ? 'text-[#FF4D6D]' : 'text-[#F4F3F0]'
                      }`}
                    >
                      {track.title}
                    </h3>
                    <p className="mt-0.5 truncate text-xs text-[#9CA3AF]">
                      {track.artist}
                      {track.album && track.album !== 'YouTube Music Stream' ? ` · ${track.album}` : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('selection');
                      if (isCurrent) {
                        onTogglePlay();
                      } else {
                        onPlayTrack(track);
                      }
                    }}
                    aria-label={isTrackPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
                      isTrackPlaying
                        ? 'bg-[#E11D48] text-white'
                        : 'bg-white/[0.06] text-[#F4F3F0] hover:bg-white/[0.12]'
                    }`}
                  >
                    {isTrackPlaying ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="h-4 w-4 fill-current ml-0.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
