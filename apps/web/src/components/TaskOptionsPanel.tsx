import type { SettingsSnapshot } from '@rendering/backend/contracts';
import { taskOptionsSchema } from '@rendering/backend/contracts';
import { BookOpen, ChevronDown, LoaderCircle, Palette, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TaskOptions } from '../types';
import { InstructionEditor } from './InstructionEditor';
import { Modal } from './Overlay';
import { PathPicker } from './PathPicker';
import { Field } from './SettingsFields';
import { SettingsTabs } from './SettingsTabs';
import { SkillPicker } from './SkillPicker';
import { Button } from './ui';
import { Select } from './ui/Select';

export type TaskSection = 'design' | 'skills';
type ChoiceKey =
  | 'target'
  | 'designSystem'
  | 'template'
  | 'uiKit'
  | 'theme'
  | 'themeMode'
  | 'fontScale'
  | 'workflow';

const knownTemplates: Record<string, string> = {
  'landing-page': 'landingPage',
  dashboard: 'dashboard',
  'mobile-app': 'mobileApp',
};

const disclosure =
  'flex cursor-pointer list-none items-center justify-between gap-2 py-2 text-caption font-medium text-muted transition-colors duration-150 ease-standard hover:text-foreground [&::-webkit-details-marker]:hidden';

