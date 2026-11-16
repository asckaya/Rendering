import { TextArea as HeroTextArea } from '@heroui/react';
import type { ComponentPropsWithRef } from 'react';
import { cn } from '../../lib/utils';

const base =
  'w-full rounded-lg border border-field-border bg-field-background px-3 text-label text-foreground ' +
  'placeholder:text-field-placeholder transition-colors duration-150 ' +
  'hover:border-field-border-hover focus:border-field-border-focus focus:outline-none ' +
  'focus-visible:ring-[3px] focus-visible:ring-focus/12 disabled:opacity-50';

export function Textarea({ className, ...props }: ComponentPropsWithRef<typeof HeroTextArea>) {
  return (
    <HeroTextArea {...props} className={cn(base, 'min-h-20 py-2 leading-relaxed', className)} />
  );
}
