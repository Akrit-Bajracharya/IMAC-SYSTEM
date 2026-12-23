import { cn } from '../../lib/utils.js';
import { clampPercent } from '../../lib/uiHelpers.js';

export type StatRingTone = 'primary' | 'teal' | 'approve' | 'warn' | 'reject';

const TONE_VARS: Record<StatRingTone, string> = {
  primary: 'var(--imac-primary)',
  teal: 'var(--imac-view)',
  approve: 'var(--imac-approve)',
  warn: 'var(--imac-pending)',
  reject: 'var(--imac-reject)',
};

export interface StatRingProps {
  valueText: string;
  label: string;
  percent: number;
  tone?: StatRingTone;
  onClick?: () => void;
  className?: string;
  testId?: string;
}

export function StatRing({
  valueText,
  label,
  percent,
  tone = 'primary',
  onClick,
  className,
  testId,
}: StatRingProps) {
  const clamped = clampPercent(percent);
  const ringColor = TONE_VARS[tone];

  const content = (
    <>
      <div
        className="mx-auto mb-2 grid h-[84px] w-[84px] place-items-center rounded-full"
        style={{
          background: `conic-gradient(${ringColor} ${clamped}%, var(--imac-border) 0)`,
        }}
        aria-hidden="true"
      >
        <div className="grid h-[64px] w-[64px] place-items-center rounded-full bg-card px-1 text-center text-[14px] font-extrabold text-foreground leading-tight">
          {valueText}
        </div>
      </div>
      <div className="text-[13px] font-semibold text-muted-foreground leading-snug">
        {label}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        data-testid={testId}
        className={cn(
          'w-full rounded-[var(--imac-card-radius,18px)] border border-[color:var(--imac-card-border,var(--imac-border))] bg-card p-4 text-center shadow-imac transition hover:border-imac-primary',
          className
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      data-testid={testId}
      className={cn(
        'rounded-[var(--imac-card-radius,18px)] border border-[color:var(--imac-card-border,var(--imac-border))] bg-card p-4 text-center shadow-imac',
        className
      )}
    >
      {content}
    </div>
  );
}
