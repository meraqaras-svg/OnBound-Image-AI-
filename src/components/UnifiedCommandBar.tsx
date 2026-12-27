import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUp,
  Eye,
  EyeOff,
  Flame,
  ImagePlus,
  Loader2,
  Lock,
  RectangleHorizontal,
  RectangleVertical,
  Shield,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type {
  AspectRatio,
  ChatImageAttachment,
  ChatMode,
  ImageEngineMode,
  PersonaIntensity,
  QualityTier,
  StdStyleSubMode,
  WorkspaceMode,
} from '../types/studio';
import { PERSONA_CONFIGS } from '../utils/studioLogic';
import { STD_STYLE_SUBMODES } from '../utils/promptQuality';

interface UnifiedCommandBarProps {
  mode: WorkspaceMode;
  // Visual Studio props
  visualPrompt: string;
  onVisualPromptChange: (value: string) => void;
  visualError: string | null;
  aspectRatio: AspectRatio;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  engineMode: ImageEngineMode;
  onEngineModeChange: (engine: ImageEngineMode) => void;
  styleSubMode: StdStyleSubMode;
  onStyleSubModeChange: (style: StdStyleSubMode) => void;
  qualityTier: QualityTier;
  onQualityTierChange: (tier: QualityTier) => void;
  privacyBlur: boolean;
  onTogglePrivacyBlur: () => void;
  isGenerating: boolean;
  onGenerate: () => void;
  visualReference?: ChatImageAttachment | null;
  isAttachingReference?: boolean;
  onAttachVisualReference?: (file: File) => void;
  onRemoveVisualReference?: () => void;
  // Chat props
  chatMode?: ChatMode;
  dialogueInput: string;
  onDialogueInputChange: (value: string) => void;
  dialogueError: string | null;
  persona: PersonaIntensity;
  onPersonaChange: (persona: PersonaIntensity) => void;
  isStreaming: boolean;
  onSendMessage: () => void;
  chatLocked?: boolean;
  chatRemainingLabel?: string | null;
  chatAttachment?: ChatImageAttachment | null;
  isAttachingImage?: boolean;
  onAttachChatFile?: (file: File) => void;
  onRemoveChatAttachment?: () => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };
const ASPECT_OPTIONS: AspectRatio[] = ['1:1', '16:9', '9:16'];
const QUALITY_OPTIONS: Array<{ id: QualityTier; label: string }> = [
  { id: 'low', label: 'LOW' },
  { id: 'mid', label: 'MID' },
  { id: 'high', label: 'HIGH' },
];
const PERSONA_OPTIONS: PersonaIntensity[] = ['direct', 'street', 'unfiltered'];

function AspectIcon({ ratio }: { ratio: AspectRatio }) {
  if (ratio === '1:1') return <Square className="w-3 h-3" aria-hidden="true" />;
  if (ratio === '16:9') return <RectangleHorizontal className="w-3.5 h-3.5" aria-hidden="true" />;
  return <RectangleVertical className="w-3.5 h-3.5" aria-hidden="true" />;
}

