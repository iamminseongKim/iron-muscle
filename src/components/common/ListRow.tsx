import React from 'react';
import { ChevronRight } from 'lucide-react';

interface ListRowProps {
  left?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  showChevron?: boolean;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}

export const ListRow: React.FC<ListRowProps> = ({
  left,
  title,
  subtitle,
  right,
  showChevron = false,
  onClick,
  disabled = false,
  className = '',
}) => {
  const interactive = Boolean(onClick) && !disabled;
  const content = (
    <>
      {left && <div className="shrink-0 flex items-center justify-center">{left}</div>}
      <div className="flex-1 min-w-0 text-left">
        <div className="text-[15px] font-semibold text-ink-primary leading-snug truncate">
          {title}
        </div>
        {subtitle && (
          <div className="text-xs text-ink-secondary mt-0.5 leading-relaxed line-clamp-2">
            {subtitle}
          </div>
        )}
      </div>
      {(right || showChevron) && (
        <div className="shrink-0 flex items-center gap-1.5 text-sm text-ink-secondary">
          {right}
          {showChevron && <ChevronRight size={16} className="text-ink-tertiary" aria-hidden="true" />}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={`w-full flex items-center gap-3.5 px-4 py-3.5 min-h-[52px] rounded-[16px] ${
          interactive ? 'tds-pressable hover:bg-surface-muted/60 cursor-pointer' : 'opacity-50 cursor-not-allowed'
        } ${className}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={`w-full flex items-center gap-3.5 px-4 py-3.5 min-h-[52px] rounded-[16px] ${className}`}>
      {content}
    </div>
  );
};
