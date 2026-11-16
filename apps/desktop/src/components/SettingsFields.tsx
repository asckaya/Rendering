import { Input, TextArea } from '@heroui/react';
import { cloneElement, type ReactElement, type ReactNode, useId } from 'react';
import { cn } from '../lib/utils';

/**
 * Chrome shared by every settings control: 40px tall, 8px radius, one hairline border.
 * `min-h-10` keeps inputs and selects equal while a textarea still grows with its rows.
 */
export const controlClass = cn(
  'min-h-11 w-full min-w-0 rounded-xl border border-field-border bg-field-background px-3.5 py-2.5 shadow-none',
  'text-label text-foreground placeholder:text-muted',
  'transition-[border-color,background-color] duration-150 ease-standard',
  'hover:border-hairline-strong aria-invalid:border-danger user-invalid:border-danger',
);

/** A standing choice: label and help on one side, the control on the other. */
export function PreferenceRow({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-4 max-[680px]:flex-col max-[680px]:items-stretch max-[680px]:gap-3">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-body text-foreground">
          {label}
        </label>
        <p id={`${id}-hint`} className="mt-1 text-caption leading-relaxed text-muted">
          {hint}
        </p>
      </div>
      {children}
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactElement<{
    id?: string;
    className?: string;
    'aria-describedby'?: string;
    'aria-invalid'?: 'true' | 'false';
    'aria-label'?: string;
  }>;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="mb-5 flex min-w-0 flex-col gap-2">
      <label id={`${id}-label`} htmlFor={id} className="text-label font-medium text-foreground">
        {label}
      </label>
      {cloneElement(children, {
        id,
        className: cn(
          (children.type === 'input' ||
            children.type === 'textarea' ||
            children.type === Input ||
            children.type === TextArea) &&
            controlClass,
          children.props.className,
        ),
        'aria-label': children.props['aria-label'] ?? label,
        ...(hint ? { 'aria-describedby': `${id}-hint` } : {}),
      })}
      {hint ? (
        <small id={`${id}-hint`} className="text-caption leading-relaxed text-muted">
          {hint}
        </small>
      ) : null}
    </div>
  );
}
