import type { LucideIcon } from 'lucide-react';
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
  const compact = useMediaQuery('(max-width: 680px)');
  return (
    <div
      className="settings-navigation"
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
      {items.map((item) => (
        <button
          type="button"
          role="tab"
          id={`${panelId}-tab-${item.id}`}
          aria-controls={panelId}
          key={item.id}
          aria-selected={value === item.id}
          tabIndex={value === item.id ? 0 : -1}
          className={value === item.id ? 'selected' : ''}
          onClick={() => onChange(item.id)}
        >
          {item.icon ? <item.icon size={17} /> : null}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
