import { Check, LoaderCircle, RotateCcw, UsersRound } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import type { Metadata } from '../types';
import type { DemoExpertsState } from '../useDemoExperts';
import type { SettingsState } from '../useSettings';
import { type EditableExpert, ExpertSettings } from './ExpertSettings';
import { Button } from './ui';

export function ExpertTeamContents({
  data,
  state,
  demo,
  demoState,
  onSaved,
  onLibrary,
}: {
  data: Metadata;
  state: SettingsState;
  demo: boolean;
  demoState: DemoExpertsState;
  onSaved: () => void;
  onLibrary: () => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'experts' | 'teams'>('experts');
  const [selected, setSelected] = useState('');
  const [validation, setValidation] = useState<{ id: string; field: 'title' | 'brief' } | null>(
    null,
  );
  const form = useRef<HTMLFormElement>(null);
  const panelId = useId();
  const demoMembers: EditableExpert[] = data.experts.map((expert) => ({
    ...expert,
    model: expert.model ?? undefined,
  }));
  const catalog = demo
    ? { skills: data.skills, designProviders: [], builtinSkillRoot: '' }
    : state.snapshot?.catalog;
  const experts = demo
    ? (demoState.draft ?? demoState.baseline ?? demoMembers)
    : (state.draft?.experts ?? []);
  const dirty = demo
    ? JSON.stringify(experts) !== JSON.stringify(demoState.baseline ?? demoMembers)
    : state.dirty;
  const saving = !demo && state.saving;
  const error = demo ? '' : state.error;
  const notice = demo ? demoState.notice : state.notice;
  const usage: Record<string, string[]> = {};
  const references = demo
    ? data.workflows.flatMap((workflow) =>
        [
          ...new Set(
            workflow.steps.flatMap((step) => [
              ...(step.role ? [step.role] : []),
              ...(step.roles ?? []),
            ]),
          ),
        ].map((expertId) => ({ expertId, workflowTitle: workflow.title })),
      )
    : (state.snapshot?.catalog.expertReferences ?? []);
  for (const reference of references) {
    usage[reference.expertId] ??= [];
    usage[reference.expertId].push(reference.workflowTitle);
  }
  useEffect(() => {
    if (!validation) return;
    const input = form.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[name="expert-${validation.field}"]`,
    );
    if (input) {
      input.setCustomValidity(
        validation.field === 'title'
          ? t('experts.validation.title')
          : t('experts.validation.brief'),
      );
      input.reportValidity();
      input.focus();
    }
  }, [validation, t]);
  function change(value: EditableExpert[]) {
    if (demo) {
      demoState.update(value);
    } else state.update('experts', value);
  }
  async function save() {
    const invalid = experts.find((expert) => !expert.title.trim() || !expert.brief.trim());
    if (invalid) {
      setTab('experts');
      setSelected(invalid.id);
      setValidation({ id: invalid.id, field: !invalid.title.trim() ? 'title' : 'brief' });
      return;
    }
    if (!form.current?.reportValidity()) return;
    if (demo) {
      demoState.apply(experts);
    } else if (await state.save()) onSaved();
  }
  const footerMessage = dirty
    ? demo
      ? t('experts.footer.dirtyDemo')
      : t('experts.footer.dirty')
    : demo
      ? t('experts.footer.demoIdle')
      : t('experts.footer.idle');

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-3">
        <div
          className="inline-flex items-center gap-0.5 rounded-lg border border-hairline bg-surface-secondary p-0.5"
          role="tablist"
          aria-label={t('experts.viewLabel')}
        >
          {(['experts', 'teams'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              id={`${panelId}-tab-${value}`}
              aria-selected={tab === value}
              aria-controls={panelId}
              tabIndex={tab === value ? 0 : -1}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-caption font-medium',
                'transition-[background-color,color,box-shadow] duration-150 ease-standard',
                tab === value
                  ? 'bg-surface text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
                  : 'text-muted hover:text-foreground',
              )}
              onClick={() => setTab(value)}
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                event.preventDefault();
                const next =
                  event.key === 'Home'
                    ? 'experts'
                    : event.key === 'End'
                      ? 'teams'
                      : tab === 'experts'
                        ? 'teams'
                        : 'experts';
                setTab(next);
                document.getElementById(`${panelId}-tab-${next}`)?.focus();
              }}
            >
              {value === 'experts' ? t('experts.views.experts') : t('experts.views.teams')}
              <span className="text-micro tabular-nums text-muted">
                {value === 'experts' ? experts.length : data.workflows.length}
              </span>
            </button>
          ))}
        </div>
        <p className="min-w-0 truncate text-caption text-muted">
          {demo ? t('experts.demoHint') : t('experts.hint')}
        </p>
      </div>
      <form
        ref={form}
        className="flex min-h-0 flex-1 flex-col"
        noValidate
        onInputCapture={(event) => {
          if (
            event.target instanceof HTMLInputElement ||
            event.target instanceof HTMLTextAreaElement
          )
            event.target.setCustomValidity('');
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving) void save();
        }}
      >
        <div
          className="flex min-h-0 flex-1 flex-col"
          role="tabpanel"
          id={panelId}
          aria-labelledby={`${panelId}-tab-${tab}`}
          inert={saving}
        >
          {!catalog || (!demo && !state.draft) ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-16 text-center">
              {state.loading ? (
                <p
                  role="status"
                  className="flex items-center gap-2 text-caption leading-relaxed text-muted"
                >
                  <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                  {t('experts.loading')}
                </p>
              ) : (
                <>
                  <p className="max-w-72 text-caption leading-relaxed text-muted">
                    {state.error || t('experts.loadError')}
                  </p>
                  <Button variant="outline" size="sm" onPress={() => void state.refresh()}>
                    {t('experts.reload')}
                  </Button>
                </>
              )}
            </div>
          ) : tab === 'experts' ? (
            <ExpertSettings
              key={demo ? 'demo' : state.editVersion}
              experts={experts}
              models={
                demo
                  ? [
                      ...new Set(
                        demoMembers.flatMap((expert) => (expert.model ? [expert.model] : [])),
                      ),
                    ].map((alias) => ({ alias }))
                  : (state.draft?.models ?? [])
              }
              catalog={catalog}
              onChange={change}
              skillRoots={demo ? [] : (state.draft?.skillRoots ?? [])}
              onSkillRoots={(roots) => state.update('skillRoots', roots)}
              onLibrary={onLibrary}
              selected={selected}
              onSelect={(id) => {
                setSelected(id);
                setValidation(null);
              }}
              workflowUsage={usage}
              demo={demo}
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
              {data.workflows.length ? (
                <ul className="flex flex-col">
                  {data.workflows.map((team) => {
                    const roles = [
                      ...new Set(
                        team.steps.flatMap((step) => step.roles ?? (step.role ? [step.role] : [])),
                      ),
                    ];
                    return (
                      <li key={team.id} className="border-b border-hairline last:border-b-0">
                        <article className="flex items-start gap-3 rounded-lg px-2 py-3 transition-colors duration-150 ease-standard hover:bg-surface-secondary">
                          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-surface-secondary text-muted">
                            <UsersRound size={16} strokeWidth={1.6} aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <h3 className="text-label font-medium text-foreground">{team.title}</h3>
                            <p className="mt-1 text-caption leading-relaxed text-muted">
                              {team.description}
                            </p>
                            {roles.length ? (
                              <div className="mt-2 flex flex-wrap items-center gap-1">
                                {roles.map((role) => (
                                  <code
                                    key={role}
                                    className="rounded-xs border border-hairline px-1.5 py-0.5 text-micro text-muted"
                                  >
                                    {experts.find((expert) => expert.id === role)?.title ?? role}
                                  </code>
                                ))}
                              </div>
                            ) : null}
                            <small className="mt-2 block text-micro text-muted">
                              {t('experts.teams.meta', {
                                count: team.steps.filter((step) => step.enabled).length,
                                target: team.target,
                              })}
                            </small>
                          </div>
                        </article>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="px-2 py-10 text-center text-caption leading-relaxed text-muted">
                  {t('experts.teams.empty')}
                </p>
              )}
            </div>
          )}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline px-5 py-2.5">
          <div
            aria-live="polite"
            className={cn(
              'min-w-0 flex-1 text-caption leading-relaxed',
              error ? 'text-danger-soft-foreground' : 'text-muted',
            )}
          >
            {error ? (
              error
            ) : notice ? (
              <span className="inline-flex items-center gap-1.5 text-success-soft-foreground">
                <Check size={13} aria-hidden="true" />
                {notice}
              </span>
            ) : (
              footerMessage
            )}
          </div>
          {error ? (
            <Button
              variant="outline"
              size="sm"
              isDisabled={saving || state.loading}
              onPress={() => void state.refresh(true)}
            >
              {t('experts.footer.discardAndReload')}
            </Button>
          ) : null}
          {dirty ? (
            <Button
              variant="ghost"
              size="sm"
              isDisabled={saving}
              icon={<RotateCcw size={14} aria-hidden="true" />}
              onPress={() => {
                if (demo) demoState.reset();
                else state.reset();
                setValidation(null);
              }}
            >
              {t('experts.footer.reset')}
            </Button>
          ) : null}
          <Button
            type="submit"
            variant="ink"
            size="sm"
            isDisabled={!dirty || saving || (!demo && !state.draft)}
          >
            {saving
              ? t('experts.footer.saving')
              : demo
                ? t('experts.footer.saveDemo')
                : t('experts.footer.save')}
          </Button>
        </footer>
      </form>
    </div>
  );
}
