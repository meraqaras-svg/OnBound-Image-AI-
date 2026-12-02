import React from 'react';
import { motion } from 'motion/react';
import { Download, Trash2, X } from 'lucide-react';
import type { GeneratedArtwork } from '../types/studio';

interface VaultDrawerProps {
  items: GeneratedArtwork[];
  activeId: string | null;
  onSelect: (item: GeneratedArtwork) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

const SPRING = { type: 'spring' as const, stiffness: 380, damping: 32 };

export const VaultDrawer: React.FC<VaultDrawerProps> = ({
  items,
  activeId,
  onSelect,
  onDelete,
  onClose,
}) => {
  const triggerDownload = (item: GeneratedArtwork, event: React.MouseEvent) => {
    event.stopPropagation();
    const link = document.createElement('a');
    link.href = item.imageUrl;
    link.download = `onbound-${item.seed}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-label="Private Vault"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 flex justify-end bg-[#060608]/60 backdrop-blur-sm"
    >
      <motion.aside
        initial={{ x: 340, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        exit={{ x: 340, opacity: 0 }}
        transition={SPRING}
        className="obsidian-glass flex h-full w-full max-w-[360px] flex-col sm:rounded-l-3xl border-l border-white/[0.08] shadow-[0_0_80px_rgba(0,0,0,0.88)]"
      >
        {/* Minimal Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-5">
          <div className="space-y-0.5">
            <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[#F4F4F6]">
              Vault
            </h2>
            <p className="text-xs text-[#8A8F98]">
              RAW frames stay blurred until hovered
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Vault"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-[#8A8F98] hover:text-[#F4F4F6] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Vault Stream */}
        <div className="flex-1 overflow-y-auto px-5 pb-6 space-y-4">
          {items.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center text-center gap-1.5">
              <p className="text-sm text-[#F4F4F6]/80">Nothing saved yet</p>
              <p className="text-xs text-[#8A8F98]">
                Your generated frames appear here automatically.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const selected = item.id === activeId;
              return (
                <div key={item.id} className="group relative space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(item);
                      onClose();
                    }}
                    className="block w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 rounded-2xl"
                  >
                    <div
                      className={`relative aspect-video w-full overflow-hidden rounded-2xl bg-[#0B0C10] transition-all ${
                        selected
                          ? 'ring-1 ring-[#E5484D]/70'
                          : 'ring-1 ring-white/[0.07] group-hover:ring-white/[0.18]'
                      }`}
                    >
                      <img
                        src={item.imageUrl}
                        alt={item.prompt}
                        referrerPolicy="no-referrer"
                        data-testid={item.safetyOff ? 'vault-blurred-image' : 'vault-standard-image'}
                        className={`h-full w-full object-cover transition-[filter,transform] duration-300 ${
                          item.safetyOff
                            ? 'blur-md group-hover:blur-none group-focus-within:blur-none scale-[1.04] group-hover:scale-100'
                            : 'group-hover:scale-[1.02]'
                        }`}
                      />
                    </div>

                    <div className="mt-2 px-0.5 flex items-baseline justify-between gap-3">
                      <p className="text-xs leading-snug text-[#F4F4F6]/85 line-clamp-1">
                        {item.prompt}
                      </p>
                      <span className="font-mono text-[10.5px] text-[#8A8F98] whitespace-nowrap shrink-0 tabular-nums">
                        {item.safetyOff ? 'RAW' : 'STD'} · {item.aspectRatio}
                      </span>
                    </div>
                  </button>

                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={(e) => triggerDownload(item, e)}
                      aria-label={`Download ${item.prompt.slice(0, 20)}`}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-[#F4F4F6]/85 hover:text-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(item.id)}
                      aria-label={`Delete ${item.prompt.slice(0, 20)}`}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 backdrop-blur-md text-[#F4F4F6]/85 hover:text-[#E5484D] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </motion.aside>
    </motion.div>
  );
};
