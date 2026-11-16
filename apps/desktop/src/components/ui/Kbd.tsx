import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

/** Keyboard shortcut hint. Rendered as real keys so it reads the same in both palettes. */
export function Kbd({ className, children, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      {...props}
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-hairline-strong',
        'bg-surface-secondary px-1 font-sans text-micro font-medium leading-none text-muted',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
