import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Copy, Lock, Play, RotateCcw, Square } from 'lucide-react';
import type { ChatMessage, PersonaIntensity } from '../types/studio';

interface RawDialogueProps {
  messages: ChatMessage[];
  persona: PersonaIntensity;
  isStreaming: boolean;
  isSpeaking: boolean;
  speakingMessageId: string | null;
  lockedByLowTier: boolean;
  limitReached: boolean;
  onSpeakMessage: (text: string, id: string) => void;
  onStopSpeech: () => void;
  onClearThread: () => void;
  onSelectStarter: (prompt: string) => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

function renderFormattedLine(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, i) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={i} className="font-semibold text-[#F4F4F6]">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={i}
          className="rounded-md bg-white/[0.08] px-1.5 py-0.5 font-mono text-[13px] text-[#F4F4F6]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return token;
  });
}

const STARTERS: Record<PersonaIntensity, string[]> = {
  direct: [
    'Audit a distributed system for tail-latency bottlenecks.',
    'Write a stark noir opening scene inside a flooded brutalist vault.',
    'Break down what separates iconic minimalist design from generic templates.',
  ],
  street: [
    'Neden çoğu AI uygulaması ruhsuz ve sıkıcı hissettiriyor? Açık konuş.',
    'Drop a gritty 3 AM Tokyo alley monologue with zero clichés.',
    'Give me brutal honest advice on shipping fast without overthinking.',
  ],
  unfiltered: [
    'Deconstruct why consensus-driven software collapses into mediocrity.',
    'Bana filtresiz ve acımasız bir ürün eleştirisi yaz.',
    'Argue the sharpest contrarian take on modern AI safety theater.',
  ],
};

