import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { PanelLeft } from 'lucide-react';
import type { WorkspaceMode } from '../types/studio';

interface TopBarProps {
  activeMode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  showModeSwitcher: boolean;
  onOpenSidebar: () => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

const MODES: Array<{ id: WorkspaceMode; label: string }> = [
  { id: 'visual', label: 'Image' },
  { id: 'dialogue', label: 'Chat' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeMode,
  onModeChange,
  showModeSwitcher,
  onOpenSidebar,
}) => {
  return (
    <header className="relative z-30 h-14 shrink-0 w-full border-b border-white/[0.06] bg-[#060608]/92 backdrop-blur-xl">
      <div className="mx-auto grid h-full max-w-[1440px] grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 sm:px-6">
        {/* Left: Compact Sidebar Toggle + Subtle UNBOUND Wordmark */}
        <div className="flex items-center gap-2.5 select-none min-w-0">
          <motion.button
            type="button"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING}
            onClick={onOpenSidebar}
            data-testid="sidebar-toggle-btn"
            aria-label="Open sidebar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.08] hover:border-white/[0.14] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
          >
            <PanelLeft className="w-4 h-4" aria-hidden="true" />
          </motion.button>

          <div className="flex items-center gap-2 shrink-0">
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
              className="shrink-0"
            >
              <circle cx="12" cy="12" r="8.25" stroke="#F4F4F6" strokeWidth="2.4" />
              <rect x="10.8" y="1.75" width="2.4" height="8.8" rx="1" fill="#E5484D" />
            </svg>
            <span className="text-[13px] font-semibold tracking-[0.16em] text-[#F4F4F6]/90 whitespace-nowrap">
              UNBOUND
            </span>
          </div>
        </div>

        {/* Center: Ephemeral Image | Chat Switcher (Auto-hides on first prompt) */}
        <div className="flex items-center justify-center">
          <AnimatePresence mode="wait">
            {showModeSwitcher ? (
              <motion.nav
                key="ephemeral-mode-switcher"
                data-testid="mode-switcher"
                aria-label="Workspace modes"
                role="tablist"
                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.94 }}
                transition={SPRING}
                className="relative flex items-center rounded-full bg-white/[0.04] p-1 border border-white/[0.08] shrink-0"
              >
                {MODES.map((mode) => {
                  const isSelected = activeMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => onModeChange(mode.id)}
                      className={`relative z-10 px-4 sm:px-5 py-1 text-[12.5px] font-medium whitespace-nowrap shrink-0 rounded-full transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                        isSelected ? 'text-[#F4F4F6]' : 'text-[#8A8F98] hover:text-[#F4F4F6]/85'
                      }`}
                    >
                      {isSelected ? (
                        <motion.span
                          layoutId="unbound-mode-pill"
                          transition={SPRING}
                          className="absolute inset-0 -z-10 rounded-full bg-white/[0.11] border border-white/[0.08] shadow-[0_2px_12px_rgba(0,0,0,0.45)]"
                        />
                      ) : null}
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </motion.nav>
            ) : null}
          </AnimatePresence>
        </div>

        {/* Right: Intentionally clean obsidian negative space */}
        <div className="flex items-center justify-end" aria-hidden="true" />
      </div>
    </header>
  );
};
