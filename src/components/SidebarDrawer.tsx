import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Archive,
  Crown,
  EyeOff,
  History,
  LogOut,
  MessageSquare,
  Plus,
  Settings,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import type {
  AspectRatio,
  ChatSessionArchive,
  GeneratedArtwork,
  UserQuotaProfile,
} from '../types/studio';
import {
  DAILY_LIMITS,
  canManageUsers,
  formatTierLabel,
  getChatAccessState,
  getRemainingImageQuota,
  isUnlimitedProfile,
} from '../utils/studioLogic';

interface SidebarDrawerProps {
  profile: UserQuotaProfile;
  vaultItems: GeneratedArtwork[];
  chatArchives: ChatSessionArchive[];
  defaultAspectRatio: AspectRatio;
  promptEnhancerEnabled: boolean;
  ghostModeActive: boolean;
  privacyBlur: boolean;
  peekedArtworkIds: Record<string, boolean>;
  onClose: () => void;
  onNewSession: () => void;
  onOpenVault: () => void;
  onInspectArtwork: (artwork: GeneratedArtwork) => void;
  onRestoreChatArchive: (archive: ChatSessionArchive) => void;
  onDefaultAspectRatioChange: (ratio: AspectRatio) => void;
  onTogglePromptEnhancer: () => void;
  onToggleGhostMode: () => void;
  onOpenAdminPower: () => void;
  onSignOut: () => void;
}

const SPRING = { type: 'spring' as const, stiffness: 400, damping: 36 };
const ASPECT_OPTIONS: AspectRatio[] = ['1:1', '16:9', '9:16'];

interface QuotaBarProps {
  label: string;
  remaining: number;
  limit: number;
  accent?: 'crimson' | 'neutral';
}

