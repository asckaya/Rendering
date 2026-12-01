import { ToggleButton, ToggleButtonGroup } from '@heroui/react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
}
export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: SegmentedProps<T>) {
  return (
    <ToggleButtonGroup
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const option = options.find((item) => keys.has(item.value));
        if (option) onChange(option.value);
      }}
      aria-label={label}
      className={cn('gap-1 rounded-xl border border-hairline bg-surface-secondary p-1', className)}
    >
      {options.map((option) => (
        <ToggleButton
          id={option.value}
          key={option.value}
          className="h-7 gap-1.5 rounded-lg px-3 text-label text-muted transition-[background-color,color,box-shadow] data-[selected]:bg-surface data-[selected]:text-foreground data-[selected]:shadow-card"
        >
          {option.icon}
          {option.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
