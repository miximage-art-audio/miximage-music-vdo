import React from 'react';
import { Film } from 'lucide-react';
import { STUDIO_LOGO_URL } from '../engine/demoArtworks';

export type WorkspaceTab = 'studio' | 'drive' | 'code' | 'architecture' | 'guide';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenRenderModal: () => void;
  isRendering: boolean;
  canRender: boolean;
}

const NAV_ITEMS: Array<{ key: WorkspaceTab; label: string }> = [
  { key: 'studio', label: 'สตูดิโอพรีวิว' },
  { key: 'drive', label: 'Google Drive' },
  { key: 'code', label: 'โค้ด GitHub Actions' },
  { key: 'architecture', label: 'สถาปัตยกรรม DSP' },
  { key: 'guide', label: 'คู่มือติดตั้ง' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenRenderModal,
  isRendering,
  canRender,
}) => {
  return (
    <header className="metal-topbar-3d sticky top-0 z-30 shrink-0">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 md:h-13 flex items-center justify-between gap-8">
        {/* Zone 1: Brand wordmark & Logo */}
        <button
          type="button"
          onClick={() => onSelectTab('studio')}
          className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-engraved whitespace-nowrap shrink-0 hover:opacity-85 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 rounded-xl px-1.5 py-0.5"
        >
          <span className="h-9 w-12 rounded-xl bg-white/95 border border-slate-400/70 shadow-[inset_0_1px_2px_rgba(15,23,42,0.16),0_1px_2px_rgba(255,255,255,0.8)] p-0.5 flex items-center justify-center shrink-0 overflow-hidden">
            <img
              src={STUDIO_LOGO_URL}
              alt="MixImage Studio Logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </span>
          <span className="font-bold tracking-tight text-engraved">MixImage Studio</span>
        </button>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav
          aria-label="เมนูหลัก"
          className="hidden md:flex items-center gap-6 overflow-x-auto"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectTab(item.key)}
                aria-current={active ? 'page' : undefined}
                className={`text-sm font-semibold whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 ${
                  active
                    ? 'border-[#0D1117] text-engraved'
                    : 'border-transparent text-engraved-sub hover:text-engraved hover:border-slate-500/70'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenRenderModal}
            disabled={!canRender || isRendering}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl metal-btn-active disabled:opacity-45 disabled:cursor-not-allowed text-sm font-semibold whitespace-nowrap shrink-0 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
          >
            <Film className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{isRendering ? 'กำลังเรนเดอร์...' : 'เรนเดอร์ .MP4 / วิดีโอ'}</span>
          </button>
        </div>
      </div>

      {/* Mobile compact single-line nav bar */}
      <nav
        aria-label="เมนูหลักบนมือถือ"
        className="flex md:hidden items-center justify-between gap-1 px-3 pb-2 overflow-x-auto border-t border-slate-400/50 pt-1.5"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectTab(item.key)}
              aria-current={active ? 'page' : undefined}
              className={`text-[11px] font-semibold whitespace-nowrap shrink-0 px-2.5 py-1 rounded-lg transition-all ${
                active
                  ? 'metal-btn-active'
                  : 'text-engraved-sub hover:text-engraved'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
