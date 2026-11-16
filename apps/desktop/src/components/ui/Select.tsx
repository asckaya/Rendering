import { FieldError, Select as HeroSelect, ListBox } from '@heroui/react';
import { ChevronDown } from 'lucide-react';
import { useCallback, useState } from 'react';
import { cn } from '../../lib/utils';

interface SelectOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}
interface SelectProps<T extends string> {
  id?: string;
  name?: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly SelectOption<T>[];
  className?: string;
  compact?: boolean;
  required?: boolean;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: 'true' | 'false';
}

export function Select<T extends string>({
  id,
  name,
  value,
  onChange,
  options,
  className,
  compact = false,
  required,
  disabled,
  ...aria
}: SelectProps<T>) {
  const [portal, setPortal] = useState<Element | undefined>();
  const trigger = useCallback(
    (node: HTMLButtonElement | null) => setPortal(node?.closest('dialog') ?? undefined),
    [],
  );
  return (
    <HeroSelect
      name={name}
      value={value ? `option:${value}` : null}
      onChange={(key) => {
        const option = options.find((item) => `option:${item.value}` === key);
        if (option) onChange(option.value);
      }}
      isRequired={required}
      isDisabled={disabled}
      placeholder={options.find((item) => !item.value)?.label}
      disabledKeys={options.filter((item) => item.disabled).map((item) => `option:${item.value}`)}
      className={cn('min-w-0', compact ? 'w-auto' : 'w-full', className)}
      {...aria}
    >
      <HeroSelect.Trigger
        ref={trigger}
        id={id}
        className={cn(
          'flex w-full items-center gap-3 rounded-xl border border-field-border bg-field-background px-3.5 py-0 text-label leading-none text-foreground shadow-none transition-colors hover:border-field-border-hover data-[focus-visible]:border-focus data-[focus-visible]:ring-2 data-[focus-visible]:ring-focus/20',
          compact
            ? 'h-8 min-h-8 border-transparent bg-transparent px-1.5 text-caption text-muted hover:bg-default'
            : 'h-11 min-h-11',
        )}
      >
        <HeroSelect.Value className="flex min-w-0 flex-1 items-center truncate py-0 text-left text-label leading-none" />
        <HeroSelect.Indicator className="static inset-auto m-0 flex size-4 shrink-0 items-center justify-center self-center text-muted [&_svg]:m-0">
          <ChevronDown size={15} />
        </HeroSelect.Indicator>
      </HeroSelect.Trigger>
      <HeroSelect.Popover
        UNSTABLE_portalContainer={portal}
        className="max-h-80 min-w-[var(--trigger-width)] rounded-xl border border-hairline-strong bg-overlay p-1.5 text-foreground shadow-floating"
      >
        <ListBox className="gap-1" items={options}>
          {(item) => (
            <ListBox.Item
              id={`option:${item.value}`}
              textValue={item.label}
              className="flex min-h-10 cursor-pointer items-center justify-between gap-4 rounded-lg px-3 py-2 text-label text-foreground data-[focused]:bg-default data-[selected]:bg-accent-soft data-[selected]:text-accent-soft-foreground data-[disabled]:opacity-40"
            >
              <span className="min-w-0 break-words">{item.label}</span>
              <ListBox.ItemIndicator className="text-accent" />
            </ListBox.Item>
          )}
        </ListBox>
      </HeroSelect.Popover>
      <FieldError className="text-caption text-danger" />
    </HeroSelect>
  );
}
