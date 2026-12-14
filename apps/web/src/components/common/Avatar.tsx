import { useEffect, useState } from 'react';
import { cn } from '../../lib/utils.js';
import { getInitials } from '../../lib/uiHelpers.js';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'h-7 w-7 text-[11px] border-2',
  sm: 'h-[38px] w-[38px] text-sm border-2',
  md: 'h-11 w-11 text-sm border-2',
  lg: 'h-16 w-16 text-xl border-[3px]',
  xl: 'h-[104px] w-[104px] text-[34px] border-4',
};

export interface AvatarProps {
  name: string;
  src?: string | null;
  size?: AvatarSize;
  alt?: string;
  className?: string;
}

export function Avatar({
  name,
  src,
  size = 'sm',
  alt,
  className,
}: AvatarProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const showImage = Boolean(src) && !hasError;
  const initials = getInitials(name);

  return (
    <div
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border-imac-border bg-imac-primary font-extrabold text-white select-none',
        SIZE_CLASSES[size],
        className
      )}
      aria-label={alt ?? name}
    >
      {showImage ? (
        <img
          src={src!}
          alt={alt ?? ''}
          className="h-full w-full object-cover"
          onError={() => setHasError(true)}
        />
      ) : (
        <span aria-hidden="true">{initials}</span>
      )}
    </div>
  );
}
