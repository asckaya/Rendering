import { useTranslation } from 'react-i18next';
import type { useSkillAssistant } from '../useSkillAssistant';
import { Modal } from './Overlay';
import { Button } from './ui';

export function SkillAssistantDialog({
  assistant,
}: {
  assistant: ReturnType<typeof useSkillAssistant>;
}) {
  const { t } = useTranslation();
  const state = assistant.state;
  if (!state) return null;
  const pending = state.phase === 'generating' || state.phase === 'applying';
  return (
    <Modal
      title={t('skillAssistant.title')}
      onClose={assistant.close}
      className="w-[min(1080px,calc(100vw-40px))]"
    >
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <p className="whitespace-pre-wrap rounded-lg bg-background-secondary p-3 text-label">
          {state.text}
        </p>
        {state.phase === 'choose' ? (
          <>
            <p className="text-body">{t('skillAssistant.choose')}</p>
            <div className="flex flex-wrap gap-3">
              <Button variant="accent" onPress={() => void assistant.generate(state.text)}>
                {t('skillAssistant.longTerm')}
              </Button>
              <Button onPress={assistant.page}>{t('skillAssistant.pageOnly')}</Button>
            </div>
          </>
        ) : null}
        {pending ? (
          <p role="status" className="text-body">
            {t(
              state.phase === 'generating'
                ? 'skillAssistant.generating'
                : 'skillAssistant.applying',
            )}
          </p>
        ) : null}
        {state.message ? (
          <p role="alert" className="whitespace-pre-wrap text-label text-danger">
            {state.message}
          </p>
        ) : null}
        {state.proposal ? (
          <>
            <h3 className="text-section font-semibold">{state.proposal.summary}</h3>
            <p className="text-label text-muted">
              {t(
                state.phase === 'saved'
                  ? 'skillAssistant.savedHint'
                  : state.proposal.reverts
                    ? 'skillAssistant.revertHint'
                    : 'skillAssistant.reviewHint',
              )}
            </p>
            <section className="space-y-2 rounded-xl border border-border p-4">
              <h4 className="text-body font-medium">{t('skillAssistant.impact')}</h4>
              <p className="text-label text-muted">{t('skillAssistant.impactHint')}</p>
              <ul className="space-y-3 text-label">
                {state.proposal.impact.map((item) => (
                  <li key={item.skill}>
                    <strong>{item.skill}</strong> ·{' '}
                    {t(item.direct ? 'skillAssistant.direct' : 'skillAssistant.retest')}
                    {!item.direct ? (
                      <p className="text-muted">
                        {t('skillContracts.dependency')}
                        {item.path.join(' → ')}
                      </p>
                    ) : null}
                    {item.checks.length ? (
                      <p className="text-muted">
                        {t('skillAssistant.checks')}
                        {item.checks.join(' / ')}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
            {state.proposal.changes.map((change) => (
              <section key={change.name} className="space-y-3 rounded-xl border border-border p-4">
                <h4 className="text-body font-medium">{change.name}</h4>
                <p className="text-label">{change.reason}</p>
                <p className="text-label">{change.summary}</p>
                <details>
                  <summary className="cursor-pointer text-label font-medium">
                    {t('skillAssistant.details')}
                  </summary>
                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    <div>
                      <h5>{t('skillAssistant.before')}</h5>
                      <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-background-secondary p-3 text-caption">
                        {change.before}
                      </pre>
                    </div>
                    <div>
                      <h5>{t('skillAssistant.after')}</h5>
                      <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-background-secondary p-3 text-caption">
                        {change.after}
                      </pre>
                    </div>
                  </div>
                </details>
              </section>
            ))}
          </>
        ) : null}
        {state.contract ? (
          <section className="space-y-3 rounded-xl border border-border p-4">
            <h3 className="text-section font-semibold">{state.contract.summary}</h3>
            <p className="text-label">{t('skillAssistant.contractHint')}</p>
            <p role="status" className="text-body font-medium">
              {t(
                state.contract.report.canActivate
                  ? state.contract.report.affected.length
                    ? 'skillContracts.ready'
                    : 'skillContracts.noChanges'
                  : 'skillContracts.blocked',
              )}
            </p>
            {state.contract.report.blockers.length ? (
              <ul className="list-disc space-y-2 pl-5 text-label">
                {state.contract.report.blockers.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : null}
            <details>
              <summary className="cursor-pointer text-label font-medium">
                {t('skillAssistant.contractDetails')}
              </summary>
              <ul className="mt-3 space-y-3 text-label">
                {state.contract.report.affected.map((item) => (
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
            </details>
          </section>
        ) : null}
        {state.phase === 'saved' && state.contractReceipt ? (
          <p role="status" className="text-label">
            {t('skillAssistant.contractSaved')}
          </p>
        ) : null}
        {state.phase === 'saved' && state.receipt ? (
          <p role="status" className="text-label">
            {t('skillAssistant.saved', {
              names: state.receipt?.skills.map((s) => s.name).join('、'),
            })}
          </p>
        ) : null}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-hairline px-6 py-4">
        {state.phase === 'saved' && state.receipt ? (
          <Button onPress={() => void assistant.revert()}>{t('skillAssistant.revert')}</Button>
        ) : null}
        {!pending &&
        state.phase !== 'saved' &&
        state.phase !== 'choose' &&
        !state.proposal?.reverts ? (
          <Button onPress={() => void assistant.generate(state.text)}>
            {t('skillAssistant.regenerate')}
          </Button>
        ) : null}
        {assistant.canContinuePage &&
        !pending &&
        state.phase !== 'saved' &&
        state.phase !== 'choose' ? (
          <Button onPress={assistant.page}>{t('skillAssistant.pageOnly')}</Button>
        ) : null}
        {state.proposal && state.phase === 'review' ? (
          <Button variant="accent" onPress={() => void assistant.apply()}>
            {t('skillAssistant.save')}
          </Button>
        ) : null}
        {state.contract && state.phase === 'review' ? (
          <Button
            variant="accent"
            isDisabled={
              !state.contract.report.canActivate || !state.contract.report.affected.length
            }
            onPress={() => void assistant.apply()}
          >
            {t('skillAssistant.applyContract')}
          </Button>
        ) : null}
        <Button isDisabled={state.phase === 'applying'} onPress={assistant.close}>
          {t(
            state.phase === 'saved'
              ? 'skillAssistant.close'
              : pending
                ? 'skillAssistant.cancel'
                : 'skillAssistant.cancelSave',
          )}
        </Button>
      </footer>
    </Modal>
  );
}