function QuotaProgressBar({ label, remaining, limit, accent = 'neutral' }: QuotaBarProps) {
  const pct = limit > 0 ? Math.max(0, Math.min(100, Math.round((remaining / limit) * 100))) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11.5px] tabular-nums">
        <span className="text-[#8A8F98]">{label}</span>
        <span className="font-mono text-[11px] text-[#F4F4F6]">
          {remaining} / {limit}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            accent === 'crimson' ? 'bg-[#E5484D]' : 'bg-[#F4F4F6]/80'
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export const SidebarDrawer: React.FC<SidebarDrawerProps> = ({
  profile,
  vaultItems,
  chatArchives,
  defaultAspectRatio,
  promptEnhancerEnabled,
  ghostModeActive,
  privacyBlur,
  peekedArtworkIds,
  onClose,
  onNewSession,
  onOpenVault,
  onInspectArtwork,
  onRestoreChatArchive,
  onDefaultAspectRatioChange,
  onTogglePromptEnhancer,
  onToggleGhostMode,
  onOpenAdminPower,
  onSignOut,
}) => {
  const [historyTab, setHistoryTab] = useState<'vault' | 'chats'>('vault');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const unlimited = isUnlimitedProfile(profile);
  const superAdmin = canManageUsers(profile);
  const tierLabel = formatTierLabel(profile);
  const imgQuota = getRemainingImageQuota(profile);
  const chatAccess = getChatAccessState(profile);

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="OnBound Sidebar"
      data-testid="sidebar-drawer"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-start bg-black/70 backdrop-blur-sm"
    >
      <motion.aside
        initial={{ x: '-100%' }}
        animate={{ x: 0 }}
        exit={{ x: '-100%' }}
        transition={SPRING}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[320px] flex-col bg-[#050505] border-r border-white/[0.08] shadow-[24px_0_80px_rgba(0,0,0,0.92)]"
      >
        {/* Drawer Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
          <div className="flex items-center select-none">
            <img src="/logo.svg" alt="OnBound" className="h-7 w-auto object-contain select-none" />
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close sidebar"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.07] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* 1. + Yeni Sohbet (New Session) */}
          <button
            type="button"
            data-testid="sidebar-new-session"
            onClick={() => {
              onNewSession();
              onClose();
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-[#F4F4F6] hover:bg-white text-[#050505] px-4 py-2.5 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 stroke-[2.4]" aria-hidden="true" />
            <span>Yeni Sohbet</span>
          </button>

          {/* 2. Geçmiş (History / Vault) */}
          <section className="space-y-2.5" aria-label="Geçmiş">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8F98]">
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Geçmiş</span>
              </div>
              <div className="flex items-center rounded-full bg-white/[0.04] p-0.5 border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setHistoryTab('vault')}
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    historyTab === 'vault'
                      ? 'bg-white/[0.12] text-[#F4F4F6]'
                      : 'text-[#8A8F98] hover:text-[#F4F4F6]'
                  }`}
                >
                  Vault ({vaultItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryTab('chats')}
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    historyTab === 'chats'
                      ? 'bg-white/[0.12] text-[#F4F4F6]'
                      : 'text-[#8A8F98] hover:text-[#F4F4F6]'
                  }`}
                >
                  Chat ({chatArchives.length})
                </button>
              </div>
            </div>

            {historyTab === 'vault' ? (
              <div className="space-y-2">
                {vaultItems.length === 0 ? (
                  <p className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-3 text-[12px] text-[#8A8F98]">
                    Henüz kayıtlı görsel yok.
                  </p>
                ) : (
                  <div className="grid grid-cols-4 gap-1.5">
                    {vaultItems.slice(0, 4).map((item) => {
                      const isHidden = privacyBlur && !peekedArtworkIds[item.id];
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onInspectArtwork(item);
                            onClose();
                          }}
                          title={isHidden ? 'Hidden • Click to inspect' : item.prompt}
                          className="group relative aspect-square overflow-hidden rounded-xl border border-white/[0.08] bg-[#0B0C10] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                        >
                          <img
                            src={item.imageUrl}
                            alt={item.prompt}
                            referrerPolicy="no-referrer"
                            data-privacy-blurred={isHidden ? 'true' : 'false'}
                            className={`h-full w-full object-cover transition-[transform,filter] duration-200 ${
                              isHidden ? 'blur-xl scale-105' : 'group-hover:scale-105'
                            }`}
                          />
                          {isHidden ? (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 text-[#F4F4F6]"
                            >
                              <EyeOff className="w-3.5 h-3.5 text-[#E5484D]" />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenVault();
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.06] px-3 py-2 text-[12px] text-[#F4F4F6] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Archive className="w-3.5 h-3.5 text-[#8A8F98]" aria-hidden="true" />
                    <span>Tüm Vault Arşivi</span>
                  </span>
                  <span className="font-mono text-[11px] text-[#8A8F98] tabular-nums">
                    {vaultItems.length}
                  </span>
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                {chatArchives.length === 0 ? (
                  <p className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-3 text-[12px] text-[#8A8F98]">
                    Önceki sohbet kaydı bulunmuyor.
                  </p>
                ) : (
                  chatArchives.slice(0, 5).map((thread) => (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => {
                        onRestoreChatArchive(thread);
                        onClose();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.06] px-3 py-2 text-left text-[12px] text-[#F4F4F6]/90 transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5 shrink-0 text-[#8A8F98]" aria-hidden="true" />
                      <span className="truncate">{thread.title}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </section>

          {/* 3. Günlük Limit (Daily Limits) */}
          <section
            className="space-y-3 border-t border-white/[0.08] pt-5"
            aria-label="Günlük Limit"
            data-testid="sidebar-daily-limits"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8F98]">
                Günlük Limit
              </span>
              <span
                className={`font-mono text-[10px] tracking-[0.06em] whitespace-nowrap ${
                  unlimited ? 'text-[#E5484D]' : 'text-[#8A8F98]'
                }`}
              >
                {tierLabel}
              </span>
            </div>

            {unlimited ? (
              <div className="rounded-2xl border border-[#E5484D]/25 bg-[#E5484D]/[0.07] px-3.5 py-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[#F4F4F6]">Admin Power</span>
                  <span className="font-mono text-[11px] text-[#E5484D]">∞ UNLIMITED</span>
                </div>
                <p className="text-[11px] text-[#8A8F98]">
                  STD, ANIME, RAW, GHOST ve Chat limitleri sınırsız.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5">
                <QuotaProgressBar
                  label="HIGH Model (STD/ANIME)"
                  remaining={imgQuota.high}
                  limit={DAILY_LIMITS.highImg}
                />
                <QuotaProgressBar
                  label="MID Model"
                  remaining={imgQuota.mid}
                  limit={DAILY_LIMITS.midImg}
                />
                <QuotaProgressBar
                  label="LOW Model"
                  remaining={imgQuota.low}
                  limit={DAILY_LIMITS.lowImg}
                />
                <div className="pt-1 border-t border-white/[0.06]">
                  {chatAccess.lockedByLowTier ? (
                    <div className="flex items-center justify-between text-[11.5px]">
                      <span className="text-[#8A8F98]">Chat Erişimi</span>
                      <span className="font-mono text-[10.5px] text-[#E5484D]">Kilitli (Low)</span>
                    </div>
                  ) : (
                    <QuotaProgressBar
                      label="Günlük Chat"
                      remaining={chatAccess.remaining ?? 0}
                      limit={DAILY_LIMITS.midChatMsgs}
                    />
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 4. Ayarlar (Settings) */}
          <section className="space-y-3 border-t border-white/[0.08] pt-5" aria-label="Ayarlar">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.08em] text-[#8A8F98]">
              <Settings className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ayarlar</span>
            </div>

            <div className="space-y-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5">
              {/* Default Aspect Ratio */}
              <div className="space-y-1.5">
                <span className="text-[12px] text-[#8A8F98]">Varsayılan En-Boy Oranı</span>
                <div className="grid grid-cols-3 gap-1">
                  {ASPECT_OPTIONS.map((ratio) => {
                    const active = defaultAspectRatio === ratio;
                    return (
                      <button
                        key={ratio}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onDefaultAspectRatioChange(ratio)}
                        className={`rounded-xl py-1.5 font-mono text-[11px] tabular-nums transition-colors cursor-pointer ${
                          active
                            ? 'bg-white/[0.14] text-[#F4F4F6] border border-white/[0.14]'
                            : 'bg-white/[0.02] text-[#8A8F98] border border-white/[0.05] hover:text-[#F4F4F6]'
                        }`}
                      >
                        {ratio}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Prompt Enhancer Toggle */}
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 shrink-0 text-[#8A8F98]" aria-hidden="true" />
                  <span className="text-[12px] text-[#F4F4F6] truncate">Prompt Enhancer</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={promptEnhancerEnabled}
                  aria-label="Prompt Enhancer toggle"
                  onClick={onTogglePromptEnhancer}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    promptEnhancerEnabled ? 'bg-[#F4F4F6]' : 'bg-white/[0.12]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                      promptEnhancerEnabled
                        ? 'translate-x-4.5 bg-[#050505]'
                        : 'translate-x-1 bg-[#8A8F98]'
                    }`}
                  />
                </button>
              </div>

              {/* GHOST Privacy Toggle */}
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                <div className="flex items-center gap-2 min-w-0">
                  <EyeOff
                    className={`w-3.5 h-3.5 shrink-0 ${
                      ghostModeActive ? 'text-[#E5484D]' : 'text-[#8A8F98]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-[12px] text-[#F4F4F6] truncate">GHOST Gizlilik Modu</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={ghostModeActive}
                  aria-label="GHOST privacy toggle"
                  onClick={onToggleGhostMode}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    ghostModeActive ? 'bg-[#E5484D]' : 'bg-white/[0.12]'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                      ghostModeActive
                        ? 'translate-x-4.5 bg-[#F4F4F6]'
                        : 'translate-x-1 bg-[#8A8F98]'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* 5. Hesabım (My Account Footer) */}
        <div
          className="shrink-0 border-t border-white/[0.08] bg-[#070709] p-4 space-y-3"
          aria-label="Hesabım"
        >
          <div className="flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#8A8F98]">
            <User className="w-3 h-3" aria-hidden="true" />
            <span>Hesabım</span>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.07] border border-white/[0.1] font-mono text-[11px] font-semibold text-[#F4F4F6]">
              {profile.avatarInitials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-[13px] font-semibold text-[#F4F4F6]">
                  {profile.displayName}
                </p>
                <span
                  className={`font-mono text-[9.5px] tracking-[0.06em] whitespace-nowrap ${
                    unlimited ? 'text-[#E5484D]' : 'text-[#8A8F98]'
                  }`}
                >
                  {tierLabel}
                </span>
              </div>
              <p className="truncate text-[11.5px] text-[#8A8F98]">{profile.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-0.5">
            {superAdmin ? (
              <button
                type="button"
                data-testid="sidebar-admin-power"
                onClick={() => {
                  onClose();
                  onOpenAdminPower();
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#E5484D]/14 hover:bg-[#E5484D]/22 border border-[#E5484D]/35 px-3 py-2 text-[12px] font-medium text-[#E5484D] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Admin Power</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => {
                onClose();
                onSignOut();
              }}
              className={`flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.07] px-3 py-2 text-[12px] font-medium text-[#F4F4F6]/85 hover:text-[#F4F4F6] transition-colors cursor-pointer whitespace-nowrap ${
                superAdmin ? '' : 'w-full'
              }`}
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </motion.aside>
    </motion.div>
  );
};
