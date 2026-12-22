import type { TaskAttachment } from '@rendering/backend/contracts';
import { Paperclip, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Button, IconButton } from './ui';

export function AttachmentPicker({
  ids,
  onChange,
  onBusy,
}: {
  ids: readonly string[];
  onChange: (ids: string[]) => void;
  onBusy: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const [files, setFiles] = useState<TaskAttachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [metadataError, setMetadataError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    setMetadataError('');
    void Promise.all(ids.map((id) => api.attachment(id)))
      .then((result) => {
        if (active) setFiles(result);
      })
      .catch((reason) => {
        if (active) {
          setMetadataError(reason instanceof Error ? reason.message : String(reason));
        }
      });
    return () => {
      active = false;
    };
  }, [ids, reload]);
  const operation = useRef<AbortController | null>(null);
  const reader = useRef<FileReader | null>(null);
  const latestIds = useRef(ids);
  latestIds.current = ids;
  useEffect(
    () => () => {
      operation.current?.abort();
      reader.current?.abort();
    },
    [],
  );
  function cancelUpload() {
    operation.current?.abort();
    reader.current?.abort();
    operation.current = null;
    setBusy(false);
    onBusy(false);
    setError(t('composer.attachmentCancelled'));
  }
  function remove(id: string) {
    const next = latestIds.current.filter((value) => value !== id);
    latestIds.current = next;
    setFiles((previous) => previous.filter((file) => file.id !== id));
    onChange(next);
  }
  async function upload(list: FileList | null) {
    if (!list?.length || operation.current) return;
    if (latestIds.current.length + list.length > 6) {
      setError(t('composer.attachmentLimit'));
      return;
    }
    const control = new AbortController();
    operation.current = control;
    setBusy(true);
    onBusy(true);
    setError('');
    try {
      for (const file of Array.from(list)) {
        control.signal.throwIfAborted();
        if (file.size > 16 * 1024 * 1024) throw new Error(t('composer.attachmentSize'));
        const content = await new Promise<string>((resolve, reject) => {
          const inputReader = new FileReader();
          reader.current = inputReader;
          inputReader.onload = () => resolve(String(inputReader.result).split(',')[1] ?? '');
          inputReader.onerror = () => reject(new Error(t('composer.attachmentReadError')));
          inputReader.onabort = () => reject(new DOMException('Cancelled', 'AbortError'));
          inputReader.readAsDataURL(file);
        });
        control.signal.throwIfAborted();
        const saved = await api.uploadAttachment(file.name, content, control.signal);
        control.signal.throwIfAborted();
        setFiles((previous) => [...previous.filter((file) => file.id !== saved.id), saved]);
        const next = [...latestIds.current, saved.id];
        latestIds.current = next;
        onChange(next);
      }
    } catch (reason) {
      if (!control.signal.aborted)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (operation.current === control) {
        operation.current = null;
        setBusy(false);
        onBusy(false);
      }
    }
  }
  return (
    <fieldset
      aria-label={t('composer.attachFile')}
      className="mb-3 rounded-lg border border-dashed border-hairline p-2"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        void upload(e.dataTransfer.files);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          isDisabled={busy}
          onPress={() => picker.current?.click()}
        >
          <Paperclip size={14} />
          {t(busy ? 'composer.attachmentUploading' : 'composer.attachFile')}
        </Button>
        {busy ? (
          <Button type="button" variant="ghost" size="sm" onPress={cancelUpload}>
            {t('composer.cancelUpload')}
          </Button>
        ) : null}
        <span className="text-micro text-muted">{t('composer.attachmentHint')}</span>
        <input
          ref={picker}
          type="file"
          multiple
          className="sr-only"
          aria-label={t('composer.attachmentFileInput')}
          accept=".pdf,.docx,.html,.htm,.txt,.md,.json,.css,.csv"
          onChange={(e) => {
            void upload(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      {ids.map((id, index) => {
        const file = files.find((item) => item.id === id);
        return (
          <div key={id} className="mt-1 flex items-center gap-2 text-caption text-muted">
            <Paperclip size={12} />
            <span className="min-w-0 flex-1 truncate" title={file?.name ?? id}>
              {file
                ? `${file.name} · ${Math.ceil(file.bytes / 1024)} KB · ${t('composer.attachmentParsed', { count: file.characters })}`
                : t('composer.attachmentMetadataPending', { count: index + 1 })}
            </span>
            {file?.preview ? (
              <details className="text-caption">
                <summary className="cursor-pointer">{t('composer.attachmentPreview')}</summary>
                <pre className="max-h-48 max-w-72 overflow-auto whitespace-pre-wrap text-micro">
                  {file.preview}
                </pre>
              </details>
            ) : null}
            <IconButton
              type="button"
              size="xs"
              aria-label={t('composer.removeAttachment', { name: file?.name ?? id })}
              onPress={() => remove(id)}
            >
              <X size={12} />
            </IconButton>
          </div>
        );
      })}
      {error || metadataError ? (
        <p role="alert" className="mt-2 text-caption text-danger">
          {error || metadataError}
        </p>
      ) : null}
      {metadataError ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onPress={() => {
            setError('');
            setReload((value) => value + 1);
          }}
        >
          {t('composer.retryAttachmentRead')}
        </Button>
      ) : null}
    </fieldset>
  );
}
