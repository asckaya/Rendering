import { Button as HeroButton } from '@heroui/react';
import type { ComponentProps, ReactNode, Ref } from 'react';
import { cn } from '../../lib/utils';

type Variant = 'ink' | 'accent' | 'soft' | 'ghost' | 'outline' | 'danger';
type Size = 'xs' | 'sm' | 'md' | 'lg';

const variants: Record<Variant, string> = {
  // The primary action is ink-on-canvas: black on light, white on dark. The brand blue is
  // reserved for the mark, selection and links so the studio stays monochrome at rest.
  ink: 'bg-foreground text-background hover:bg-foreground/88 data-[pressed]:bg-foreground/80',
  accent: 'bg-accent text-accent-foreground hover:bg-accent-hover',
  soft: 'bg-default text-default-foreground hover:bg-default-hover',
  ghost: 'bg-transparent text-muted hover:bg-default hover:text-foreground',
  outline:
    'border border-border bg-transparent text-foreground hover:border-hairline-strong hover:bg-default',
  danger: 'bg-danger-soft text-danger-soft-foreground hover:bg-danger-soft-hover',
};

const sizes: Record<Size, string> = {
  xs: 'h-7 px-2 gap-1 rounded-lg text-micro',
  sm: 'h-8 px-3 gap-1.5 rounded-lg text-label',
  md: 'h-9 px-3.5 gap-2 rounded-xl text-label',
  lg: 'h-11 px-4 gap-2 rounded-xl text-label',
};

export interface ButtonProps
  extends Omit<ComponentProps<typeof HeroButton>, 'variant' | 'size' | 'children'> {
  variant?: Variant;
  size?: Size;
  children?: ReactNode;
  /** Leading icon, kept at the optical size of the label. */
  icon?: ReactNode;
  /** HeroUI buttons are React Aria buttons, so the native tooltip attribute is declared here. */
  title?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'soft',
  size = 'sm',
  className,
  children,
  icon,
  ...props
}: ButtonProps) {
  return (
    <HeroButton
      {...props}
      variant="tertiary"
      className={cn(
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium leading-none no-highlight select-none [&_svg]:m-0 [&_svg]:size-4',
        'transition-[background-color,color,border-color,transform] duration-150 ease-standard',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/70 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
        variants[variant],
        sizes[size],
        className,
      )}
    >
      {icon}
      {children}
    </HeroButton>
  );
}

export interface IconButtonProps
  extends Omit<ComponentProps<typeof HeroButton>, 'variant' | 'size' | 'children'> {
  size?: 'xs' | 'sm' | 'md';
  children: ReactNode;
  title?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({ size = 'sm', className, children, ...props }: IconButtonProps) {
  return (
    <HeroButton
      {...props}
      variant="ghost"
      isIconOnly
      className={cn(
        'flex shrink-0 items-center justify-center rounded-lg bg-transparent p-0 text-muted [&_svg]:m-0',
        'transition-[background-color,color,transform] duration-150 ease-standard',
        'hover:bg-default hover:text-foreground',
        'data-[pressed]:scale-[0.96] data-[pressed]:bg-default',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/70 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
        size === 'xs' && 'size-6 [&_svg]:size-3.5',
        size === 'sm' && 'size-7.5 [&_svg]:size-4',
        size === 'md' && 'size-8.5 [&_svg]:size-[1.0625rem]',
        className,
      )}
    >
      {children}
    </HeroButton>
  );
}
