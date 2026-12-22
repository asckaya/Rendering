import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from './Overlay';

export function RenameDialog({
  title,
  value,
  maxLength = 80,
  onRename,
  onClose,
}: {
  title: string;
  value: string;
  maxLength?: number;
  onRename: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  async function submit() {
    const next = name.trim();
    if (!next || busy) return;
    setBusy(true);
    setError('');
    try {
      await onRename(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      className="w-[min(420px,calc(100vw-40px))]"
      onClose={onClose}
      initialFocus={input}
    >
      <form
        className="px-5 pb-5 pt-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="entity-name" className="block text-caption font-medium text-foreground">
          {t('nav.nameLabel')}
        </label>
        <input
          ref={input}
          required
          id="entity-name"
          maxLength={maxLength}
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-describedby={error ? 'entity-error' : undefined}
          className="mt-1.5 h-10 w-full rounded-lg border border-field-border bg-field-background px-3 text-label text-foreground focus:border-field-border-focus focus:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/12"
        />
        {error ? (
          <p className="mt-1.5 text-caption text-danger" id="entity-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            className="inline-flex h-9 items-center rounded-lg border border-hairline px-3.5 text-label text-foreground transition-colors hover:bg-default"
            onClick={onClose}
          >
            {t('nav.cancel')}
          </button>
          <button
            type="submit"
            disabled={!name.trim() || busy}
            className="inline-flex h-9 items-center rounded-lg bg-foreground px-3.5 text-label font-medium text-background transition-opacity hover:opacity-88 disabled:opacity-40"
          >
            {busy ? t('nav.saving') : t('nav.save')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDeleteDialog({
  title,
  description,
  onDelete,
  onClose,
}: {
  title: string;
  description: string;
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onDelete();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  }

  return (
    <Modal
      title={title}
      className="w-[min(420px,calc(100vw-40px))]"
      onClose={busy ? () => undefined : onClose}
    >
      <div className="px-5 pb-5 pt-5">
        <p className="text-body leading-relaxed text-muted">{description}</p>
        {error ? (
          <p className="mt-3 text-caption text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancel}
            type="button"
            disabled={busy}
            className="inline-flex h-9 items-center rounded-lg border border-hairline px-3.5 text-label text-foreground transition-colors hover:bg-default disabled:opacity-40"
            onClick={onClose}
          >
            {t('nav.cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            className="inline-flex h-9 items-center rounded-lg bg-danger px-3.5 text-label font-medium text-white transition-opacity hover:opacity-88 disabled:opacity-60"
            onClick={() => void submit()}
          >
            {busy ? t('nav.deleting') : t('nav.delete')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
