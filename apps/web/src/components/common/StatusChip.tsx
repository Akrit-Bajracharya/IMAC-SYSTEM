import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/utils.js';
import { normalizeRequestStatus, type NormalizedRequestStatus } from '../../lib/uiHelpers.js';

const STATUS_STYLES: Record<NormalizedRequestStatus, string> = {
  pending: 'bg-imac-pending text-white',
  approved: 'bg-imac-approve text-white',
  rejected: 'bg-imac-reject text-white',
  cancelled: 'bg-imac-cancelled text-white',
};

export interface StatusChipProps {
  status: string;
  label?: string;
  className?: string;
}

export function StatusChip({ status, label, className }: StatusChipProps) {
  const { t } = useTranslation();
  const normalized = normalizeRequestStatus(status);
  const resolvedLabel =
    label ??
    t(`ui.status.${normalized}`, {
      defaultValue: normalized.charAt(0).toUpperCase() + normalized.slice(1),
    });

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-3 py-0.5 text-xs font-extrabold leading-tight whitespace-nowrap',
        STATUS_STYLES[normalized],
        className
      )}
    >
      {resolvedLabel}
    </span>
  );
}
