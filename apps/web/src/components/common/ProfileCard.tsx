import type React from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/utils.js';
import { Avatar } from './Avatar.js';

export interface ProfileCardProps {
  name: string;
  roleLabel: string;
  photoSrc?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  managerName?: string | null;
  phone?: string | null;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}

export function ProfileCard({
  name,
  roleLabel,
  photoSrc,
  jobTitle,
  department,
  managerName,
  phone,
  actions,
  footer,
  className,
}: ProfileCardProps) {
  const { t } = useTranslation();
  const notAdded = t('profile.notAdded', { defaultValue: 'Not added' });

  const fields = [
    {
      label: t('profile.fields.jobTitle', { defaultValue: 'Job title' }),
      value: jobTitle || notAdded,
    },
    {
      label: t('profile.fields.department', { defaultValue: 'Department' }),
      value: department || notAdded,
    },
    {
      label: t('profile.fields.manager', { defaultValue: 'Manager' }),
      value: managerName || notAdded,
    },
    {
      label: t('profile.fields.phone', { defaultValue: 'Phone' }),
      value: phone || notAdded,
    },
  ];

  return (
    <section
      aria-label={t('profile.cardAriaLabel', { defaultValue: 'Profile' })}
      className={cn(
        'rounded-[var(--imac-card-radius,18px)] border border-[color:var(--imac-card-border,var(--imac-border))] bg-card p-5 text-center shadow-imac',
        className
      )}
    >
      <div className="flex flex-col items-center">
        <Avatar name={name} src={photoSrc} size="xl" className="mb-3" />
        <h2 className="text-lg font-extrabold text-foreground leading-snug">
          {name}
        </h2>
        <span className="mt-1.5 inline-flex items-center rounded-full bg-imac-approve px-3 py-0.5 text-xs font-extrabold text-white">
          {roleLabel}
        </span>
      </div>

      <dl className="mt-4 text-left text-[13px] divide-y divide-imac-border">
        {fields.map((field) => (
          <div key={field.label} className="flex items-center justify-between gap-3 py-2">
            <dt className="text-muted-foreground shrink-0">{field.label}</dt>
            <dd className="m-0 font-bold text-foreground text-right break-words">
              {field.value}
            </dd>
          </div>
        ))}
      </dl>

      {actions && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {actions}
        </div>
      )}

      {footer && <div className="mt-2">{footer}</div>}
    </section>
  );
}
