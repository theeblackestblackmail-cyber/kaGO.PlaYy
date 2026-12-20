import React from 'react';
import { Sliders, WifiOff } from 'lucide-react';
import type { ActiveTab } from '../types/audio';
import { triggerHaptic } from '../utils/haptics';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenDsp: () => void;
  isOnline: boolean;
  isPlaying: boolean;
}

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'dashboard', label: 'Home' },
  { id: 'stream', label: 'Stream' },
  { id: 'library', label: 'Library' },
  { id: 'search', label: 'Search' },
  { id: 'settings', label: 'Settings' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenDsp,
  isOnline,
}) => {
  return (
    <div className="sticky top-0 z-40 pt-[env(safe-area-inset-top)]">
      {!isOnline && (
        <div
          role="status"
          className="flex items-center justify-center gap-2 border-b border-[#E11D48]/25 bg-[#1A080D]/90 px-3 py-1.5 text-center text-xs font-medium text-[#FDA4AF] backdrop-blur-md"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#E11D48]" />
          <span className="truncate">Offline mode — playing saved &amp; downloaded songs</span>
        </div>
      )}

      <header className="liquid-glass-nav">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          {/* Left: Clean Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onSelectTab('dashboard');
            }}
            className="flex items-center text-left whitespace-nowrap shrink-0 cursor-pointer group"
            aria-label="kaGO.PIaY Home"
          >
            <span className="font-display text-lg font-extrabold tracking-tight text-[#F4F3F0] group-hover:text-white transition-colors">
              kaGO.<span className="text-[#E11D48]">PIaY</span>
            </span>
          </button>

          {/* Center: Floating Liquid Glass Navigation Rail */}
          <nav
            aria-label="Main navigation"
            className="liquid-glass-pill-rail hidden md:flex items-center gap-1 rounded-full p-1"
          >
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    onSelectTab(item.id);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`relative rounded-full px-4 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-all duration-200 ${
                    active
                      ? 'liquid-glass-lens text-[#F4F3F0]'
                      : 'text-[#9CA3AF] hover:text-[#F4F3F0]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Right: Matching Liquid Glass Equalizer Control */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onOpenDsp();
              }}
              aria-label="Open Equalizer"
              title="Equalizer & Audio"
              className="liquid-glass-btn flex h-10 w-10 items-center justify-center rounded-full text-[#F4F3F0] hover:text-[#FF4D6D] transition-colors cursor-pointer"
            >
              <Sliders className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>
    </div>
  );
};
