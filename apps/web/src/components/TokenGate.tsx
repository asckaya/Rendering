import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setStoredToken } from '../api';
import { Button } from './ui';

/**
 * Remote deployments have no local bootstrap token: the browser presents one issued by an admin.
 * A local install never reaches this screen because `/api/session` hands out the workspace token.
 */
export function TokenGate() {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const token = value.trim();
    if (token.length === 0) {
      setError(t('gate.required'));
      return;
    }
    setBusy(true);
    const response = await fetch('/api/session', {
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => undefined);
    if (response?.ok !== true) {
      setBusy(false);
      setError(t('gate.invalid'));
      return;
    }
    setStoredToken(token);
    location.reload();
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-background px-6">
      <form className="w-full max-w-sm space-y-5" onSubmit={submit}>
        <div className="space-y-2">
          <h1 className="text-title text-foreground">{t('gate.title')}</h1>
          <p className="text-caption text-muted">{t('gate.hint')}</p>
        </div>
        <input
          className="h-11 w-full rounded-lg border border-field-border bg-field-background px-3 text-body text-foreground placeholder:text-field-placeholder focus:border-field-border-focus focus:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/12"
          placeholder={t('gate.placeholder')}
          value={value}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setValue(event.target.value);
            setError(undefined);
          }}
        />
        {error === undefined ? null : <p className="text-caption text-danger">{error}</p>}
        <Button type="submit" variant="ink" size="lg" className="w-full" isDisabled={busy}>
          {t('gate.submit')}
        </Button>
      </form>
    </main>
  );
}
