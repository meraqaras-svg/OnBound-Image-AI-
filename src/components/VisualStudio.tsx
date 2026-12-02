import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Download, Expand, EyeOff, Image as ImageIcon, MessageSquare, Share2 } from 'lucide-react';
import type {
  GeneratedArtwork,
  GenerationProgress,
  PendingVisualGeneration,
} from '../types/studio';
import { QUALITY_TIER_META } from '../utils/studioLogic';
import {
  getEngineDisplayLabel,
  getStdStyleSubModeMeta,
  isUnfilteredEngine,
} from '../utils/promptQuality';

interface VisualStudioProps {
  feedItems: GeneratedArtwork[];
  pendingGeneration: PendingVisualGeneration | null;
  progress: GenerationProgress | null;
  userEmail: string;
  isWindowBlurred: boolean;
  canUseChat: boolean;
  onInspectArtwork: (artwork: GeneratedArtwork) => void;
  onAskChat: (artwork: GeneratedArtwork) => void;
  onDownloadArtwork: (artwork: GeneratedArtwork) => void;
  onShareArtwork: (artwork: GeneratedArtwork) => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

export const VisualStudio: React.FC<VisualStudioProps> = ({
  feedItems,
  pendingGeneration,
  progress,
  userEmail,
  isWindowBlurred,
  canUseChat,
  onInspectArtwork,
  onAskChat,
  onDownloadArtwork,
  onShareArtwork,
}) => {
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});
  const scrollEndRef = useRef<HTMLDivElement>(null);

  // Display chronologically (oldest -> newest) like a conversational feed
  const orderedFeed = [...feedItems].reverse();

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [feedItems.length, pendingGeneration?.id]);

  const elapsedSec = progress?.elapsedSec ?? 0;
  const maxSec = progress?.maxSec ?? 30;

  return (
    <div
      data-testid="visual-feed-scroll"
      className="min-h-0 flex-1 w-full overflow-y-auto pb-6"
    >
      <div className="mx-auto flex min-h-full w-full max-w-[780px] flex-col px-4 sm:px-6 pt-5">
        {orderedFeed.length === 0 && !pendingGeneration ? (
          <div className="my-auto flex flex-col items-center justify-center gap-3 text-center py-12">
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.035em] text-[#F4F4F6]">
              Beyond the limit.
            </h1>
            <p className="max-w-md text-sm text-[#8A8F98]">
              Choose STD, ANIME, RAW, or GHOST below and describe any frame.
            </p>
          </div>
        ) : (
          <div className="space-y-8" data-testid="visual-feed">
            {orderedFeed.map((art) => {
              const qMeta = QUALITY_TIER_META[art.qualityTier ?? 'mid'];
              const engineLabel = getEngineDisplayLabel(art.engine);
              const isRaw = isUnfilteredEngine(art.engine);
              const isGhost = art.isGhost || art.engine === 'ghost';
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
                      <span className={isRaw ? 'text-[#E5484D]' : ''}>{engineLabel}</span>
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
                            referrerPolicy="no-referrer"
                            draggable={!isGhost}
                            onError={() =>
                              setImageFailed((prev) => ({ ...prev, [art.id]: true }))
                            }
                            className={`block max-h-[calc(100vh-240px)] w-auto max-w-full object-contain rounded-2xl transition-[transform,filter] duration-300 group-hover:scale-[1.01] ${
                              isGhost && isWindowBlurred ? 'blur-[24px] scale-105' : ''
                            }`}
                          />
                        ) : (
                          <div className="flex h-64 w-80 flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#0F1016] via-[#060608] to-[#190D11] p-6 text-center">
                            <ImageIcon className="w-7 h-7 text-[#8A8F98]" aria-hidden="true" />
                            <p className="max-w-md text-sm text-[#F4F4F6]/85">{art.prompt}</p>
                          </div>
                        )}

                        {/* GHOST Dynamic User Email Watermark & Ephemeral Badge */}
                        {isGhost ? (
                          <>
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
                            <div className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/70 border border-[#E5484D]/40 px-2.5 py-1 font-mono text-[10px] tracking-[0.06em] text-[#E5484D]">
                              <EyeOff className="w-3 h-3" aria-hidden="true" />
                              <span>GHOST · EPHEMERAL</span>
                            </div>
                          </>
                        ) : null}

                        <div className="pointer-events-none absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 border border-white/[0.12] text-[#F4F4F6] opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                          <Expand className="w-3.5 h-3.5" aria-hidden="true" />
                        </div>
                      </motion.button>

                      {/* Card Quick Actions (Download & Share strictly hidden in GHOST mode) */}
                      {!imageFailed[art.id] && (!isGhost || canUseChat) ? (
                        <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1.5 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-200">
                          {!isGhost ? (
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

                          {canUseChat ? (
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
                        </div>
                      ) : null}
                    </div>
                  </div>
                </motion.div>
              );
            })}

            {/* Pending Generation Turn (Prompt Bubble + 0s...30s Pulse Skeleton) */}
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
                    <span
                      className={
                        isUnfilteredEngine(pendingGeneration.engine) ? 'text-[#E5484D]' : ''
                      }
                    >
                      {getEngineDisplayLabel(pendingGeneration.engine)}
                    </span>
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
                        <span>{progress?.stage || 'Creating image'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#F4F4F6]">
                          {elapsedSec}s / {maxSec}s
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : null}
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>
    </div>
  );
};
