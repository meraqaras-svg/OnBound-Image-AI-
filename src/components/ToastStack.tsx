import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Info, X } from 'lucide-react';
import type { ToastNotice } from '../types/studio';

interface ToastStackProps {
  toasts: ToastNotice[];
  onDismiss: (id: string) => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-20 z-50 flex w-full max-w-sm flex-col gap-2"
    >
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const isError = toast.tone === 'error';
          return (
            <motion.div
              key={toast.id}
              role={isError ? 'alert' : 'status'}
              initial={{ opacity: 0, x: 24, scale: 0.97 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 24, scale: 0.97 }}
              transition={SPRING}
              className={`pointer-events-auto obsidian-glass flex items-start gap-3 rounded-xl p-3.5 shadow-[0_18px_48px_rgba(0,0,0,0.75)] ${
                isError ? 'border-[#E5484D]/45' : 'border-white/[0.1]'
              }`}
            >
              {isError ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E5484D]" aria-hidden="true" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#8A8F98]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#F4F4F6]">
                  {toast.title}
                </p>
                <p className="text-xs leading-relaxed text-[#B9BFC9]">{toast.message}</p>
              </div>
              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss notification"
                className="text-[#8A8F98] hover:text-[#F4F4F6] transition-colors cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
