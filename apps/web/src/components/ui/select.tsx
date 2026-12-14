import * as React from 'react';
import { cn } from '../../lib/utils.js';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, ...props }, ref) => {
    return (
      <select
        ref={ref}
        className={cn(
          'flex h-9 w-full rounded-full border border-input bg-card px-3.5 py-1 text-sm font-semibold text-foreground shadow-sm transition-colors focus-visible:outline-[3px] focus-visible:outline-imac-view focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
          className
        )}
        {...props}
      >
        {children}
      </select>
    );
  }
);
Select.displayName = 'Select';
