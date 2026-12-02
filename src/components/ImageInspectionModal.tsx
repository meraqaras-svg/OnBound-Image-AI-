import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Copy,
  Download,
  EyeOff,
  Image as ImageIcon,
  MessageSquare,
  Share2,
  X,
} from 'lucide-react';
import type { GeneratedArtwork } from '../types/studio';
import { QUALITY_TIER_META } from '../utils/studioLogic';
import {
  getEngineDisplayLabel,
  getStdStyleSubModeMeta,
  isUnfilteredEngine,
} from '../utils/promptQuality';
import { downloadArtworkImage, shareArtworkImage } from '../utils/imageExport';

interface ImageInspectionModalProps {
  artwork: GeneratedArtwork;
  userEmail?: string;
  isWindowBlurred?: boolean;
  canUseChat?: boolean;
  onAskChat?: (artwork: GeneratedArtwork) => void;
  onShareNotice?: (message: string) => void;
  onClose: () => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

export const ImageInspectionModal: React.FC<ImageInspectionModalProps> = ({
  artwork,
  userEmail = '',
  isWindowBlurred = false,
  canUseChat = false,
  onAskChat,
  onShareNotice,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const qualityMeta = QUALITY_TIER_META[artwork.qualityTier ?? 'mid'];
  const modeLabel = getEngineDisplayLabel(artwork.engine);
  const isRaw = isUnfilteredEngine(artwork.engine);
  const isGhost = artwork.isGhost || artwork.engine === 'ghost';
  const styleMeta =
    artwork.engine === 'standard_hf' && artwork.styleSubMode && artwork.styleSubMode !== 'general'
      ? getStdStyleSubModeMeta(artwork.styleSubMode)
      : null;

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(artwork.prompt);
    } catch {
      // Clipboard restricted in iframe
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = async () => {
    if (isGhost) return;
    setDownloading(true);
    try {
      await downloadArtworkImage(artwork);
    } finally {
      setDownloading(false);
    }
  };

  const handleShare = async () => {
    if (isGhost) return;
    setSharing(true);
    try {
      const result = await shareArtworkImage(artwork);
      if (result.message) {
        onShareNotice?.(result.message);
      }
    } finally {
      setSharing(false);
    }
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Inspect generated image"
      data-testid="image-inspection-modal"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8 bg-black/92 backdrop-blur-xl overflow-hidden"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={SPRING}
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[90vh] max-w-[94vw] w-full lg:w-auto flex-col lg:flex-row overflow-hidden rounded-3xl border border-white/[0.09] bg-[#0B0C10]/96 shadow-[0_32px_100px_rgba(0,0,0,0.92)]"
      >
        {/* Close Button */}
        <button
          type="button"
          data-testid="close-inspection-modal"
          onClick={onClose}
          aria-label="Close image inspection"
          className="absolute right-4 top-4 z-20 flex h-9 w-9 items-center justify-center rounded-full bg-black/65 border border-white/[0.12] text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.12] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>

        {/* Left / Main: Full-Resolution Centered Image (Zero Clipping) */}
        <div
          className={`relative flex min-h-0 flex-1 items-center justify-center bg-[#050507] p-4 sm:p-6 overflow-hidden ${
            isGhost ? 'select-none' : ''
          }`}
          onContextMenu={(e) => {
            if (isGhost) e.preventDefault();
          }}
        >
          {!imgError ? (
            <div className="relative inline-flex items-center justify-center overflow-hidden rounded-2xl">
              <img
                src={artwork.imageUrl}
                alt={artwork.prompt}
                referrerPolicy="no-referrer"
                draggable={!isGhost}
                onError={() => setImgError(true)}
                data-testid="inspection-modal-image"
                className={`block max-h-[54vh] lg:max-h-[82vh] max-w-[90vw] lg:max-w-[calc(90vw-380px)] w-auto h-auto object-contain rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.75)] transition-[filter] duration-200 ${
                  isGhost && isWindowBlurred ? 'blur-[24px]' : ''
                }`}
              />
              {isGhost && userEmail ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden select-none opacity-[0.16] flex flex-wrap items-center justify-center gap-10 -rotate-18 scale-125"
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
            </div>
          ) : (
            <div className="flex h-64 w-72 flex-col items-center justify-center gap-3 text-[#8A8F98]">
              <ImageIcon className="w-8 h-8" aria-hidden="true" />
              <span className="text-xs">Image preview unavailable</span>
            </div>
          )}
        </div>

        {/* Right: Metadata, Full Prompt & Actions */}
        <div className="flex w-full lg:w-[340px] shrink-0 flex-col justify-between gap-5 border-t lg:border-t-0 lg:border-l border-white/[0.08] p-5 sm:p-6 overflow-y-auto max-h-[36vh] lg:max-h-[90vh]">
          <div className="space-y-4">
            {/* Metadata Badges */}
            <div className="space-y-2 pr-8">
              <p className="text-xs font-medium text-[#8A8F98]">Generation Details</p>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[11px] tracking-[0.04em] whitespace-nowrap ${
                    isRaw
                      ? 'bg-[#E5484D]/16 text-[#E5484D] border border-[#E5484D]/30'
                      : 'bg-white/[0.06] text-[#F4F4F6] border border-white/[0.08]'
                  }`}
                >
                  {isGhost ? <EyeOff className="w-3 h-3" aria-hidden="true" /> : null}
                  <span>{modeLabel}</span>
                </span>
                {styleMeta ? (
                  <span className="inline-flex items-center rounded-full bg-white/[0.06] border border-white/[0.09] px-2.5 py-1 text-[11px] text-[#F4F4F6] whitespace-nowrap">
                    {styleMeta.label}
                  </span>
                ) : null}
                <span className="inline-flex items-center rounded-full bg-white/[0.06] border border-white/[0.08] px-2.5 py-1 font-mono text-[11px] tracking-[0.04em] text-[#F4F4F6] whitespace-nowrap">
                  {qualityMeta.thinkingLabel}
                </span>
                <span className="inline-flex items-center rounded-full bg-white/[0.04] border border-white/[0.07] px-2.5 py-1 font-mono text-[11px] text-[#8A8F98] whitespace-nowrap tabular-nums">
                  {artwork.aspectRatio}
                </span>
              </div>
            </div>

            {/* Full Prompt Box + Copy Button */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#8A8F98]">Prompt</span>
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  aria-label="Copy prompt"
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] px-3 py-1 text-[11.5px] font-medium text-[#F4F4F6] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3 text-[#E5484D]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3 text-[#8A8F98]" aria-hidden="true" />
                      <span>Copy Prompt</span>
                    </>
                  )}
                </button>
              </div>

              <div className="max-h-44 overflow-y-auto rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3.5 text-[13px] leading-relaxed text-[#F4F4F6]/90">
                {artwork.prompt}
              </div>
            </div>

            {/* Quiet Unboxed Technical Line */}
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#8A8F98] tabular-nums">
              <span>
                {artwork.width}×{artwork.height}
              </span>
              <span aria-hidden="true">·</span>
              <span>Seed {artwork.seed}</span>
              {isGhost ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E5484D]">Ephemeral</span>
                </>
              ) : null}
            </div>
          </div>

          {/* Actions: One-Tap Ask Chat + Download & Share (strictly locked in GHOST mode) */}
          <div className="space-y-2">
            {canUseChat && onAskChat && !imgError ? (
              <motion.button
                type="button"
                data-testid="ask-chat-modal-btn"
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.985 }}
                transition={SPRING}
                onClick={() => onAskChat(artwork)}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/[0.12] bg-white/[0.06] hover:bg-white/[0.11] text-[#F4F4F6] py-2.5 px-4 text-[13px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
              >
                <MessageSquare className="w-4 h-4 text-[#E5484D]" aria-hidden="true" />
                <span>Ask Chat</span>
              </motion.button>
            ) : null}

            {isGhost ? (
              <div
                data-testid="ghost-export-locked"
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-[#E5484D]/30 bg-[#E5484D]/[0.08] py-3 px-4 font-mono text-[11px] text-[#E5484D]"
              >
                <EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>GHOST · Download &amp; Share Locked</span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <motion.button
                  type="button"
                  data-testid="download-modal-btn"
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.985 }}
                  transition={SPRING}
                  disabled={downloading}
                  onClick={() => void handleDownload()}
                  className="flex items-center justify-center gap-2 rounded-2xl bg-[#F4F4F6] hover:bg-white text-[#060608] py-3 px-3 text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>{downloading ? 'Saving...' : 'Download'}</span>
                </motion.button>

                <motion.button
                  type="button"
                  data-testid="share-modal-btn"
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.985 }}
                  transition={SPRING}
                  disabled={sharing}
                  onClick={() => void handleShare()}
                  className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.14] bg-white/[0.06] hover:bg-white/[0.12] text-[#F4F4F6] py-3 px-3 text-[13px] font-medium transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                >
                  <Share2 className="w-4 h-4" aria-hidden="true" />
                  <span>{sharing ? 'Sharing...' : 'Share'}</span>
                </motion.button>
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
