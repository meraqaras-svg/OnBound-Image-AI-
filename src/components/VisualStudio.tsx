import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Download,
  Expand,
  Eye,
  EyeOff,
  Image as ImageIcon,
  MessageSquare,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  GeneratedArtwork,
  GenerationProgress,
  PendingVisualGeneration,
} from '../types/studio';
import { QUALITY_TIER_META } from '../utils/studioLogic';
import {
  formatActiveEngineBadge,
  getEngineDisplayLabel,
  getStdStyleSubModeMeta,
} from '../utils/promptQuality';

interface VisualStudioProps {
  feedItems: GeneratedArtwork[];
  pendingGeneration: PendingVisualGeneration | null;
  progress: GenerationProgress | null;
  visualError?: string | null;
  onDismissError?: () => void;
  onCancelGeneration?: () => void;
  userEmail: string;
  isWindowBlurred: boolean;
  privacyBlur: boolean;
  peekedArtworkIds: Record<string, boolean>;
  onTogglePeekArtwork: (artworkId: string) => void;
  canUseChat: boolean;
  onInspectArtwork: (artwork: GeneratedArtwork) => void;
  onAskChat: (artwork: GeneratedArtwork) => void;
  onDownloadArtwork: (artwork: GeneratedArtwork) => void;
  onShareArtwork: (artwork: GeneratedArtwork) => void;
  onDeleteArtwork: (artwork: GeneratedArtwork) => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

function formatElapsed(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  if (safe < 60) return `${safe}sn`;
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}dk ${rem}sn`;
}

export const VisualStudio: React.FC<VisualStudioProps> = ({
  feedItems,
  pendingGeneration,
  progress,
  visualError = null,
  onDismissError,
  onCancelGeneration,
  userEmail,
  isWindowBlurred,
  privacyBlur,
  peekedArtworkIds,
  onTogglePeekArtwork,
  canUseChat,
  onInspectArtwork,
  onAskChat,
  onDownloadArtwork,
  onShareArtwork,
  onDeleteArtwork,
}) => {
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});
  const scrollEndRef = useRef<HTMLDivElement>(null);

  // Display chronologically (oldest -> newest) like a conversational feed
  const orderedFeed = [...feedItems].reverse();

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [feedItems.length, pendingGeneration?.id, visualError]);

  const elapsedSec = progress?.elapsedSec ?? 0;

  return (
    <div
      data-testid="visual-feed-scroll"
      className="min-h-0 flex-1 w-full overflow-y-auto pb-6"
    >
      <div className="mx-auto flex min-h-full w-full max-w-[780px] flex-col px-4 sm:px-6 pt-5">
        {orderedFeed.length === 0 && !pendingGeneration ? (
          <div className="my-auto flex flex-col items-center justify-center gap-3 text-center py-12">
            <img src="/logo.svg" alt="OnBound" className="h-7 w-auto object-contain select-none mb-1" />
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.035em] text-[#F4F4F6]">
              Beyond the limit.
            </h1>
            <p className="max-w-md text-sm text-[#8A8F98]">
              Choose STD, ANIME, or GHOST below and describe any frame.
            </p>
          </div>
        ) : (
          <div className="space-y-8" data-testid="visual-feed">
            {orderedFeed.map((art) => {
              const qMeta = QUALITY_TIER_META[art.qualityTier ?? 'mid'];
              const engineLabel = getEngineDisplayLabel(art.engine);
              const isGhost = art.isGhost || art.engine === 'ghost';
              const isPeeked = Boolean(peekedArtworkIds[art.id]);
              const isPrivacyHidden = privacyBlur && !isPeeked;
              const styleMeta =
                art.engine === 'standard_hf' && art.styleSubMode && art.styleSubMode !== 'general'
                  ? getStdStyleSubModeMeta(art.styleSubMode)
                  : null;

              return (
                <motion.div
                  key={art.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING}
                  className="space-y-3"
                >
                  {/* Prompt Bubble (Right-aligned) */}
                  <div className="flex flex-col items-end gap-1.5">
                    <div className="max-w-[85%] rounded-3xl bg-white/[0.065] border border-white/[0.07] px-5 py-3 text-[14.5px] leading-relaxed text-[#F4F4F6]">
                      {art.prompt}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5 px-2 font-mono text-[11px] text-[#8A8F98] tabular-nums">
                      <span>{qMeta.thinkingLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{engineLabel}</span>
                      {styleMeta ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#F4F4F6]/80">{styleMeta.label}</span>
                        </>
                      ) : null}
                      <span aria-hidden="true">·</span>
                      <span>{art.aspectRatio}</span>
                    </div>
                  </div>

                  {/* Generated Image Card (Bounded height prevents tall 9:16 overflow) */}
                  <div className="flex justify-start">
                    <div
                      className="group relative inline-flex max-w-full"
                      onContextMenu={(e) => {
                        if (isGhost) e.preventDefault();
                      }}
                    >
                      <motion.button
                        type="button"
                        data-testid={`generated-image-card-${art.id}`}
                        whileHover={{ scale: 1.006 }}
                        whileTap={{ scale: 0.992 }}
                        transition={SPRING}
                        onClick={() => onInspectArtwork(art)}
                        aria-label={`Inspect image: ${art.prompt}`}
                        className={`relative inline-flex max-w-full items-center justify-center overflow-hidden rounded-2xl bg-[#0C0D12] border border-white/[0.08] hover:border-white/[0.2] shadow-[0_24px_70px_rgba(0,0,0,0.72)] text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                          isGhost ? 'select-none' : ''
                        }`}
                      >
                        {!imageFailed[art.id] ? (
                          <img
                            src={art.imageUrl}
                            alt={art.prompt}
                            referrerPolicy={art.imageUrl.startsWith('data:') ? undefined : 'no-referrer'}
                            draggable={!isGhost}
                            onError={() => {
                              console.error('[ONBOUND VisualStudio] Görsel <img> olarak yüklenemedi:', {
                                id: art.id,
                                srcLength: art.imageUrl?.length ?? 0,
                                srcPrefix: art.imageUrl?.slice(0, 80),
                              });
                              setImageFailed((prev) => ({ ...prev, [art.id]: true }));
                            }}
                            data-privacy-blurred={isPrivacyHidden ? 'true' : 'false'}
                            className={`block max-h-[calc(100vh-310px)] w-auto max-w-full object-contain rounded-2xl transition-[transform,filter] duration-300 ${
                              isPrivacyHidden
                                ? 'blur-xl scale-105'
                                : isGhost && isWindowBlurred
                                  ? 'blur-[24px] scale-105'
                                  : 'group-hover:scale-[1.01]'
                            }`}
                          />
                        ) : (
                          <div className="flex h-64 w-80 flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#0F1016] via-[#060608] to-[#190D11] p-6 text-center">
                            <ImageIcon className="w-7 h-7 text-[#E5484D]" aria-hidden="true" />
                            <p className="text-xs font-medium text-[#E5484D]">
                              Görsel verisi tarayıcıda görüntülenemedi.
                            </p>
                            <p className="max-w-md text-xs text-[#F4F4F6]/80">{art.prompt}</p>
                          </div>
                        )}

                        {/* Privacy Blur Centered Badge */}
                        {isPrivacyHidden && !imageFailed[art.id] ? (
                          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/25 px-4">
                            <span
                              data-testid={`privacy-blur-badge-${art.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onTogglePeekArtwork(art.id);
                              }}
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  onTogglePeekArtwork(art.id);
                                }
                              }}
                              aria-label="Reveal hidden image"
                              className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/[0.16] bg-black/82 px-4 py-2 text-[12px] font-medium tracking-[0.01em] text-[#F4F4F6] backdrop-blur-md shadow-[0_10px_30px_rgba(0,0,0,0.72)] hover:border-white/[0.3] hover:bg-black/92 transition-colors cursor-pointer"
                            >
                              <EyeOff className="w-3.5 h-3.5 text-[#E5484D]" aria-hidden="true" />
                              <span>Hidden • Click to Peek</span>
                            </span>
                          </div>
                        ) : null}

                        {/* GHOST Dynamic User Email Watermark */}
                        {isGhost ? (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 overflow-hidden select-none opacity-[0.16] flex flex-wrap items-center justify-center gap-8 -rotate-18 scale-125"
                          >
                            {Array.from({ length: 6 }).map((_, idx) => (
                              <span
                                key={idx}
                                className="font-mono text-[11px] tracking-[0.14em] uppercase text-white whitespace-nowrap"
                              >
                                GHOST · {userEmail}
                              </span>
                            ))}
                          </div>
                        ) : null}

                        {/* Top-Left Corner Pills: Subtle Active Engine Badge + Optional GHOST Badge */}
                        <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1.5">
                          <div
                            data-testid={`engine-badge-${art.id}`}
                            className="inline-flex items-center gap-1.5 rounded-full bg-black/72 backdrop-blur-md border border-white/[0.12] px-2.5 py-0.5 font-mono text-[9.5px] tracking-[0.06em] uppercase text-[#F4F4F6]/85 shadow-[0_4px_16px_rgba(0,0,0,0.55)]"
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${
                                art.source === 'preview'
                                  ? 'bg-white/40'
                                  : 'bg-emerald-400/90'
                              }`}
                            />
                            <span>{formatActiveEngineBadge(art)}</span>
                          </div>

                          {isGhost ? (
                            <div className="inline-flex items-center gap-1.5 rounded-full bg-black/72 backdrop-blur-md border border-[#E5484D]/40 px-2.5 py-0.5 font-mono text-[9.5px] tracking-[0.06em] text-[#E5484D]">
                              <EyeOff className="w-3 h-3" aria-hidden="true" />
                              <span>GHOST · EPHEMERAL</span>
                            </div>
                          ) : null}
                        </div>

                        <div className="pointer-events-none absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 border border-white/[0.12] text-[#F4F4F6] opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                          <Expand className="w-3.5 h-3.5" aria-hidden="true" />
                        </div>
                      </motion.button>

                      {/* Card Quick Actions (Peek when Privacy Blur is on; Download & Share hidden in GHOST mode; Delete always available) */}
                      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
                        {privacyBlur && !imageFailed[art.id] ? (
                          <button
                            type="button"
                            data-testid={`peek-card-btn-${art.id}`}
                            aria-pressed={isPeeked}
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePeekArtwork(art.id);
                            }}
                            aria-label={isPeeked ? 'Re-hide image' : 'Peek image'}
                            title={isPeeked ? 'Re-hide image' : 'Temporarily peek image'}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                              isPeeked
                                ? 'bg-[#E5484D]/22 border-[#E5484D]/45 text-[#E5484D]'
                                : 'bg-black/80 hover:bg-black/95 border-white/[0.14] hover:border-white/[0.3] text-[#F4F4F6]'
                            }`}
                          >
                            {isPeeked ? (
                              <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                        ) : null}

                        {!imageFailed[art.id] && !isGhost ? (
                          <>
                            <button
                              type="button"
                              data-testid={`download-card-btn-${art.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDownloadArtwork(art);
                              }}
                              aria-label="Download image"
                              title="Download PNG"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/80 hover:bg-black/95 border border-white/[0.14] hover:border-white/[0.3] text-[#F4F4F6] backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                            >
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              data-testid={`share-card-btn-${art.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onShareArtwork(art);
                              }}
                              aria-label="Share image"
                              title="Share or copy image"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/80 hover:bg-black/95 border border-white/[0.14] hover:border-white/[0.3] text-[#F4F4F6] backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                            >
                              <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </>
                        ) : null}

                        {!imageFailed[art.id] && canUseChat ? (
                          <button
                            type="button"
                            data-testid={`ask-chat-card-btn-${art.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onAskChat(art);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-full bg-black/80 hover:bg-black/95 border border-white/[0.14] hover:border-white/[0.3] px-3 py-1.5 text-[11.5px] font-medium text-[#F4F4F6] backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                          >
                            <MessageSquare className="w-3 h-3 text-[#E5484D]" aria-hidden="true" />
                            <span>Ask Chat</span>
                          </button>
                        ) : null}

                        <button
                          type="button"
                          data-testid={`delete-card-btn-${art.id}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteArtwork(art);
                          }}
                          aria-label="Delete image"
                          title="Görseli sil"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/80 hover:bg-[#E5484D]/22 border border-white/[0.14] hover:border-[#E5484D]/45 text-[#8A8F98] hover:text-[#E5484D] backdrop-blur-md shadow-[0_8px_24px_rgba(0,0,0,0.65)] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5484D]/45"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.div>
              );
            })}

            {/* Pending Generation Turn (No automatic timeout — manual Cancel only) */}
            {pendingGeneration ? (
              <motion.div
                key={pendingGeneration.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={SPRING}
                className="space-y-3"
                data-testid="pending-generation-card"
              >
                <div className="flex flex-col items-end gap-1.5">
                  <div className="max-w-[85%] rounded-3xl bg-white/[0.065] border border-white/[0.07] px-5 py-3 text-[14.5px] leading-relaxed text-[#F4F4F6]">
                    {pendingGeneration.prompt}
                  </div>
                  <div className="flex items-center gap-1.5 px-2 font-mono text-[11px] text-[#8A8F98] tabular-nums">
                    <span>{QUALITY_TIER_META[pendingGeneration.qualityTier].thinkingLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{getEngineDisplayLabel(pendingGeneration.engine)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{pendingGeneration.aspectRatio}</span>
                  </div>
                </div>

                <div className="flex justify-start">
                  <div
                    className={`relative flex flex-col items-center justify-center overflow-hidden rounded-2xl bg-[#0D0E13] border border-white/[0.08] shadow-[0_28px_80px_rgba(0,0,0,0.72)] max-h-[calc(100vh-240px)] ${
                      pendingGeneration.aspectRatio === '9:16'
                        ? 'aspect-[9/16] h-[360px] w-auto'
                        : pendingGeneration.aspectRatio === '1:1'
                          ? 'aspect-square h-[320px] w-auto'
                          : 'aspect-video w-full max-w-[540px]'
                    }`}
                  >
                    <div
                      aria-hidden="true"
                      className="animate-obsidian-shimmer pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/[0.055] to-transparent"
                    />
                    <div className="relative z-10 w-full max-w-xs px-6 space-y-3 text-center">
                      <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <motion.div
                          className="h-full rounded-full bg-gradient-to-r from-white/40 via-[#E5484D] to-white/75"
                          initial={{ width: '10%' }}
                          animate={{
                            width: `${Math.max(12, Math.min(100, progress?.percent ?? 22))}%`,
                          }}
                          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                        />
                      </div>
                      <div className="flex items-center justify-center gap-2 font-mono text-[11.5px] text-[#8A8F98] tabular-nums">
                        <span>{progress?.stage || 'Colab GPU üzerinde üretiliyor...'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#F4F4F6]">{formatElapsed(elapsedSec)}</span>
                      </div>
                      <p className="text-[11px] text-[#8A8F98]/80">
                        Colab GPU üzerinde işlem 1-2 dakika sürebilir
                      </p>
                      {onCancelGeneration ? (
                        <button
                          type="button"
                          data-testid="cancel-generation-btn"
                          onClick={onCancelGeneration}
                          className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.14] bg-black/65 hover:bg-[#E5484D]/20 hover:border-[#E5484D]/45 px-3.5 py-1 text-[11px] font-medium text-[#F4F4F6] hover:text-[#FF9498] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5484D]/50"
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                          <span>İptal</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : null}
          </div>
        )}

        {visualError ? (
          <motion.div
            role="alert"
            data-testid="visual-error-banner"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING}
            className="mt-6 flex items-start gap-3 rounded-2xl border border-[#E5484D]/45 bg-[#190A0D]/90 px-4 py-3.5 text-sm text-[#F4F4F6] shadow-[0_12px_36px_rgba(0,0,0,0.55)]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E5484D]" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#FF9498]">
                Görsel Üretim Hatası
              </p>
              <p className="text-xs leading-relaxed text-[#F4F4F6]/90 break-words">
                {visualError}
              </p>
            </div>
            {onDismissError ? (
              <button
                type="button"
                onClick={onDismissError}
                aria-label="Hata mesajını kapat"
                className="text-[#8A8F98] hover:text-[#F4F4F6] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </motion.div>
        ) : null}
        <div ref={scrollEndRef} />
      </div>
    </div>
  );
};
