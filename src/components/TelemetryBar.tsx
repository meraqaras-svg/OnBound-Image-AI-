import React from 'react';
import { motion } from 'motion/react';

interface TelemetryBarProps {
  label: string;
  detail?: string;
  percent?: number;
  compact?: boolean;
}

const TELEMETRY_SEGMENTS = [0, 1, 2, 3, 4, 5, 6, 7];

export const TelemetryBar: React.FC<TelemetryBarProps> = ({
  label,
  detail,
  percent,
  compact = false,
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full ${compact ? 'space-y-1.5' : 'space-y-2.5'}`}
    >
      <div className="flex items-center justify-between gap-4 font-mono text-[11px] tracking-[0.06em] uppercase tabular-nums">
        <div className="flex items-center gap-2.5 text-[#F4F4F6] min-w-0">
          <div className="flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
            {TELEMETRY_SEGMENTS.slice(0, 5).map((idx) => (
              <motion.span
                key={idx}
                className="w-[2.5px] rounded-[1px] bg-[#E5484D]"
                animate={{
                  scaleY: [0.3, 1, 0.45, 0.85, 0.3],
                  opacity: [0.45, 1, 0.6, 0.9, 0.45],
                }}
                transition={{
                  duration: 1.1,
                  repeat: Infinity,
                  delay: idx * 0.11,
                  ease: 'easeInOut',
                }}
                style={{ height: '100%', transformOrigin: 'bottom' }}
              />
            ))}
          </div>
          <span className="truncate">{label}</span>
        </div>

        <div className="flex items-center gap-3 text-[#8A8F98] shrink-0">
          {detail ? <span className="hidden sm:inline">{detail}</span> : null}
          {typeof percent === 'number' ? (
            <span className="text-[#F4F4F6]">{Math.min(100, Math.max(0, Math.round(percent)))}%</span>
          ) : null}
        </div>
      </div>

      <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-white/[0.08]">
        {typeof percent === 'number' ? (
          <motion.div
            className="h-full rounded-full bg-gradient-to-r from-[#E5484D]/70 via-[#E5484D] to-[#FF3B30]"
            initial={{ width: '6%' }}
            animate={{ width: `${Math.max(8, Math.min(100, percent))}%` }}
            transition={{ type: 'spring', stiffness: 260, damping: 30 }}
          />
        ) : (
          <motion.div
            className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-transparent via-[#E5484D] to-transparent"
            animate={{ x: ['-100%', '300%'] }}
            transition={{ duration: 1.35, repeat: Infinity, ease: [0.16, 1, 0.3, 1] }}
          />
        )}
      </div>
    </div>
  );
};