export function TaskOptionsPanel({
  snapshot,
  loading,
  error,
  demo = false,
  options: initialOptions,
  onChange,
  initialSection,
  onRefresh,
  onClose,
  onLibrary,
}: {
  snapshot: SettingsSnapshot | null;
  loading: boolean;
  error: string;
  /** The demo has no configuration service, so options are described instead of fetched. */
  demo?: boolean;
  options: TaskOptions;
  onChange: (value: TaskOptions) => void;
  initialSection: TaskSection;
  onRefresh: () => void;
  onClose: () => void;
  onLibrary: () => void;
}) {
  const { t } = useTranslation();
  const [section, setSection] = useState(initialSection);
  const [options, setOptions] = useState(initialOptions);
  const [validationError, setValidationError] = useState('');
  const panelId = useId();
  const sections = [
    { id: 'design' as const, label: t('task.sections.design'), icon: Palette },
    { id: 'skills' as const, label: t('task.sections.skills'), icon: BookOpen },
  ];
  function update<K extends keyof TaskOptions>(key: K, value: TaskOptions[K]) {
    setOptions((previous) => ({ ...previous, [key]: value }));
    setValidationError('');
  }
  const defaults = snapshot?.settings;
  const catalog = snapshot?.catalog;
  function updateDesignSystem(value: string) {
    const next = value || undefined;
    setOptions((previous) => {
      if (!catalog) return { ...previous, designSystem: next };
      const valid = new Set(
        catalog.skills
          .filter(
            (skill) =>
              skill.designSystems.length === 0 ||
              (next !== undefined && skill.designSystems.includes(next)),
          )
          .map((skill) => skill.name),
      );
      return {
        ...previous,
        designSystem: next,
        additionalSkills: (previous.additionalSkills ?? []).filter((name) => valid.has(name)),
      };
    });
    setValidationError('');
  }
  function choice(
    key: ChoiceKey,
    label: string,
    items: readonly { id: string; title: string; available?: boolean; reason?: string }[],
    optional = false,
  ) {
    const value = key in options ? options[key] : defaults?.[key];
    return (
      <Field label={label}>
        <Select
          value={value ?? ''}
          onChange={(value) => {
            if (key === 'target') {
              const kit = options.uiKit === undefined ? defaults?.uiKit : options.uiKit;
              setOptions((previous) => ({
                ...previous,
                target: value,
                ...(kit &&
                !catalog?.uiKits.some((item) => item.id === kit && item.targets.includes(value))
                  ? { uiKit: null }
                  : {}),
              }));
            } else if (key === 'designSystem') updateDesignSystem(value);
            else update(key, (value || null) as TaskOptions[typeof key]);
          }}
          options={[
            ...(optional ? [{ value: '', label: t('task.option.auto') }] : []),
            ...items.map((item) => ({
              value: item.id,
              label: `${item.title}${item.available === false ? t('task.option.unavailable') : ''}`,
              disabled: item.available === false,
            })),
          ]}
        />
      </Field>
    );
  }
  const target = options.target ?? defaults?.target;
  const provider =
    options.designProvider === undefined ? defaults?.designProvider : options.designProvider;
  return (
    <Modal title={t('task.title')} onClose={onClose}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          const result = taskOptionsSchema.safeParse(options);
          if (!result.success) {
            const field = result.error.issues[0].path[0];
            setSection(
              field === 'instructions' || field === 'additionalSkills' ? 'skills' : 'design',
            );
            setValidationError(
              field === 'designProvider'
                ? t('task.errors.designProvider')
                : field === 'instructions'
                  ? t('task.errors.instructions')
                  : t('task.errors.generic'),
            );
            return;
          }
          onChange(result.data);
          onClose();
        }}
      >
        <div className="grid min-h-0 flex-1 grid-cols-[176px_minmax(0,1fr)] max-[680px]:grid-cols-1 max-[680px]:grid-rows-[auto_minmax(0,1fr)]">
          <SettingsTabs
            items={sections}
            value={section}
            onChange={setSection}
            label={t('task.tabsLabel')}
            panelId={panelId}
          />
          <div
            className="@container min-h-0 overflow-y-auto px-6 py-5"
            key={section}
            role="tabpanel"
            id={panelId}
            aria-labelledby={`${panelId}-tab-${section}`}
          >
            {!catalog || !defaults ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-14 text-center">
                {loading ? (
                  <p
                    role="status"
                    className="flex items-center gap-2 text-caption leading-relaxed text-muted"
                  >
                    <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                    {t('task.loading')}
                  </p>
                ) : (
                  <>
                    <p className="max-w-72 text-caption leading-relaxed text-muted">
                      {demo ? t('task.demoUnavailable') : error || t('task.loadError')}
                    </p>
                    {demo ? null : (
                      <Button variant="outline" size="sm" onPress={onRefresh}>
                        {t('task.reload')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            ) : section === 'design' ? (
              <>
                <h3 className="text-title font-medium tracking-[-0.01em] text-foreground">
                  {t('task.design.title')}
                </h3>
                <p className="mt-1 text-caption leading-relaxed text-muted">
                  {t('task.design.description')}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-x-5 @max-[440px]:grid-cols-1">
                  {choice('target', t('task.fields.target'), catalog.targets)}
                  {choice('workflow', t('task.fields.workflow'), catalog.workflows)}
                  {choice('designSystem', t('task.fields.designSystem'), catalog.designSystems)}
                  {choice(
                    'template',
                    t('task.fields.template'),
                    catalog.templates.map((id) => ({
                      id,
                      title: knownTemplates[id] ? t(`task.templates.${knownTemplates[id]}`) : id,
                    })),
                    true,
                  )}
                  {choice('theme', t('task.fields.theme'), catalog.themes)}
                  {choice('themeMode', t('task.fields.themeMode'), [
                    { id: 'light', title: t('task.themeModes.light') },
                    { id: 'dark', title: t('task.themeModes.dark') },
                    { id: 'auto', title: t('task.themeModes.auto') },
                  ])}
                  {choice('fontScale', t('task.fields.fontScale'), [
                    { id: 'sm', title: t('task.fontScales.sm') },
                    { id: 'md', title: t('task.fontScales.md') },
                    { id: 'lg', title: t('task.fontScales.lg') },
                  ])}
                  {choice(
                    'uiKit',
                    t('task.fields.uiKit'),
                    catalog.uiKits.filter((kit) => kit.targets.includes(target ?? '')),
                    true,
                  )}
                </div>
                <details className="group mt-1 border-t border-hairline pt-1">
                  <summary className={disclosure}>
                    {t('task.advanced.summary')}
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className="shrink-0 text-muted transition-transform duration-150 ease-standard group-open:rotate-180"
                    />
                  </summary>
                  <div className="grid grid-cols-2 gap-x-5 pt-1 @max-[440px]:grid-cols-1">
                    <Field label={t('task.fields.designProvider')}>
                      <Select
                        value={provider?.id ?? ''}
                        onChange={(value) =>
                          update('designProvider', value ? { id: value, ref: '' } : null)
                        }
                        options={[
                          { value: '', label: t('task.provider.auto') },
                          ...catalog.designProviders.map((item) => ({
                            value: item.id,
                            label: item.title,
                            disabled: !item.available,
                          })),
                        ]}
                      />
                    </Field>
                  </div>
                  {provider ? (
                    <div className="grid grid-cols-2 gap-x-5 @max-[440px]:grid-cols-1">
                      <Field
                        label={
                          provider.id === 'figma'
                            ? t('task.fields.figmaRef')
                            : t('task.fields.designRef')
                        }
                      >
                        <input
                          required
                          value={provider.ref}
                          onChange={(event) => {
                            let ref = event.target.value;
                            if (
                              provider.id === 'figma' &&
                              /^https:\/\/(?:www\.)?figma\.com\/(?:file|design)\//.test(ref)
                            )
                              ref = new URL(ref).pathname.split('/')[2];
                            update('designProvider', { ...provider, ref });
                          }}
                        />
                      </Field>
                      {provider.id !== 'figma' ? (
                        <Field label={t('task.fields.baseUrl')}>
                          <input
                            type="url"
                            required
                            value={provider.baseUrl ?? ''}
                            onChange={(event) =>
                              update('designProvider', { ...provider, baseUrl: event.target.value })
                            }
                          />
                        </Field>
                      ) : null}
                    </div>
                  ) : null}
                  <Field label={t('task.fields.tokensFile')} hint={t('task.fields.tokensHint')}>
                    <PathPicker
                      kind="tokens-file"
                      value={
                        (options.designSource === undefined
                          ? defaults.designSource
                          : options.designSource
                        )?.path ?? ''
                      }
                      onChange={(path) =>
                        update('designSource', path ? { kind: 'tokens-json', path } : null)
                      }
                    />
                  </Field>
                </details>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-title font-medium tracking-[-0.01em] text-foreground">
                    {t('task.skills.title')}
                  </h3>
                  <Button
                    variant="outline"
                    size="sm"
                    icon={<BookOpen size={14} aria-hidden="true" />}
                    onPress={onLibrary}
                  >
                    {t('task.skills.manage')}
                  </Button>
                </div>
                <p className="mt-1 text-caption leading-relaxed text-muted">
                  {t('task.skills.description')}
                </p>
                <h4 className="mt-5 text-label font-medium text-foreground">
                  {t('task.skills.additional')}
                </h4>
                <div className="mt-2">
                  <SkillPicker
                    skills={catalog.skills}
                    designSystem={
                      (options.designSystem === undefined
                        ? defaults?.designSystem
                        : options.designSystem) ?? undefined
                    }
                    value={options.additionalSkills ?? []}
                    onChange={(value) => update('additionalSkills', value)}
                  />
                </div>
                <h4 className="mt-6 text-label font-medium text-foreground">
                  {t('task.skills.instructions')}
                </h4>
                <p className="mt-1 text-caption leading-relaxed text-muted">
                  {t('task.skills.instructionsDescription')}
                </p>
                <div className="mt-2">
                  <InstructionEditor
                    value={options.instructions ?? []}
                    onChange={(value) => update('instructions', value)}
                  />
                </div>
              </>
            )}
          </div>
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline px-5 py-2.5">
          <div
            aria-live="polite"
            className={
              validationError
                ? 'min-w-0 flex-1 text-caption leading-relaxed text-danger-soft-foreground'
                : 'min-w-0 flex-1 text-caption leading-relaxed text-muted'
            }
          >
            {validationError || t('task.footer.note')}
          </div>
          {Object.keys(options).length ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<RotateCcw size={14} aria-hidden="true" />}
              onPress={() => setOptions({})}
            >
              {t('task.footer.reset')}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onPress={onClose}>
            {t('task.footer.cancel')}
          </Button>
          <Button type="submit" variant="ink" size="sm" isDisabled={!snapshot}>
            {t('task.footer.apply')}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
