import { Input } from '@heroui/react';
import { FolderOpen, X } from 'lucide-react';
import { type ChangeEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { cn } from '../lib/utils';
import { controlClass } from './SettingsFields';
import { Button, IconButton } from './ui';

export function PathPicker({
  value,
  onChange,
  kind,
  id,
  'aria-describedby': describedBy,
}: {
  value: string;
  onChange: (value: string | undefined) => void;
  kind: 'tokens-file' | 'skill-directory';
  id?: string;
  'aria-describedby'?: string;
}) {
  const { t } = useTranslation();
  // Typed by hand until the import endpoint exists: the browser cannot hand a path to the backend.
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const folder = kind === 'skill-directory';

  /** The browser hands over content, never a path: upload it and use what the backend stored. */
  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const { path } = await api.importTokens(await file.text());
      onChange(path);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="grid min-w-0 gap-1.5">
      <span className="flex min-w-0 items-center gap-2">
        <Input
          id={id}
          aria-describedby={describedBy}
          value={value}
          readOnly
          placeholder={
            folder ? t('settings.pathPicker.folderPlaceholder') : t('settings.pathPicker.noFile')
          }
          title={value}
          className={cn(controlClass, 'w-auto flex-1 bg-surface-secondary text-caption text-muted')}
        />
        <Button
          type="button"
          variant="outline"
          size="lg"
          isDisabled={busy}
          icon={<FolderOpen size={14} />}
          onPress={folder ? undefined : () => input.current?.click()}
        >
          {value
            ? t('settings.pathPicker.change')
            : folder
              ? t('settings.pathPicker.chooseFolder')
              : t('settings.pathPicker.chooseFile')}
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={pick}
        />
        {value ? (
          <IconButton
            size="md"
            aria-label={t('settings.pathPicker.remove')}
            onClick={() => onChange(undefined)}
          >
            <X size={14} />
          </IconButton>
        ) : null}
      </span>
      {error ? (
        <small role="alert" className="text-caption leading-relaxed text-danger-soft-foreground">
          {error}
        </small>
      ) : null}
    </span>
  );
}