export const UnifiedCommandBar: React.FC<UnifiedCommandBarProps> = ({
  mode,
  visualPrompt,
  onVisualPromptChange,
  visualError,
  aspectRatio,
  onAspectRatioChange,
  engineMode,
  onEngineModeChange,
  styleSubMode,
  onStyleSubModeChange,
  qualityTier,
  onQualityTierChange,
  privacyBlur,
  onTogglePrivacyBlur,
  isGenerating,
  onGenerate,
  visualReference = null,
  isAttachingReference = false,
  onAttachVisualReference,
  onRemoveVisualReference,
  chatMode = 'normal',
  dialogueInput,
  onDialogueInputChange,
  dialogueError,
  persona,
  onPersonaChange,
  isStreaming,
  onSendMessage,
  chatLocked = false,
  chatRemainingLabel = null,
  chatAttachment = null,
  isAttachingImage = false,
  onAttachChatFile,
  onRemoveChatAttachment,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const visualFileInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const activeValue = mode === 'visual' ? visualPrompt : dialogueInput;
  const activeError = mode === 'visual' ? visualError : dialogueError;
  const showStdStyleBar = mode === 'visual' && engineMode === 'standard_hf';
  const isGhostActive = mode === 'visual' && engineMode === 'ghost';
  const isDialogueDisabled = mode === 'dialogue' && chatLocked;
  const isBusy = mode === 'visual' ? isGenerating : isStreaming;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [activeValue, mode]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (mode === 'visual' && !isGenerating) {
        onGenerate();
      } else if (mode === 'dialogue' && !isStreaming && !chatLocked) {
        onSendMessage();
      }
    }
  };

  const getActiveImageAttachHandler = (): ((file: File) => void) | null => {
    if (mode === 'visual' && !isGenerating && onAttachVisualReference) {
      return onAttachVisualReference;
    }
    if (mode === 'dialogue' && !isDialogueDisabled && !isStreaming && onAttachChatFile) {
      return onAttachChatFile;
    }
    return null;
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const attachHandler = getActiveImageAttachHandler();
    if (!attachHandler) return;
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          attachHandler(file);
          return;
        }
      }
    }
  };

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!getActiveImageAttachHandler()) return;
    if (Array.from(event.dataTransfer.types).includes('Files')) {
      event.preventDefault();
      if (!isDraggingFile) setIsDraggingFile(true);
    }
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    setIsDraggingFile(false);
    const attachHandler = getActiveImageAttachHandler();
    if (!attachHandler) return;
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const imageFile = Array.from(files).find((f) => f.type.startsWith('image/'));
    if (imageFile) {
      event.preventDefault();
      attachHandler(imageFile);
    }
  };

  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onAttachChatFile) {
      onAttachChatFile(file);
    }
    event.target.value = '';
  };

  const handleVisualFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file && onAttachVisualReference) {
      onAttachVisualReference(file);
    }
    event.target.value = '';
  };

  return (
    <div
      data-testid="unified-command-bar"
      className="relative z-30 shrink-0 w-full border-t border-white/[0.08] bg-[#060608]/95 backdrop-blur-xl px-3 sm:px-6 pt-3 pb-3.5 sm:pb-4"
    >
      <div className="mx-auto w-full max-w-[840px] space-y-2.5">
        {/* Scrollable 8-Style Sub-Mode Pill Bar (Only when Normal / standard_hf mode is active) */}
        <AnimatePresence initial={false}>
          {showStdStyleBar ? (
            <motion.div
              key="std-style-bar"
              data-testid="std-style-bar"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={SPRING}
              role="group"
              aria-label="Visual style presets"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:justify-between"
            >
              {STD_STYLE_SUBMODES.map((item) => {
                const selected = styleSubMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    title={item.trLabel}
                    onClick={() => onStyleSubModeChange(item.id)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                      selected
                        ? 'border-white/[0.22] bg-white/[0.12] text-[#F4F4F6]'
                        : 'border-white/[0.07] bg-white/[0.025] text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.06]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* Unified Floating Command Pill */}
        <motion.div
          layout
          transition={SPRING}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`command-pill-shell ${isDialogueDisabled ? 'opacity-65' : ''} ${
            isGhostActive
              ? '!border-[#E5484D]/40 shadow-[0_24px_64px_rgba(0,0,0,0.78),0_0_32px_rgba(229,72,77,0.14)]'
              : ''
          } ${
            isDraggingFile ? 'ring-2 ring-white/30 border-white/25' : ''
          } w-full rounded-3xl px-4 pt-3 pb-2.5`}
        >
          {/* Hidden Image File Pickers */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            data-testid="chat-file-input"
            onChange={handleFileInputChange}
            className="hidden"
          />
          <input
            ref={visualFileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            data-testid="visual-file-input"
            onChange={handleVisualFileInputChange}
            className="hidden"
          />

          {/* Removable Reference Image Thumbnail Preview Chip (Visual Mode) */}
          <AnimatePresence initial={false}>
            {mode === 'visual' && (visualReference || isAttachingReference) ? (
              <motion.div
                key="visual-reference-chip"
                data-testid="visual-reference-preview"
                initial={{ opacity: 0, y: 4, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 2, scale: 0.96 }}
                transition={SPRING}
                className="mb-2.5 flex items-center"
              >
                {isAttachingReference ? (
                  <div className="inline-flex items-center gap-2 rounded-2xl border border-white/[0.09] bg-white/[0.04] px-3 py-2 text-xs text-[#8A8F98]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F4F4F6]" aria-hidden="true" />
                    <span>Preparing reference image...</span>
                  </div>
                ) : visualReference ? (
                  <div className="relative inline-flex items-center gap-2.5 rounded-2xl border border-white/[0.12] bg-white/[0.04] p-1.5 pr-3">
                    <img
                      src={visualReference.dataUrl}
                      alt={visualReference.name || 'Imported reference preview'}
                      className="h-11 w-11 rounded-xl object-cover border border-white/[0.08] bg-[#050507]"
                    />
                    <div className="min-w-0 pr-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center rounded-full border border-[#E5484D]/35 bg-[#E5484D]/14 px-2 py-0.5 font-mono text-[9.5px] font-medium tracking-[0.04em] text-[#E5484D] whitespace-nowrap">
                          Edit / Reference
                        </span>
                      </div>
                      <p className="font-mono text-[10px] text-[#8A8F98] tabular-nums truncate max-w-[175px]">
                        {visualReference.width}×{visualReference.height} ·{' '}
                        {visualReference.name || 'Reference'}
                      </p>
                    </div>
                    {onRemoveVisualReference ? (
                      <button
                        type="button"
                        data-testid="visual-reference-remove"
                        onClick={onRemoveVisualReference}
                        aria-label="Remove reference image"
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] hover:bg-[#E5484D]/25 text-[#8A8F98] hover:text-[#F4F4F6] transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Removable Attached Image Thumbnail Chip (Chat Mode) */}
          <AnimatePresence initial={false}>
            {mode === 'dialogue' && (chatAttachment || isAttachingImage) ? (
              <motion.div
                key="chat-attachment-chip"
                data-testid="chat-attachment-preview"
                initial={{ opacity: 0, y: 4, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 2, scale: 0.96 }}
                transition={SPRING}
                className="mb-2.5 flex items-center"
              >
                {isAttachingImage ? (
                  <div className="inline-flex items-center gap-2 rounded-2xl border border-white/[0.09] bg-white/[0.04] px-3 py-2 text-xs text-[#8A8F98]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F4F4F6]" aria-hidden="true" />
                    <span>Compressing image...</span>
                  </div>
                ) : chatAttachment ? (
                  <div className="relative inline-flex items-center gap-2.5 rounded-2xl border border-white/[0.11] bg-white/[0.04] p-1.5 pr-3">
                    <img
                      src={chatAttachment.dataUrl}
                      alt={chatAttachment.name || 'Attached image preview'}
                      className="h-11 w-11 rounded-xl object-cover border border-white/[0.08] bg-[#050507]"
                    />
                    <div className="min-w-0 pr-1">
                      <p className="max-w-[160px] truncate text-[12px] font-medium text-[#F4F4F6]">
                        {chatAttachment.name || 'Attached image'}
                      </p>
                      <p className="font-mono text-[10px] text-[#8A8F98] tabular-nums">
                        {chatAttachment.width}×{chatAttachment.height} · Vision Ready
                      </p>
                    </div>
                    {onRemoveChatAttachment ? (
                      <button
                        type="button"
                        data-testid="chat-attachment-remove"
                        onClick={onRemoveChatAttachment}
                        aria-label="Remove attached image"
                        className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.08] hover:bg-[#E5484D]/25 text-[#8A8F98] hover:text-[#F4F4F6] transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </motion.div>
            ) : null}
          </AnimatePresence>

          {/* Clean Prompt / Message Input */}
          <textarea
            ref={textareaRef}
            rows={1}
            disabled={isDialogueDisabled}
            value={activeValue}
            onChange={(e) =>
              mode === 'visual'
                ? onVisualPromptChange(e.target.value)
                : onDialogueInputChange(e.target.value)
            }
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              mode === 'visual'
                ? visualReference
                  ? 'Describe how to edit or reimagine this reference...'
                  : engineMode === 'ghost'
                    ? 'Uncensored / Ghost (ephemeral)...'
                    : onAttachVisualReference
                      ? 'Imagine anything or paste/drop a reference image...'
                      : 'Imagine anything...'
                : isDialogueDisabled
                  ? 'Chat kilitli — aboneliğini yükselt...'
                  : chatAttachment
                    ? 'Ask anything about this image...'
                    : chatMode === 'normal'
                      ? 'Ask anything (Normal · GPT-4o-mini)...'
                      : 'Ask anything or paste/drop an image...'
            }
            aria-label={mode === 'visual' ? 'Visual generation prompt' : 'Chat message input'}
            className="max-h-[132px] min-h-[34px] w-full resize-none bg-transparent px-1 py-0.5 text-[15px] text-[#F4F4F6] placeholder:text-[#8A8F98]/60 focus:outline-none leading-relaxed disabled:cursor-not-allowed"
          />

          {activeError ? (
            <p role="alert" className="mt-1 px-1 text-xs text-[#E5484D]">
              {activeError}
            </p>
          ) : null}

          {/* Minimal Inline Controls Row + Circular Action Button */}
          <div className="mt-2 flex items-end sm:items-center justify-between gap-2">
            {mode === 'visual' ? (
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {/* Import Reference Image Button */}
                {onAttachVisualReference ? (
                  <>
                    <button
                      type="button"
                      data-testid="visual-import-ref-btn"
                      disabled={isAttachingReference || isGenerating}
                      onClick={() => visualFileInputRef.current?.click()}
                      title="Import Reference Image (PNG, JPG, WebP · or Ctrl+V)"
                      aria-label="Import reference image"
                      className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                        visualReference
                          ? 'border-[#E5484D]/45 bg-[#E5484D]/16 text-[#E5484D]'
                          : 'border-white/[0.08] bg-white/[0.04] text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.09]'
                      }`}
                    >
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span
                      aria-hidden="true"
                      className="hidden sm:inline-block mx-0.5 h-3.5 w-px bg-white/[0.08]"
                    />
                  </>
                ) : null}

                {/* Normal (standard_hf) ↔ Uncensored / Ghost (ghost) Toggle + Anime */}
                <div className="flex items-center gap-1.5">
                  <div
                    role="group"
                    aria-label="Normal or Uncensored Ghost mode"
                    data-testid="engine-mode-toggle"
                    className={`inline-flex items-center gap-0.5 rounded-full border p-0.5 transition-colors ${
                      isGhostActive
                        ? 'border-[#E5484D]/45 bg-[#E5484D]/[0.10]'
                        : 'border-white/[0.08] bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      data-testid="engine-mode-normal"
                      aria-pressed={engineMode === 'standard_hf'}
                      title="Normal mode (Standard)"
                      onClick={() => onEngineModeChange('standard_hf')}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                        engineMode === 'standard_hf'
                          ? 'bg-white/[0.14] text-[#F4F4F6] shadow-xs'
                          : 'text-[#8A8F98] hover:text-[#F4F4F6]'
                      }`}
                    >
                      <Shield className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>Normal</span>
                    </button>

                    <button
                      type="button"
                      data-testid="engine-mode-ghost"
                      aria-pressed={engineMode === 'ghost'}
                      title="Uncensored / Ghost mode (Ephemeral · Never saved to Vault)"
                      onClick={() =>
                        onEngineModeChange(engineMode === 'ghost' ? 'standard_hf' : 'ghost')
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5484D]/60 ${
                        engineMode === 'ghost'
                          ? 'bg-[#C9333A] text-white shadow-[0_0_16px_rgba(229,72,77,0.42)]'
                          : 'text-[#8A8F98] hover:text-[#FF9498] hover:bg-[#E5484D]/[0.08]'
                      }`}
                    >
                      <Flame className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>Uncensored / Ghost</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    data-testid="engine-mode-anime"
                    aria-pressed={engineMode === 'anime'}
                    title="Anime mode"
                    onClick={() =>
                      onEngineModeChange(engineMode === 'anime' ? 'standard_hf' : 'anime')
                    }
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                      engineMode === 'anime'
                        ? 'border-white/[0.2] bg-white/[0.13] text-[#F4F4F6]'
                        : 'border-white/[0.07] bg-white/[0.025] text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.06]'
                    }`}
                  >
                    <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Anime</span>
                  </button>
                </div>

                <span
                  aria-hidden="true"
                  className="hidden sm:inline-block mx-0.5 h-3.5 w-px bg-white/[0.08]"
                />

                {/* Aspect Ratio */}
                <div role="group" aria-label="Aspect ratio" className="flex items-center gap-0.5">
                  {ASPECT_OPTIONS.map((ratio) => {
                    const selected = aspectRatio === ratio;
                    return (
                      <button
                        key={ratio}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onAspectRatioChange(ratio)}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-1.5 font-mono text-[10.5px] tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                          selected
                            ? 'bg-white/[0.11] text-[#F4F4F6]'
                            : 'text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.05]'
                        }`}
                      >
                        <AspectIcon ratio={ratio} />
                        <span>{ratio}</span>
                      </button>
                    );
                  })}
                </div>

                <span
                  aria-hidden="true"
                  className="hidden sm:inline-block mx-0.5 h-3.5 w-px bg-white/[0.08]"
                />

                {/* Thinking / Quality Tier Selector (LOW / MID / HIGH) */}
                <div
                  role="group"
                  aria-label="Thinking quality tier"
                  className="flex items-center gap-0.5 rounded-full bg-white/[0.03] border border-white/[0.06] p-0.5"
                >
                  {QUALITY_OPTIONS.map((opt) => {
                    const selected = qualityTier === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onQualityTierChange(opt.id)}
                        className={`rounded-full px-2 py-1 font-mono text-[10px] tracking-[0.05em] whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                          selected
                            ? 'bg-white/[0.13] text-[#F4F4F6]'
                            : 'text-[#8A8F98] hover:text-[#F4F4F6]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1 min-w-0">
                {/* Attach Image Button (Mid Tier & Admin Power only) */}
                {!isDialogueDisabled && onAttachChatFile ? (
                  <>
                    <button
                      type="button"
                      data-testid="chat-attach-image-btn"
                      disabled={isAttachingImage || isStreaming}
                      onClick={() => fileInputRef.current?.click()}
                      title="Attach image (PNG, JPG, WebP · or paste Ctrl+V)"
                      aria-label="Attach image"
                      className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                        chatAttachment
                          ? 'border-white/[0.18] bg-white/[0.12] text-[#F4F4F6]'
                          : 'border-white/[0.08] bg-white/[0.04] text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.09]'
                      }`}
                    >
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/[0.08]" />
                  </>
                ) : null}

                {/* Persona Selector (RawDialogue mode) or Normal Mode Pill */}
                {chatMode === 'raw' ? (
                  <div role="group" aria-label="Persona" className="flex items-center gap-0.5">
                    {PERSONA_OPTIONS.map((key) => {
                      const selected = persona === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={isDialogueDisabled}
                          aria-pressed={selected}
                          onClick={() => onPersonaChange(key)}
                          className={`rounded-full px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                            selected
                              ? key === 'unfiltered'
                                ? 'bg-[#E5484D]/18 text-[#E5484D]'
                                : 'bg-white/[0.11] text-[#F4F4F6]'
                              : 'text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.05]'
                          }`}
                        >
                          {PERSONA_CONFIGS[key].label}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-white/[0.06] border border-white/[0.08] px-2.5 py-1 font-mono text-[10.5px] tracking-[0.04em] text-[#F4F4F6]/85 whitespace-nowrap">
                    Normal · GPT-4o-mini
                  </span>
                )}
              </div>
            )}

            {/* Right Action Controls (Privacy Blur in Visual mode, remaining counter in Chat, Circular Send/Generate) */}
            <div className="flex items-center gap-2 shrink-0">
              {mode === 'visual' ? (
                <button
                  type="button"
                  data-testid="privacy-blur-toggle"
                  aria-pressed={privacyBlur}
                  aria-label={privacyBlur ? 'Disable Privacy Blur' : 'Enable Privacy Blur'}
                  title={privacyBlur ? 'Privacy Blur Active (Click to reveal all)' : 'Privacy Blur (Hide generated images)'}
                  onClick={onTogglePrivacyBlur}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/35 ${
                    privacyBlur
                      ? 'border-[#E5484D]/45 bg-[#E5484D]/16 text-[#E5484D]'
                      : 'border-white/[0.08] bg-white/[0.04] text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.09]'
                  }`}
                >
                  {privacyBlur ? (
                    <EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">Privacy Blur</span>
                </button>
              ) : null}

              {mode === 'dialogue' && chatRemainingLabel ? (
                <span
                  data-testid="chat-remaining-counter"
                  className="font-mono text-[11px] text-[#8A8F98] tabular-nums whitespace-nowrap"
                >
                  {chatRemainingLabel}
                </span>
              ) : null}

              <motion.button
                type="button"
                disabled={isBusy || isDialogueDisabled}
                whileHover={!isBusy && !isDialogueDisabled ? { scale: 1.05 } : undefined}
                whileTap={!isBusy && !isDialogueDisabled ? { scale: 0.94 } : undefined}
                transition={SPRING}
                onClick={mode === 'visual' ? onGenerate : onSendMessage}
                aria-label={mode === 'visual' ? 'Generate image' : 'Send message'}
                className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                  isDialogueDisabled
                    ? 'bg-white/[0.06] text-[#8A8F98]'
                    : isBusy
                      ? 'bg-white/[0.08] text-[#8A8F98]'
                      : isGhostActive
                        ? 'bg-[#C9333A] hover:bg-[#E5484D] text-white shadow-[0_0_18px_rgba(229,72,77,0.38)]'
                        : 'bg-[#F4F4F6] hover:bg-white text-[#060608]'
                }`}
              >
                {isDialogueDisabled ? (
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                ) : isBusy ? (
                  <span className="flex items-center gap-[2px]" aria-hidden="true">
                    <span className="animate-busy-dot h-1.5 w-1.5 rounded-full bg-current" />
                    <span
                      className="animate-busy-dot h-1.5 w-1.5 rounded-full bg-current"
                      style={{ animationDelay: '180ms' }}
                    />
                    <span
                      className="animate-busy-dot h-1.5 w-1.5 rounded-full bg-current"
                      style={{ animationDelay: '360ms' }}
                    />
                  </span>
                ) : (
                  <ArrowUp className="w-4 h-4 stroke-[2.3]" aria-hidden="true" />
                )}
              </motion.button>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
};
