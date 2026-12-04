import React, { useState } from 'react';
import { motion } from 'motion/react';
import { ShieldAlert, ArrowRight, Check } from 'lucide-react';
import { SpotlightSurface } from './SpotlightSurface';

interface AgeGateOverlayProps {
  onConfirm: () => void;
}

const SPRING_PHYSICS = { type: 'spring' as const, stiffness: 380, damping: 32 };

export const AgeGateOverlay: React.FC<AgeGateOverlayProps> = ({ onConfirm }) => {
  const [confirmed, setConfirmed] = useState(false);
  const [rulesAccepted, setRulesAccepted] = useState(false);

  const canEnter = confirmed && rulesAccepted;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canEnter) return;
    onConfirm();
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="age-gate-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.24, ease: [0.16, 1, 0.3, 1] } }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-[#050507]/86 backdrop-blur-2xl overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: -12 }}
        transition={SPRING_PHYSICS}
        className="w-full max-w-[540px] my-auto"
      >
        <SpotlightSurface
          accent="crimson"
          className="rounded-2xl bg-[#0D0E12]/94 border border-white/[0.07] shadow-[0_32px_90px_rgba(0,0,0,0.88)]"
        >
          <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5">
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_PHYSICS, delay: 0.04 }}
              className="flex items-start justify-between gap-4"
            >
              <div className="space-y-2">
                <img src="/logo.svg" alt="OnBound" className="h-7 w-auto object-contain select-none" />
                <div className="flex items-center gap-2 font-mono text-[11px] tracking-[0.12em] text-[#E5484D] uppercase">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>STAGE 01 · 18+ ACCESS PROTOCOL</span>
                </div>
                <h1
                  id="age-gate-title"
                  className="text-xl sm:text-2xl font-semibold tracking-[-0.03em] text-[#F4F4F6]"
                >
                  Multimodal AI Studio
                </h1>
                <p className="text-xs font-mono text-[#8A8F98]">
                  Beyond the limit. Zero guardrails.
                </p>
              </div>

              <span className="font-mono text-[11px] text-[#8A8F98] tabular-nums shrink-0 pt-1">
                18+
              </span>
            </motion.div>

            <div className="h-px w-full bg-white/[0.07]" />

            <motion.p
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_PHYSICS, delay: 0.07 }}
              className="text-[14px] leading-[1.65] text-[#B9BFC9]"
            >
              This environment generates raw, unmoderated visual, text, and voice outputs. By
              entering ONBOUND, you confirm that you are 18+ years of age, accept full legal
              responsibility for all generated content, and agree never to create non-consensual
              deepfakes or illegal material.
            </motion.p>

            {/* Platform Rules & Fair-Use Policy Box */}
            <motion.div
              data-testid="platform-rules-box"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_PHYSICS, delay: 0.1 }}
              className="rounded-xl border border-[#E5484D]/35 bg-[#E5484D]/[0.07] p-4 space-y-1.5"
            >
              <div className="flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-[#E5484D]">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Platform Rules &amp; Fair-Use Policy</span>
              </div>
              <p className="text-[13px] leading-relaxed text-[#F4F4F6]/92">
                <span className="font-semibold text-[#F4F4F6]">Platform Kuralları:</span> Ünlülerin,
                siyasetçilerin veya gerçek kişilerin fotoğraflarını izinsiz yüklemek ve düzenlemek
                yasaktır. Sistem tarafından ünlü görseli tespit edildiğinde hesabınızdan otomatik
                olarak <strong className="font-semibold text-[#E5484D]">2 görsel kredisi</strong>{' '}
                silinir.
              </p>
            </motion.div>

            <div className="space-y-2.5">
              {/* 18+ Confirmation Checkbox */}
              <motion.label
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING_PHYSICS, delay: 0.12 }}
                className={`group flex items-start gap-3.5 rounded-xl p-3.5 cursor-pointer border transition-colors duration-200 ${
                  confirmed
                    ? 'bg-[#E5484D]/[0.08] border-[#E5484D]/45'
                    : 'bg-[#050507]/75 border-white/[0.07] hover:border-white/[0.16]'
                }`}
              >
                <span className="relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                  <input
                    type="checkbox"
                    data-testid="age-gate-18-checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    className="peer sr-only"
                    aria-label="I confirm I am 18+ years of age and accept full legal responsibility"
                  />
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-md border transition-all duration-150 ${
                      confirmed
                        ? 'bg-[#E5484D] border-[#E5484D] text-[#F4F4F6]'
                        : 'bg-[#0D0E12] border-white/25 group-hover:border-white/45'
                    }`}
                  >
                    {confirmed ? <Check className="w-3.5 h-3.5 stroke-[2.75]" /> : null}
                  </span>
                </span>

                <span className="text-[12.5px] leading-relaxed text-[#F4F4F6]/90 select-none">
                  I confirm I am at least 18 years old, accept full legal responsibility for my
                  outputs, and agree never to generate non-consensual deepfakes or illegal material.
                </span>
              </motion.label>

              {/* Platform Rules Acceptance Checkbox */}
              <motion.label
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING_PHYSICS, delay: 0.15 }}
                className={`group flex items-start gap-3.5 rounded-xl p-3.5 cursor-pointer border transition-colors duration-200 ${
                  rulesAccepted
                    ? 'bg-[#E5484D]/[0.08] border-[#E5484D]/45'
                    : 'bg-[#050507]/75 border-white/[0.07] hover:border-white/[0.16]'
                }`}
              >
                <span className="relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                  <input
                    type="checkbox"
                    data-testid="age-gate-rules-checkbox"
                    checked={rulesAccepted}
                    onChange={(e) => setRulesAccepted(e.target.checked)}
                    className="peer sr-only"
                    aria-label="I read and accept the Platform Rules and 2-credit celebrity violation policy"
                  />
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-md border transition-all duration-150 ${
                      rulesAccepted
                        ? 'bg-[#E5484D] border-[#E5484D] text-[#F4F4F6]'
                        : 'bg-[#0D0E12] border-white/25 group-hover:border-white/45'
                    }`}
                  >
                    {rulesAccepted ? <Check className="w-3.5 h-3.5 stroke-[2.75]" /> : null}
                  </span>
                </span>

                <span className="text-[12.5px] leading-relaxed text-[#F4F4F6]/90 select-none">
                  Platform Kurallarını okudum; ünlü, siyasetçi veya gerçek kişi görseli yüklemem
                  halinde 2 görsel kredimin otomatik olarak silineceğini kabul ediyorum.
                </span>
              </motion.label>
            </div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...SPRING_PHYSICS, delay: 0.18 }}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1"
            >
              <span className="font-mono text-[11px] text-[#8A8F98]">
                Saved locally · Sign-in required next
              </span>

              <motion.button
                type="submit"
                data-testid="age-gate-enter-btn"
                disabled={!canEnter}
                whileHover={canEnter ? { scale: 1.015 } : undefined}
                whileTap={canEnter ? { scale: 0.98 } : undefined}
                transition={SPRING_PHYSICS}
                className={`inline-flex items-center justify-center gap-2.5 rounded-xl px-6 py-3 text-xs font-mono font-semibold tracking-[0.1em] uppercase whitespace-nowrap shrink-0 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5484D] ${
                  canEnter
                    ? 'bg-[#E5484D] text-[#F4F4F6] hover:bg-[#FF3B30] shadow-[0_0_28px_rgba(229,72,77,0.32)] cursor-pointer'
                    : 'bg-white/[0.05] text-[#8A8F98]/55 border border-white/[0.06] cursor-not-allowed'
                }`}
              >
                <span>ENTER ONBOUND</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </motion.button>
            </motion.div>
          </form>
        </SpotlightSurface>
      </motion.div>
    </motion.div>
  );
};
