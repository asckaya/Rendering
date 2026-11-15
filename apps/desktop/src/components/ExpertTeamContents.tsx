import { Check, RotateCcw, UsersRound } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Metadata } from '../types';
import type { DemoExpertsState } from '../useDemoExperts';
import type { SettingsState } from '../useSettings';
import { type EditableExpert, ExpertSettings } from './ExpertSettings';
import '../experts.css';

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
        validation.field === 'title' ? '请填写专家名称。' : '请填写职责说明。',
      );
      input.reportValidity();
      input.focus();
    }
  }, [validation]);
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
  return (
    <>
      <div className="expert-team-toolbar">
        <div className="expert-view-switch" role="tablist" aria-label="专家团队视图">
          {(['experts', 'teams'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              id={`${panelId}-tab-${value}`}
              aria-selected={tab === value}
              aria-controls={panelId}
              tabIndex={tab === value ? 0 : -1}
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
              {value === 'experts' ? '专家' : '协作团队'}
              <span>{value === 'experts' ? experts.length : data.workflows.length}</span>
            </button>
          ))}
        </div>
        <p>{demo ? '示例编辑 · 不会修改真实设置' : '在这里配置团队成员与专业分工'}</p>
      </div>
      <form
        ref={form}
        className="expert-team-form"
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
          className="expert-team-panel"
          role="tabpanel"
          id={panelId}
          aria-labelledby={`${panelId}-tab-${tab}`}
          inert={saving}
        >
          {!catalog || (!demo && !state.draft) ? (
            <div className="pane-state">
              {state.loading ? (
                <>
                  <span className="loading-spinner" />
                  正在读取专家配置…
                </>
              ) : (
                <>
                  <p>{state.error || '专家配置尚未读取。'}</p>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void state.refresh()}
                  >
                    重新读取
                  </button>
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
            <div className="expert-team-cards">
              {data.workflows.map((team) => {
                const roles = [
                  ...new Set(
                    team.steps.flatMap((step) => step.roles ?? (step.role ? [step.role] : [])),
                  ),
                ];
                return (
                  <article className="expert-team-card" key={team.id}>
                    <UsersRound size={22} strokeWidth={1.5} aria-hidden="true" />
                    <h3>{team.title}</h3>
                    <p>{team.description}</p>
                    <div className="skill-tags">
                      {roles.map((role) => (
                        <code key={role}>
                          {experts.find((expert) => expert.id === role)?.title ?? role}
                        </code>
                      ))}
                    </div>
                    <small>
                      {team.steps.filter((step) => step.enabled).length} 个配置步骤 · {team.target}
                    </small>
                  </article>
                );
              })}
            </div>
          )}
        </div>
        <footer className="configuration-footer expert-team-footer">
          <div aria-live="polite">
            {error ? (
              <span className="form-error">{error}</span>
            ) : notice ? (
              <span className="settings-notice">
                <Check size={14} aria-hidden="true" />
                {notice}
              </span>
            ) : dirty ? (
              demo ? (
                '示例草稿尚未应用，不写入真实配置。'
              ) : (
                '修改尚未保存，关闭后保留草稿。'
              )
            ) : demo ? (
              '可体验编辑，示例草稿在本次会话保留。'
            ) : (
              '保存后用于新的设计，历史与进行中的任务不变。'
            )}
          </div>
          {error ? (
            <button
              type="button"
              className="secondary-button"
              disabled={saving || state.loading}
              onClick={() => void state.refresh(true)}
            >
              撤销并重新读取
            </button>
          ) : null}
          {dirty ? (
            <button
              type="button"
              className="secondary-button"
              disabled={saving}
              onClick={() => {
                if (demo) demoState.reset();
                else state.reset();
                setValidation(null);
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              撤销修改
            </button>
          ) : null}
          <button
            type="submit"
            className="primary-button"
            disabled={!dirty || saving || (!demo && !state.draft)}
          >
            {saving ? '保存中…' : demo ? '应用示例修改' : '保存修改'}
          </button>
        </footer>
      </form>
    </>
  );
}
