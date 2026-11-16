import { Input } from '@heroui/react';
import { FolderOpen, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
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
  const [error, setError] = useState('');
  const folder = kind === 'skill-directory';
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
          icon={<FolderOpen size={14} />}
          isDisabled={!window.rendering}
          onClick={async () => {
            try {
              const path = await window.rendering?.selectPath(kind);
              if (path) {
                onChange(path);
                setError('');
              }
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : String(reason));
            }
          }}
        >
          {value
            ? t('settings.pathPicker.change')
            : folder
              ? t('settings.pathPicker.chooseFolder')
              : t('settings.pathPicker.chooseFile')}
        </Button>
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
      {!window.rendering ? (
        <small className="text-caption leading-relaxed text-muted">
          {t('settings.pathPicker.desktopOnly')}
        </small>
      ) : null}
      {error ? (
        <small role="alert" className="text-caption leading-relaxed text-danger-soft-foreground">
          {error}
        </small>
      ) : null}
    </span>
  );
}
