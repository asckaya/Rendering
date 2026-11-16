import { Switch } from '@heroui/react';
import { Check, Cpu, Loader2, RotateCcw, Settings2 } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type SupportedLanguage, setLanguage } from '../i18n';
import { cn } from '../lib/utils';
import type { SettingsState } from '../useSettings';
import { ModelSettings } from './ModelSettings';
import { Modal, type Theme } from './Overlay';
import { PreferenceRow } from './SettingsFields';
import { SettingsTabs } from './SettingsTabs';
import { Button, Kbd } from './ui';
import { Select } from './ui/Select';

export type SettingsSection = 'general' | 'models';

// The shell's inner column is auto-height; the settings body needs a definite height to own
// its scrolling while the header and the save footer stay put.
const dialogClass = cn(
  'h-[min(650px,calc(100dvh-48px))] w-[min(860px,calc(100vw-48px))]',
  '[&>div]:h-full [&>div]:min-h-0',
  'max-[680px]:w-[calc(100vw-24px)]',
);

const selectClass = 'w-44 shrink-0 max-[680px]:w-full';

export function SettingsPanel({
  state,
  theme,
  setTheme,
  tech,
  setTech,
  onClose,
  onSaved,
  initialSection = 'general',
}: {
  state: SettingsState;
  theme: Theme;
  setTheme: (value: Theme) => void;
  tech: boolean;
  setTech: (value: boolean) => void;
  onClose: () => void;
  onSaved: () => void;
  initialSection?: SettingsSection;
}) {
  const { t, i18n } = useTranslation();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const panelId = useId();
  const { snapshot, draft, loading, saving, error, notice, dirty } = state;
  const modelUsage: Record<string, string[]> = {};
  for (const expert of draft?.experts ?? [])
    if (expert.model) {
      modelUsage[expert.model] ??= [];
      modelUsage[expert.model].push(expert.title);
    }

  const sections = [
    { id: 'general' as const, label: t('settings.general'), icon: Settings2 },
    { id: 'models' as const, label: t('settings.models'), icon: Cpu },
  ];
  const shortcuts = [
    { label: t('settings.shortcuts.newDesign'), keys: '⌘ N' },
    { label: t('settings.shortcuts.searchTasks'), keys: '⌘ K' },
    { label: t('settings.shortcuts.toggleNavigation'), keys: '⌘ B' },
    { label: t('settings.shortcuts.openSettings'), keys: '⌘ ,' },
    { label: t('settings.shortcuts.sendRequest'), keys: '⌘ ↵' },
    { label: t('settings.shortcuts.stopRun'), keys: '⌘ .' },
  ];
  const techHintId = `${panelId}-tech-hint`;

  return (
    <Modal title={t('settings.title')} className={dialogClass} onClose={onClose}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onInvalidCapture={(event) => {
          let parent = event.target instanceof HTMLElement ? event.target.parentElement : null;
          while (parent) {
            if (parent instanceof HTMLDetailsElement) parent.open = true;
            parent = parent.parentElement;
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void state.save().then((saved) => {
            if (saved) onSaved();
          });
        }}
      >
        <div
          className={cn(
            'grid min-h-0 flex-1 grid-cols-[200px_minmax(0,1fr)]',
            'max-[680px]:grid-cols-1 max-[680px]:grid-rows-[auto_minmax(0,1fr)]',
          )}
          inert={saving}
        >
          <SettingsTabs
            items={sections}
            value={section}
            onChange={setSection}
            label={t('settings.title')}
            panelId={panelId}
          />
          <div
            className="min-h-0 min-w-0 overflow-y-auto px-7 pt-6 pb-8 max-[680px]:px-5 max-[680px]:pt-5"
            key={section}
            role="tabpanel"
            id={panelId}
            aria-labelledby={`${panelId}-tab-${section}`}
          >
            {section === 'general' ? (
              <>
                <h3 className="text-title font-semibold tracking-[-0.01em] text-foreground">
                  {t('settings.appearance')}
                </h3>
                <p className="mt-1.5 text-caption leading-relaxed text-muted">
                  {t('settings.description')}
                </p>
                <div className="mt-6 divide-y divide-hairline border-t border-hairline">
                  <PreferenceRow
                    id={`${panelId}-theme`}
                    label={t('settings.theme')}
                    hint={t('settings.themeHint')}
                  >
                    <Select<Theme>
                      id={`${panelId}-theme`}
                      aria-label={t('settings.theme')}
                      aria-describedby={`${panelId}-theme-hint`}
                      className={selectClass}
                      value={theme}
                      onChange={setTheme}
                      options={[
                        { value: 'system', label: t('settings.themeSystem') },
                        { value: 'light', label: t('settings.themeLight') },
                        { value: 'dark', label: t('settings.themeDark') },
                      ]}
                    />
                  </PreferenceRow>
                  <PreferenceRow
                    id={`${panelId}-language`}
                    label={t('settings.language')}
                    hint={t('settings.languageHint')}
                  >
                    <Select<SupportedLanguage>
                      id={`${panelId}-language`}
                      aria-label={t('settings.language')}
                      aria-describedby={`${panelId}-language-hint`}
                      className={selectClass}
                      value={i18n.language.startsWith('en') ? 'en-US' : 'zh-CN'}
                      onChange={setLanguage}
                      options={[
                        { value: 'zh-CN', label: t('settings.langZh') },
                        { value: 'en-US', label: t('settings.langEn') },
                      ]}
                    />
                  </PreferenceRow>
                  <div className="flex items-start justify-between gap-6 py-4">
                    <div className="min-w-0">
                      <label
                        htmlFor={`${panelId}-tech`}
                        className="block text-body text-foreground"
                      >
                        {t('settings.techDetail')}
                      </label>
                      <p id={techHintId} className="mt-1 text-caption leading-relaxed text-muted">
                        {t('settings.techDetailDesc')}
                      </p>
                    </div>
                    <Switch
                      id={`${panelId}-tech`}
                      aria-label={t('settings.techDetail')}
                      aria-describedby={techHintId}
                      isSelected={tech}
                      onChange={setTech}
                      size="sm"
                    >
                      <Switch.Content>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                      </Switch.Content>
                    </Switch>
                  </div>
                </div>
                <section className="mt-8" aria-labelledby={`${panelId}-shortcuts`}>
                  <h3 id={`${panelId}-shortcuts`} className="text-body font-medium text-foreground">
                    {t('settings.shortcuts.title')}
                  </h3>
                  <dl className="mt-2 flex flex-col">
                    {shortcuts.map((shortcut) => (
                      <div
                        key={shortcut.keys}
                        className="flex h-9 items-center justify-between gap-4"
                      >
                        <dt className="min-w-0 truncate text-body text-foreground/80">
                          {shortcut.label}
                        </dt>
                        <dd className="shrink-0">
                          <Kbd>{shortcut.keys}</Kbd>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              </>
            ) : loading && !snapshot ? (
              <div className="flex items-center gap-2.5 py-8 text-label text-muted">
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                {t('settings.loadingPreferences')}
              </div>
            ) : !snapshot || !draft ? (
              <div className="flex flex-col items-start gap-4 py-8">
                <p className="max-w-[46ch] text-label leading-relaxed text-danger-soft-foreground">
                  {error || t('settings.unavailable')}
                </p>
                <Button
                  size="md"
                  type="button"
                  variant="outline"
                  onClick={() => void state.refresh()}
                >
                  {t('settings.retry')}
                </Button>
              </div>
            ) : (
              <ModelSettings
                key={state.editVersion}
                models={draft.models}
                credentials={snapshot.credentials}
                designProviders={snapshot.catalog.designProviders}
                onChange={(models) => state.update('models', models)}
                onRename={state.renameModel}
                onNameEditing={state.setNameEditing}
                modelUsage={modelUsage}
                onError={state.setError}
                onCredential={state.credentialSaved}
              />
            )}
          </div>
        </div>
        <footer className="flex min-h-16 shrink-0 items-center justify-end gap-2 border-t border-hairline px-6 py-3">
          <div
            aria-live="polite"
            className="min-w-0 flex-1 pr-2 text-caption leading-relaxed line-clamp-2"
          >
            {error ? (
              <span className="text-danger-soft-foreground">{error}</span>
            ) : notice ? (
              <span className="inline-flex items-center gap-1.5 text-success-soft-foreground">
                <Check size={14} aria-hidden="true" />
                {notice}
              </span>
            ) : (
              <span className="text-muted">
                {dirty
                  ? t('settings.footer.dirty')
                  : section === 'general'
                    ? t('settings.footer.appearance')
                    : t('settings.footer.scope')}
              </span>
            )}
          </div>
          {section !== 'general' || dirty ? (
            <>
              {error ? (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  isDisabled={saving || loading}
                  onClick={() => void state.refresh(true)}
                >
                  {t('settings.footer.reload')}
                </Button>
              ) : null}
              {dirty ? (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  icon={<RotateCcw size={14} />}
                  isDisabled={saving}
                  onClick={state.reset}
                >
                  {t('settings.footer.discard')}
                </Button>
              ) : null}
              <Button type="submit" variant="ink" size="lg" isDisabled={!dirty || saving}>
                {saving ? t('settings.saving') : t('settings.save')}
              </Button>
            </>
          ) : null}
        </footer>
      </form>
    </Modal>
  );
}
