import type React from 'react';
import { cn } from '../../lib/utils.js';

export type ActionButtonVariant = 'approve' | 'reject' | 'view' | 'neutral';

const VARIANT_CLASSES: Record<ActionButtonVariant, string> = {
  approve: 'bg-imac-approve text-white hover:opacity-90',
  reject: 'bg-imac-reject text-white hover:opacity-90',
  view: 'bg-imac-view text-white hover:opacity-90',
  neutral: 'bg-secondary text-secondary-foreground hover:bg-accent border border-border',
};

export interface ActionButtonItem {
  key: string;
  label: string;
  variant: ActionButtonVariant;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  testId?: string;
}

export interface ActionButtonsProps {
  actions: readonly ActionButtonItem[];
  className?: string;
}

export function ActionButtons({ actions, className }: ActionButtonsProps) {
  if (actions.length === 0) return null;

  return (
    <div className={cn('inline-flex items-center gap-1.5', className)}>
      {actions.map((action) => (
        <button
          key={action.key}
          type="button"
          onClick={action.onClick}
          disabled={action.disabled}
          aria-label={action.label}
          title={action.title ?? action.label}
          data-testid={action.testId}
          className={cn(
            'inline-flex h-8 w-8 items-center justify-center rounded-lg text-xs font-extrabold transition-opacity disabled:pointer-events-none disabled:opacity-40',
            VARIANT_CLASSES[action.variant]
          )}
        >
          {action.icon}
        </button>
      ))}
    </div>
  );
}
