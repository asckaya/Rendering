import { TextArea } from '@heroui/react';
import { Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { controlClass } from './SettingsFields';
import { IconButton } from './ui';

export function InstructionEditor({
  value,
  onChange,
}: {
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  const { t } = useTranslation();
  const rows = value.length ? value : [''];
  return (
    <div className="flex flex-col gap-2">
      {rows.map((item, index) => (
        <div className="flex items-start gap-1.5" key={item || 'empty'}>
          <TextArea
            required={value.length > 0}
            aria-label={t('task.instructions.label', { index: index + 1 })}
            rows={2}
            maxLength={2000}
            className={cn(controlClass, 'min-h-16 flex-1 resize-y leading-relaxed')}
            placeholder={t('task.instructions.placeholder')}
            value={item}
            onChange={(event) => {
              const next = [...value];
              next[index] = event.target.value;
              onChange(next.every((entry) => !entry.trim()) ? [] : next);
            }}
          />
          {value.length ? (
            <IconButton
              className="mt-0.5"
              aria-label={t('task.instructions.removeLabel', { index: index + 1 })}
              onPress={() => onChange(value.filter((_, position) => position !== index))}
            >
              <X size={14} />
            </IconButton>
          ) : null}
        </div>
      ))}
      <button
        type="button"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 self-start rounded-md px-2 text-caption font-medium text-muted transition-colors duration-150 ease-standard hover:bg-surface-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
        disabled={!value.length || !value[value.length - 1].trim()}
        onClick={() => onChange([...value, ''])}
      >
        <Plus size={13} aria-hidden="true" />
        {t('task.instructions.add')}
      </button>
    </div>
  );
}
