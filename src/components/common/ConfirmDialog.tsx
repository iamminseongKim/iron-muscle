import React, { useEffect } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-5"
    >
      <div className="w-full max-w-xs rounded-[24px] bg-surface-elevated text-ink-primary p-5 shadow-2xl border border-line-subtle">
        <h2 className="text-[17px] font-bold leading-snug text-ink-primary">{title}</h2>
        {description && (
          <p className="mt-2 text-[14px] text-ink-secondary leading-relaxed">{description}</p>
        )}
        <div className="mt-5 flex items-center gap-2">
          {cancelLabel && (
            <button
              type="button"
              onClick={onCancel}
              className="tds-pressable flex-1 min-h-[46px] px-4 py-2.5 rounded-[14px] bg-surface-muted text-ink-secondary font-semibold text-sm"
            >
              {cancelLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className={`tds-pressable flex-1 min-h-[46px] px-4 py-2.5 rounded-[14px] font-bold text-sm text-white ${
              tone === 'danger' ? 'bg-status-danger' : 'bg-accent'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