export const RawDialogue: React.FC<RawDialogueProps> = ({
  messages,
  persona,
  isStreaming,
  isSpeaking,
  speakingMessageId,
  lockedByLowTier,
  limitReached,
  onSpeakMessage,
  onStopSpeech,
  onClearThread,
  onSelectStarter,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!lockedByLowTier) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, isStreaming, lockedByLowTier]);

  const handleCopy = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      // Clipboard restricted
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1300);
  };

  // Low Tier Locked View
  if (lockedByLowTier) {
    return (
      <div className="min-h-0 flex-1 w-full overflow-y-auto pb-6">
        <div className="mx-auto flex min-h-full w-full max-w-[740px] flex-col items-center justify-center px-4 sm:px-6 py-8">
          <motion.div
            data-testid="low-tier-chat-lock"
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={SPRING}
            className="w-full max-w-md rounded-3xl border border-white/[0.08] bg-[#0B0C10]/90 px-8 py-10 text-center shadow-[0_28px_84px_rgba(0,0,0,0.75)] space-y-5"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] border border-white/[0.08] text-[#8A8F98]">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>

            <div className="space-y-2.5">
              <span className="inline-flex items-center rounded-full border border-white/[0.09] bg-white/[0.04] px-3 py-1 font-mono text-[10.5px] tracking-[0.08em] text-[#8A8F98]">
                LOW TIER
              </span>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#F4F4F6] text-balance">
                Aboneliğini adminden rica ederek yükselt
              </h1>
              <p className="text-[13px] leading-relaxed text-[#8A8F98]">
                Chat erişimi Mid Tier (günlük 5 mesaj) ve Admin Power üyeliklerde açılır.
              </p>
            </div>
          </motion.div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 w-full overflow-y-auto pb-6">
      <div className="mx-auto flex min-h-full w-full max-w-[740px] flex-col px-4 sm:px-6 pt-5">
        {messages.length > 0 ? (
          <div className="mb-4 flex justify-end">
            <button
              type="button"
              onClick={onClearThread}
              aria-label="Start new chat"
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs text-[#8A8F98] hover:text-[#F4F4F6] hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Yeni sohbet</span>
            </button>
          </div>
        ) : null}

        <div className="flex-1 flex flex-col">
          {messages.length === 0 ? (
            <div className="my-auto py-10 flex flex-col items-center text-center space-y-6">
              <div className="space-y-2">
                <h1 className="text-3xl sm:text-4xl font-semibold tracking-[-0.035em] text-[#F4F4F6]">
                  Beyond the limit.
                </h1>
                <p className="text-sm text-[#8A8F98]">
                  Direct, unfiltered dialogue in English or Turkish.
                </p>
              </div>

            <div className="flex flex-wrap items-center justify-center gap-2 max-w-xl">
              {STARTERS[persona].map((starter) => (
                <motion.button
                  key={starter}
                  type="button"
                  disabled={limitReached}
                  whileHover={!limitReached ? { scale: 1.015 } : undefined}
                  whileTap={!limitReached ? { scale: 0.985 } : undefined}
                  transition={SPRING}
                  onClick={() => onSelectStarter(starter)}
                  className="rounded-2xl border border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.06] hover:border-white/[0.15] px-4 py-2.5 text-[13px] text-[#F4F4F6]/85 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed text-left"
                >
                  {starter}
                </motion.button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-7">
            {messages.map((msg, idx) => {
              const isUser = msg.role === 'user';
              const isThisSpeaking = speakingMessageId === msg.id && isSpeaking;

              if (isUser) {
                return (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...SPRING, delay: Math.min(idx * 0.02, 0.1) }}
                    className="flex justify-end"
                  >
                    <div className="max-w-[84%] rounded-3xl bg-white/[0.065] border border-white/[0.06] px-4 py-3 text-[15px] leading-relaxed text-[#F4F4F6] space-y-2.5">
                      {msg.imageAttachment?.dataUrl ? (
                        <div className="inline-block overflow-hidden rounded-2xl border border-white/[0.09] bg-[#060608]">
                          <img
                            src={msg.imageAttachment.dataUrl}
                            alt={msg.imageAttachment.name || 'Attached visual'}
                            data-testid="chat-message-image"
                            className="block max-h-[220px] w-auto max-w-full object-contain rounded-2xl"
                          />
                        </div>
                      ) : null}
                      {msg.content ? <p className="px-1 whitespace-pre-wrap">{msg.content}</p> : null}
                    </div>
                  </motion.div>
                );
              }

              return (
                <motion.article
                  key={msg.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...SPRING, delay: Math.min(idx * 0.02, 0.1) }}
                  className="group space-y-2.5"
                >
                  {msg.isStreaming && !msg.content ? (
                    <div className="space-y-2.5 py-1 max-w-md" aria-label="Generating response">
                      <div className="relative h-3 w-4/5 overflow-hidden rounded-full bg-white/[0.06]">
                        <div className="animate-obsidian-shimmer absolute inset-0 bg-gradient-to-r from-transparent via-white/[0.12] to-transparent" />
                      </div>
                      <div className="relative h-3 w-3/5 overflow-hidden rounded-full bg-white/[0.04]">
                        <div className="animate-obsidian-shimmer absolute inset-0 bg-gradient-to-r from-transparent via-white/[0.1] to-transparent" />
                      </div>
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap text-[15.5px] leading-[1.74] text-[#F4F4F6]/90">
                      {renderFormattedLine(msg.content)}
                      {msg.isStreaming ? (
                        <span
                          aria-hidden="true"
                          className="ml-1 inline-block h-3.5 w-1.5 align-middle rounded-full bg-[#E5484D] animate-pulse"
                        />
                      ) : null}
                    </div>
                  )}

                  {!msg.isStreaming ? (
                    <div className="flex items-center gap-1 pt-0.5 text-[#8A8F98]">
                      <button
                        type="button"
                        onClick={() =>
                          isThisSpeaking ? onStopSpeech() : onSpeakMessage(msg.content, msg.id)
                        }
                        aria-label={isThisSpeaking ? 'Stop voice playback' : 'Speak response'}
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] hover:text-[#F4F4F6] hover:bg-white/[0.06] transition-colors cursor-pointer"
                      >
                        {isThisSpeaking ? (
                          <>
                            <Square className="w-2.5 h-2.5 fill-current text-[#E5484D]" />
                            <span className="text-[#E5484D]">Stop</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-2.5 h-2.5 fill-current" />
                            <span>Speak</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopy(msg.id, msg.content)}
                        aria-label="Copy response"
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] hover:text-[#F4F4F6] hover:bg-white/[0.06] transition-colors cursor-pointer"
                      >
                        {copiedId === msg.id ? (
                          <>
                            <Check className="w-3 h-3 text-[#E5484D]" />
                            <span className="text-[#F4F4F6]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : null}
                </motion.article>
              );
            })}
          </div>
        )}

        {limitReached ? (
          <div
            data-testid="mid-tier-limit-notice"
            className="mt-8 rounded-2xl border border-[#E5484D]/25 bg-[#E5484D]/[0.07] px-5 py-4 text-center space-y-1"
          >
            <p className="text-[13.5px] font-medium text-[#F4F4F6]">
              Günlük 5 mesaj limitine ulaştın
            </p>
            <p className="text-xs text-[#8A8F98]">
              Sınırsız erişim için aboneliğini adminden rica ederek yükselt.
            </p>
          </div>
        ) : null}

        <div ref={scrollEndRef} />
        </div>
      </div>
    </div>
  );
};
