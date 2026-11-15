import { cloneElement, type ReactElement, useId, useState } from 'react';

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactElement<{
    id?: string;
    'aria-describedby'?: string;
    'aria-invalid'?: 'true' | 'false';
  }>;
  hint?: string;
}) {
  const id = useId();
  const [invalid, setInvalid] = useState(false);
  // aria-invalid follows :user-invalid so screen readers and visuals report the error together.
  const sync = (event: { target: EventTarget }) => {
    const target = event.target as HTMLElement;
    if (target.matches?.('input, select, textarea')) setInvalid(target.matches(':user-invalid'));
  };
  return (
    <label className="config-field" htmlFor={id} onBlur={sync} onInput={sync}>
      <span>{label}</span>
      {cloneElement(children, {
        id,
        'aria-invalid': invalid ? 'true' : 'false',
        ...(hint ? { 'aria-describedby': `${id}-hint` } : {}),
      })}
      {hint ? <small id={`${id}-hint`}>{hint}</small> : null}
    </label>
  );
}
