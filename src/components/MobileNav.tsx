import React from 'react';
import { Home, Library, Radio, Search, Settings } from 'lucide-react';
import type { ActiveTab } from '../types/audio';
import { triggerHaptic } from '../utils/haptics';

interface MobileNavProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
}

const MOBILE_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', Icon: Home },
  { id: 'stream', label: 'Stream', Icon: Radio },
  { id: 'library', label: 'Library', Icon: Library },
  { id: 'search', label: 'Search', Icon: Search },
  { id: 'settings', label: 'Settings', Icon: Settings },
];

export const MobileNav: React.FC<MobileNavProps> = ({ activeTab, onSelectTab }) => {
  const handleTap = (tab: ActiveTab) => {
    triggerHaptic('light');
    onSelectTab(tab);
  };

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-3 bottom-[max(0.55rem,env(safe-area-inset-bottom))] z-40 md:hidden"
    >
      <div className="liquid-glass-dock grid grid-cols-5 items-center gap-0.5 rounded-[28px] p-1.5">
        {MOBILE_ITEMS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleTap(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative z-10 flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-[22px] px-1 py-1 text-[11px] font-medium transition-all duration-200 cursor-pointer ${
                active
                  ? 'liquid-glass-lens text-[#F4F3F0]'
                  : 'text-[#9CA3AF] hover:text-[#F4F3F0]'
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] transition-transform duration-200 ${
                  active ? 'text-[#E11D48] scale-[1.06]' : 'scale-100'
                }`}
              />
              <span className="truncate max-w-full whitespace-nowrap leading-none">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
