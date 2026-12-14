import { cn } from '../../lib/utils.js';

export interface PillTabItem<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export interface PillTabsProps<T extends string> {
  items: readonly PillTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}

export function PillTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: PillTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-full bg-imac-primary p-1',
        className
      )}
    >
      {items.map((item) => {
        const isActive = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.value)}
            className={cn(
              'rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap',
              isActive
                ? 'bg-white text-imac-primary shadow-sm'
                : 'text-[#e6e2ff] hover:bg-white/15 hover:text-white'
            )}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={cn(
                  'ml-1.5 rounded-full px-1.5 py-0.2 text-[11px] font-extrabold',
                  isActive ? 'bg-imac-primary/15 text-imac-primary' : 'bg-white/20 text-white'
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
