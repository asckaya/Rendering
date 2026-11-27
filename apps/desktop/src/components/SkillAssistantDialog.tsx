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
            <p className="text-label text-muted">{t('skillAssistant.reviewHint')}</p>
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
        {state.phase === 'saved' ? (
          <p role="status" className="text-label">
            {t('skillAssistant.saved', {
              names: state.receipt?.skills.map((s) => s.name).join('、'),
            })}
          </p>
        ) : null}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-hairline px-6 py-4">
        {!pending && state.phase !== 'saved' && state.phase !== 'choose' ? (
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
