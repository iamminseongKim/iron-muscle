import React from 'react';

interface BottomCTAProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  icon?: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'danger';
  secondaryAction?: {
    label: string;
    onClick: () => void;
  };
}

export const BottomCTA: React.FC<BottomCTAProps> = ({
  label,
  icon,
  variant = 'primary',
  secondaryAction,
  className = '',
  disabled,
  ...rest
}) => {
  const toneClass =
    variant === 'danger'
      ? 'bg-status-danger text-white shadow-[0_6px_18px_rgba(239,68,68,0.24)]'
      : variant === 'secondary'
      ? 'bg-surface-muted text-ink-primary'
      : 'bg-accent text-white shadow-[0_6px_18px_rgb(var(--accent-rgb)/0.24)]';

  return (
    <div className="w-full flex flex-col items-center gap-2">
      <button
        type="button"
        disabled={disabled}
        className={`tds-pressable w-full min-h-[52px] px-5 py-3.5 rounded-[16px] font-bold text-[15px] flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed ${toneClass} ${className}`}
        {...rest}
      >
        {icon}
        <span>{label}</span>
      </button>
      {secondaryAction && (
        <button
          type="button"
          onClick={secondaryAction.onClick}
          className="tds-pressable px-4 py-1.5 text-xs font-semibold text-ink-secondary hover:text-ink-primary rounded-full"
        >
          {secondaryAction.label}
        </button>
      )}
    </div>
  );
};
