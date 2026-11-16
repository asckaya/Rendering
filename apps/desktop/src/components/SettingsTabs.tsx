import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/utils';
import { useMediaQuery } from '../useLayout';

export function SettingsTabs<T extends string>({
  items,
  value,
  onChange,
  label,
  panelId,
}: {
  items: readonly { id: T; label: string; icon?: LucideIcon }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  panelId: string;
}) {
  // Mirrors the `max-[680px]` breakpoint that switches the rail to a horizontal strip.
  const compact = useMediaQuery('(width < 680px)');
  return (
    <div
      className={cn(
        'flex min-h-0 flex-col gap-0.5 overflow-y-auto border-r border-hairline bg-sidebar px-2.5 py-3',
        'max-[680px]:flex-row max-[680px]:items-center max-[680px]:gap-1 max-[680px]:overflow-x-auto',
        'max-[680px]:overflow-y-hidden max-[680px]:border-r-0 max-[680px]:border-b max-[680px]:px-3',
        'max-[680px]:py-2',
      )}
      role="tablist"
      aria-label={label}
      aria-orientation={compact ? 'horizontal' : 'vertical'}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key))
          return;
        event.preventDefault();
        const current = items.findIndex((item) => item.id === value);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (current +
                  (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) +
                  items.length) %
                items.length;
        onChange(items[next].id);
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next].focus();
      }}
    >
      {items.map((item) => {
        const active = value === item.id;
        return (
          <button
            type="button"
            role="tab"
            id={`${panelId}-tab-${item.id}`}
            aria-controls={panelId}
            key={item.id}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            className={cn(
              'flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-label',
              'transition-[background-color,color] duration-150 ease-standard',
              'max-[680px]:w-auto max-[680px]:px-3',
              active
                ? 'bg-accent-soft font-medium text-accent-soft-foreground'
                : 'text-foreground/80 hover:bg-default hover:text-foreground',
            )}
          >
            {item.icon ? (
              <item.icon
                size={16}
                strokeWidth={1.7}
                className={cn('shrink-0', active ? 'text-foreground' : 'text-muted')}
                aria-hidden="true"
              />
            ) : null}
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
