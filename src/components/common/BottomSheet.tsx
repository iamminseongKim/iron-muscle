import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  closeLabel?: string;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidthClass = 'max-w-lg',
  closeLabel = 'Close',
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="keyboard-aware-modal fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] p-0 sm:p-4"
    >
      <div
        className={`w-full ${maxWidthClass} bg-surface-elevated text-ink-primary rounded-t-[24px] sm:rounded-[24px] shadow-2xl border border-line-subtle flex flex-col max-h-[88dvh] overflow-hidden`}
      >
        {/* Grabber handle on mobile */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-9 h-1 rounded-full bg-ink-tertiary/30" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-3 pb-3 border-b border-line-subtle shrink-0">
          <div className="min-w-0">
            <h2 className="text-[17px] font-bold tracking-tight text-ink-primary leading-snug">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-ink-secondary mt-0.5 leading-relaxed">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="tds-pressable p-2 -mr-2 -mt-1 rounded-full text-ink-tertiary hover:text-ink-primary hover:bg-surface-muted"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 min-h-0">{children}</div>

        {/* Optional sticky footer */}
        {footer && (
          <div className="px-5 pt-3 pb-4 border-t border-line-subtle bg-surface-elevated shrink-0 pb-safe">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
