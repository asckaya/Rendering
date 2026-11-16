import { Checkbox, Input, TextArea } from '@heroui/react';
import type { EditableSettings, SettingsSnapshot } from '@rendering/backend/contracts';
import { Bot, ChevronDown, Plus, Trash2 } from 'lucide-react';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/utils';
import { PathPicker } from './PathPicker';
import { Field } from './SettingsFields';
import { SkillPicker } from './SkillPicker';
import { Button, IconButton } from './ui';
import { Select } from './ui/Select';

export type EditableExpert = NonNullable<EditableSettings['experts']>[number];

const disclosure =
  'flex cursor-pointer list-none items-center justify-between gap-2 py-2 text-caption font-medium text-muted transition-colors duration-150 ease-standard hover:text-foreground [&::-webkit-details-marker]:hidden';

export function ExpertSettings({
  experts,
  models,
  onChange,
  catalog,
  skillRoots,
  onSkillRoots,
  onLibrary,
  selected,
  onSelect,
  workflowUsage,
  demo,
}: {
  experts: readonly EditableExpert[];
  models: readonly { alias: string }[];
  onChange: (value: EditableExpert[]) => void;
  catalog: Pick<SettingsSnapshot['catalog'], 'skills' | 'designProviders' | 'builtinSkillRoot'>;
  skillRoots: string[];
  onSkillRoots: (roots: string[]) => void;
  onLibrary: () => void;
  selected: string;
  onSelect: (id: string) => void;
  workflowUsage: Readonly<Record<string, readonly string[]>>;
  demo: boolean;
}) {
  const { t } = useTranslation();
  const detailId = useId();
  const expert = experts.find((item) => item.id === selected) ?? experts[0];
  const usage = expert ? (workflowUsage[expert.id] ?? []) : [];
  const change = (patch: Partial<EditableExpert>) => {
    if (!expert) return;
    onChange(experts.map((item) => (item.id === expert.id ? { ...item, ...patch } : item)));
  };
  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(220px,280px)_minmax(0,1fr)] @max-[560px]:grid-cols-1 @max-[560px]:grid-rows-[auto_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col border-r border-hairline bg-background-secondary p-4 @max-[560px]:flex-row @max-[560px]:items-center @max-[560px]:gap-1 @max-[560px]:border-b @max-[560px]:border-r-0 @max-[560px]:py-2">
          <div className="flex items-center justify-between gap-2 px-2 pb-1.5 @max-[560px]:hidden">
            <span className="text-micro font-medium text-muted">{t('experts.list.title')}</span>
            <span className="text-micro tabular-nums text-muted">{experts.length}</span>
          </div>
          <nav
            className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto @max-[560px]:flex-row @max-[560px]:overflow-x-auto @max-[560px]:overflow-y-visible"
            aria-label={t('experts.list.selectLabel')}
          >
            {experts.map((item) => {
              const current = item.id === expert?.id;
              return (
                <button
                  type="button"
                  key={item.id}
                  className={cn(
                    'flex min-h-20 w-full items-center gap-3 rounded-xl border px-3 py-3 text-left',
                    'transition-[background-color,color] duration-150 ease-standard',
                    current
                      ? 'border-accent/25 bg-surface text-foreground shadow-card'
                      : 'border-transparent text-foreground/85 hover:bg-surface-secondary',
                    '@max-[560px]:w-auto @max-[560px]:shrink-0',
                  )}
                  aria-current={current ? 'true' : undefined}
                  aria-controls={detailId}
                  onClick={() => onSelect(item.id)}
                >
                  <span
                    className={cn(
                      'grid size-10 shrink-0 place-items-center rounded-xl transition-colors duration-150 ease-standard @max-[560px]:hidden',
                      current
                        ? 'bg-accent-soft text-accent-soft-foreground'
                        : 'bg-surface-secondary text-muted',
                    )}
                  >
                    <Bot size={15} strokeWidth={1.6} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-label font-medium">
                      {item.title || t('experts.list.unnamed')}
                    </strong>
                    <small className="mt-0.5 block truncate text-micro text-muted @max-[560px]:hidden">
                      {t('experts.list.meta', {
                        count: item.skills.length,
                        model: item.model || t('experts.list.defaultModel'),
                      })}
                    </small>
                  </span>
                </button>
              );
            })}
          </nav>
          <div className="mt-1.5 shrink-0 @max-[560px]:mt-0">
            <Button
              variant="soft"
              size="sm"
              className="w-full justify-center @max-[560px]:w-auto"
              icon={<Plus size={14} aria-hidden="true" />}
              onPress={() => {
                const id = `expert-${crypto.randomUUID().slice(0, 8)}`;
                onChange([
                  ...experts,
                  { id, title: t('experts.list.newTitle'), brief: '', skills: [], mcp: [] },
                ]);
                onSelect(id);
              }}
            >
              {t('experts.list.add')}
            </Button>
          </div>
        </div>
        <div className="flex min-h-0 flex-col overflow-y-auto" id={detailId}>
          {expert ? (
            <div
              key={expert.id}
              className="mx-auto flex w-full max-w-[760px] flex-col px-8 py-7 @max-[560px]:px-5"
            >
              <header className="mb-7 flex items-start gap-4 border-b border-hairline pb-6">
                <span className="grid size-12 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
                  <Bot size={18} strokeWidth={1.5} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-section font-semibold tracking-tight text-foreground">
                    {expert.title || t('experts.list.unnamed')}
                  </h3>
                  <p className="mt-0.5 text-caption leading-relaxed text-muted">
                    {t('experts.editor.subtitle')}
                  </p>
                </div>
              </header>
              <Field label={t('experts.fields.title')}>
                <Input
                  required
                  name="expert-title"
                  value={expert.title}
                  onChange={(event) => change({ title: event.target.value })}
                />
              </Field>
              <Field label={t('experts.fields.brief')} hint={t('experts.fields.briefHint')}>
                <TextArea
                  required
                  name="expert-brief"
                  rows={3}
                  className="min-h-20 resize-y"
                  value={expert.brief}
                  onChange={(event) => change({ brief: event.target.value })}
                />
              </Field>
              <div className="grid grid-cols-2 gap-x-4 @max-[420px]:grid-cols-1">
                <Field label={t('experts.fields.model')}>
                  <Select
                    name="expert-model"
                    value={expert.model ?? ''}
                    onChange={(value) => change({ model: value || undefined })}
                    options={[
                      { value: '', label: t('experts.list.defaultModel') },
                      ...models.map((model) => ({ value: model.alias, label: model.alias })),
                    ]}
                  />
                </Field>
                <Field label={t('experts.fields.thinking')}>
                  <Select<NonNullable<EditableExpert['thinkingLevel']> | ''>
                    name="expert-thinking"
                    value={expert.thinkingLevel ?? ''}
                    onChange={(value) => change({ thinkingLevel: value || undefined })}
                    options={[
                      { value: '', label: t('experts.thinking.inherit') },
                      ...(['off', 'minimal', 'low', 'medium', 'high'] as const).map((value) => ({
                        value,
                        label: t(`experts.thinking.${value}`),
                      })),
                    ]}
                  />
                </Field>
              </div>
              <section aria-labelledby={`${detailId}-skills`} className="mt-1 flex flex-col gap-1">
                <div className="flex items-center justify-between gap-3 pb-1">
                  <h4 id={`${detailId}-skills`} className="text-label font-medium text-foreground">
                    {t('experts.skills.title')}
                  </h4>
                  <button
                    type="button"
                    className="rounded-xs px-1 py-0.5 text-caption font-medium text-accent transition-colors duration-150 ease-standard hover:text-accent-hover"
                    onClick={onLibrary}
                  >
                    {t('experts.skills.manage')}
                  </button>
                </div>
                <SkillPicker
                  label={t('experts.skills.pickerLabel')}
                  skills={catalog.skills}
                  value={expert.skills}
                  onChange={(skills) => change({ skills })}
                />
              </section>
              <details className="group mt-2 border-t border-hairline pt-1">
                <summary className={disclosure}>
                  {t('experts.tools.summary')}
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className="shrink-0 text-muted transition-transform duration-150 ease-standard group-open:rotate-180"
                  />
                </summary>
                {catalog.designProviders.length ? (
                  <div className="flex flex-col gap-0.5 pb-1">
                    {catalog.designProviders.map((provider) => (
                      <Checkbox
                        key={provider.id}
                        isDisabled={
                          !provider.available && !expert.designTools?.includes(provider.id)
                        }
                        isSelected={expert.designTools?.includes(provider.id) ?? false}
                        onChange={(selected) =>
                          change({
                            designTools: selected
                              ? [...(expert.designTools ?? []), provider.id]
                              : expert.designTools?.filter((id) => id !== provider.id),
                          })
                        }
                        className="rounded-lg px-2 py-2"
                      >
                        <Checkbox.Content className="items-start gap-3">
                          <Checkbox.Control>
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <span>
                            <span className="block text-label text-foreground">
                              {provider.title}
                            </span>
                            {!provider.available ? (
                              <span className="mt-1 block text-caption text-muted">
                                {provider.unavailableReason}
                              </span>
                            ) : null}
                          </span>
                        </Checkbox.Content>
                      </Checkbox>
                    ))}
                  </div>
                ) : (
                  <p className="px-2 pb-1 text-caption leading-relaxed text-muted">
                    {demo ? t('experts.tools.demo') : t('experts.tools.none')}
                  </p>
                )}
                <p className="px-2 pt-1 text-caption leading-relaxed text-muted">
                  {expert.mcp.length
                    ? t('experts.tools.connections', { list: expert.mcp.join(', ') })
                    : t('experts.tools.connectionsNone')}
                </p>
              </details>
              <section className="mt-4 flex flex-col gap-2 border-t border-hairline pt-4">
                {usage.length ? (
                  <p
                    id={`${detailId}-usage`}
                    className="text-caption leading-relaxed text-warning-soft-foreground"
                  >
                    {t('experts.remove.usage', {
                      teams: usage.join(t('experts.remove.separator')),
                    })}
                  </p>
                ) : null}
                <Button
                  variant="danger"
                  size="sm"
                  className="self-start"
                  isDisabled={usage.length > 0}
                  aria-describedby={usage.length ? `${detailId}-usage` : undefined}
                  icon={<Trash2 size={14} aria-hidden="true" />}
                  onPress={() => {
                    const remaining = experts.filter((item) => item.id !== expert.id);
                    onChange(remaining);
                    onSelect(remaining[0]?.id ?? '');
                  }}
                >
                  {t('experts.remove.action')}
                </Button>
                <small className="text-micro leading-relaxed text-muted">
                  {t('experts.remove.note')}
                </small>
              </section>
              {!demo ? (
                <details className="group mt-2 border-t border-hairline pt-1">
                  <summary className={disclosure}>
                    {t('experts.roots.summary')}
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className="shrink-0 text-muted transition-transform duration-150 ease-standard group-open:rotate-180"
                    />
                  </summary>
                  <p className="px-2 pb-2 text-caption leading-relaxed text-muted">
                    {t('experts.roots.description')}
                  </p>
                  <ul className="flex flex-col gap-1 pb-2">
                    {skillRoots.map((root) => (
                      <li
                        key={root}
                        className="flex items-center gap-2 rounded-md bg-surface-secondary px-2.5 py-1.5"
                      >
                        <span
                          className="min-w-0 flex-1 truncate text-caption text-muted"
                          title={root}
                        >
                          {root === catalog.builtinSkillRoot ? t('experts.roots.builtin') : root}
                        </span>
                        {root !== catalog.builtinSkillRoot ? (
                          <IconButton
                            size="xs"
                            aria-label={t('experts.roots.removeLabel', { path: root })}
                            onPress={() => onSkillRoots(skillRoots.filter((item) => item !== root))}
                          >
                            <Trash2 size={13} aria-hidden="true" />
                          </IconButton>
                        ) : (
                          <small className="shrink-0 text-micro text-muted">
                            {t('experts.roots.builtinTag')}
                          </small>
                        )}
                      </li>
                    ))}
                  </ul>
                  <PathPicker
                    value=""
                    kind="skill-directory"
                    onChange={(path) => {
                      if (path && !skillRoots.includes(path)) onSkillRoots([...skillRoots, path]);
                    }}
                  />
                </details>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-16 text-center">
              <span className="grid size-11 place-items-center rounded-xl border border-hairline bg-surface-secondary text-muted">
                <Bot size={20} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <p className="max-w-72 text-caption leading-relaxed text-muted">
                {t('experts.empty')}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
