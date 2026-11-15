import type { ComponentProps } from 'react';

/** Selection and keyboard semantics of the native select; the arrow comes from native `::picker-icon`. */
export function Select(props: ComponentProps<'select'>) {
  return (
    <span className="select-control">
      <select {...props} />
    </span>
  );
}
