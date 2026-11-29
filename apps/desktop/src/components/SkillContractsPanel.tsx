import type {
  ContractAssessment,
  ContractChangeReport,
  ContractRegistry,
} from '@rendering/backend/contracts';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../api';
import { Button } from './ui';

type Catalog = { registry: ContractRegistry; revision: string; assessments: ContractAssessment[] };

/** The service owns compatibility and activation; the screen only submits a reviewable change set. */
export function SkillContractsPanel() {
  const { t } = useTranslation();
  const inputId = useId();
  const [catalog, setCatalog] = useState<Catalog>();
  const [candidate, setCandidate] = useState('');
  const [report, setReport] = useState<ContractChangeReport>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void request<Catalog>(
      '/library/evolution/contracts',
      {},
      undefined,
      undefined,
      controller.signal,
    )
      .then((value) => {
        setCatalog(value);
        setCandidate(JSON.stringify(value.registry, null, 2));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setMessage(error instanceof Error ? error.message : String(error));
      });
    return () => controller.abort();
  }, []);
  async function evaluate() {
    setPending(true);
    setReport(undefined);
    setMessage('');
    try {
      setReport(
        await request<ContractChangeReport>('/library/evolution/contract-evaluate', {
          candidate: JSON.parse(candidate),
        }),
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  }
  async function activate() {
    if (!report) return;
    setPending(true);
    setMessage('');
    try {
      await request('/library/evolution/contract-activate', {
        id: report.id,
        revision: report.revision,
      });
      setCatalog(await request<Catalog>('/library/evolution/contracts', {}));
      setReport(undefined);
      setMessage(t('skillContracts.activated'));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="space-y-4 rounded-xl border border-border p-4" aria-busy={pending}>
      <h3 className="text-section font-semibold">{t('skillContracts.title')}</h3>
      <p className="text-label text-muted">{t('skillContracts.description')}</p>
      <p className="text-caption text-muted">{t('skillContracts.scope')}</p>
      {catalog?.assessments.map((assessment) => (
        <div
          key={`${assessment.skill}:${assessment.contract}`}
          className="rounded-lg border border-border p-3 text-label"
        >
          <strong>
            {
              catalog.registry.contracts.find(
                (c) => c.id === assessment.contract && c.version === assessment.version,
              )?.title
            }
          </strong>
          <p>
            {assessment.skill} · {t(`skillContracts.status.${assessment.status}`)} ·{' '}
            {assessment.tests.filter((test) => test.passed).length}/{assessment.tests.length}{' '}
            {t('skillContracts.scenarios')}
          </p>
          {assessment.reasons.length ? (
            <p className="text-muted">{assessment.reasons.join('；')}</p>
          ) : null}
        </div>
      ))}
      <details>
        <summary className="cursor-pointer text-label font-medium">
          {t('skillContracts.changeSet')}
        </summary>
        <label className="mt-3 block text-label" htmlFor={inputId}>
          {t('skillContracts.jsonLabel')}
        </label>
        <textarea
          id={inputId}
          className="mt-2 min-h-64 w-full resize-y rounded-lg border border-border bg-background p-3 font-mono text-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          spellCheck={false}
          value={candidate}
          disabled={pending || !catalog}
          onChange={(event) => {
            setCandidate(event.target.value);
            setReport(undefined);
            setMessage('');
          }}
        />
      </details>
      <Button isDisabled={pending || !candidate.trim()} onPress={() => void evaluate()}>
        {t('skillContracts.evaluate')}
      </Button>
      {report ? (
        <div className="space-y-3" aria-live="polite">
          <h4 className="text-label font-semibold">
            {t(report.canActivate ? 'skillContracts.ready' : 'skillContracts.blocked')}
          </h4>
          {report.blockers.length ? (
            <ul className="list-disc space-y-1 pl-5 text-label">
              {report.blockers.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : null}
          {report.affected.length ? (
            <ul className="space-y-3 text-label">
              {report.affected.map((item) => (
                <li key={item.skill}>
                  <strong>
                    {item.skill} · {t(`skillContracts.action.${item.action}`)}
                  </strong>
                  <p>
                    {t('skillContracts.dependency')}
                    {item.path.join(' → ')}
                  </p>
                  <p className="text-muted">
                    {t('skillContracts.experts')}
                    {item.experts.join(' / ') || '—'}；{t('skillContracts.workflows')}
                    {item.workflows.join(' / ') || '—'}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-label">{t('skillContracts.noChanges')}</p>
          )}
          <Button
            variant="accent"
            isDisabled={pending || !report.canActivate || !report.affected.length}
            onPress={() => void activate()}
          >
            {t('skillContracts.activate')}
          </Button>
        </div>
      ) : null}
      {pending || message ? (
        <p role="status" className="text-label">
          {pending ? t('skillContracts.pending') : message}
        </p>
      ) : null}
    </section>
  );
}
