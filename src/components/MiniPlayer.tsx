import React from 'react';
import {
  ChevronUp,
  Heart,
  Music2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
} from 'lucide-react';
import type { Track } from '../types/audio';
import { formatDuration } from '../utils/lrcParser';
import { resolveNativeLocalArtworkUrl } from '../utils/nativeMediaBridge';
import { triggerHaptic } from '../utils/haptics';

interface MiniPlayerProps {
  track: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  isFavorite: boolean;
  onTogglePlay: () => void;
  onSeekBy: (seconds: number) => void;
  onNext: () => void;
  onToggleFavorite: (trackId: string) => void;
  onExpand: () => void;
}

export const MiniPlayer: React.FC<MiniPlayerProps> = ({
  track,
  isPlaying,
  currentTime,
  duration,
  isFavorite,
  onTogglePlay,
  onSeekBy,
  onNext,
  onToggleFavorite,
  onExpand,
}) => {
  if (!track) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      data-testid="floating-mini-player"
      className="kago-sheet-slide liquid-glass-player fixed inset-x-3 bottom-[calc(72px+max(0.55rem,env(safe-area-inset-bottom)))] md:bottom-4 md:inset-x-auto md:left-1/2 md:-translate-x-1/2 md:w-[calc(100%-2rem)] md:max-w-3xl z-30 overflow-hidden rounded-[22px]"
    >
      {/* Crisp Minimal Progress Line */}
      <div className="h-[2px] w-full bg-white/15">
        <div
          className="h-full bg-[#E11D48] transition-[width] duration-150"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="flex items-center justify-between gap-2 sm:gap-3 px-2.5 py-2 sm:px-3.5 sm:py-2">
        {/* Track Info Trigger -> Opens Fullscreen Player */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            onExpand();
          }}
          aria-label={`Expand fullscreen player for ${track.title}`}
          className="kago-press-subtle flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer group"
        >
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/[0.06]">
            {(() => {
              const artSrc = track.artworkUrl || resolveNativeLocalArtworkUrl(track.localUri);
              return artSrc ? (
                <img
                  src={artSrc}
                  alt={track.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Music2 className="h-4.5 w-4.5 text-[#E11D48]" />
              );
            })()}
          </div>

          <div className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-[#F4F3F0] group-hover:text-white leading-tight">
              {track.title}
            </span>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#9CA3AF]">
              <span className="truncate">{track.artist}</span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="hidden sm:inline shrink-0 font-mono-tabular text-[11px]">
                {formatDuration(currentTime)} / {formatDuration(duration)}
              </span>
            </div>
          </div>
        </button>

        {/* Transport Controls */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onToggleFavorite(track.id);
            }}
            aria-label={isFavorite ? `Remove ${track.title} from favorites` : `Favorite ${track.title}`}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors cursor-pointer ${
              isFavorite ? 'text-[#FF4D6D]' : 'text-[#9CA3AF] hover:text-white'
            }`}
          >
            <Heart className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onSeekBy(-10);
            }}
            aria-label="Rewind 10 seconds"
            title="Rewind 10s"
            className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full text-[#C7C9D1] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              onTogglePlay();
            }}
            aria-label={isPlaying ? 'Pause playback' : 'Play track'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E11D48] text-white hover:bg-[#BE123C] transition-colors cursor-pointer"
          >
            {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onSeekBy(10);
            }}
            aria-label="Forward 10 seconds"
            title="Forward 10s"
            className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full text-[#C7C9D1] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
          >
            <RotateCw className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onNext();
            }}
            aria-label="Skip to next track"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#C7C9D1] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
          >
            <SkipForward className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onExpand();
            }}
            aria-label="Open fullscreen player"
            className="hidden sm:flex h-9 w-9 items-center justify-center rounded-full text-[#9CA3AF] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
          >
            <ChevronUp className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
