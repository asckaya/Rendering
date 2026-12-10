import { Checkbox, Input } from '@heroui/react';
import type { EditableSettings, SettingsSnapshot } from '@rendering/backend/contracts';
import { ChevronDown, Cpu, KeyRound, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../api';
import { cn } from '../lib/utils';
import { controlClass, Field, PreferenceRow } from './SettingsFields';
import { Button } from './ui';
import { Select } from './ui/Select';

type Model = NonNullable<EditableSettings['models']>[number];

const summaryClass = cn(
  '-mx-2 flex cursor-pointer list-none items-center gap-3 rounded-lg px-2 py-3',
  'transition-colors duration-150 ease-standard hover:bg-surface-secondary',
  '[&::-webkit-details-marker]:hidden',
);

const tileClass =
  'grid size-8 shrink-0 place-items-center rounded-lg border border-hairline bg-surface-secondary text-muted';

const chevronClass =
  'shrink-0 text-muted transition-transform duration-200 ease-out group-open/model:rotate-180';

function ModelName({
  value,
  otherNames,
  onCommit,
  onEditing,
}: {
  value: string;
  otherNames: string[];
  onCommit: (value: string) => void;
  onEditing: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(value);
  const duplicate = otherNames.includes(name.trim());
  useEffect(() => () => onEditing(false), [onEditing]);
  return (
    <Field
      label={t('settings.modelPanel.name')}
      hint={duplicate ? t('settings.modelPanel.nameTaken') : undefined}
    >
      <Input
        required
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          onEditing(event.target.value !== value);
          event.currentTarget.setCustomValidity(
            otherNames.includes(event.target.value.trim())
              ? t('settings.modelPanel.nameExists')
              : '',
          );
        }}
        onBlur={(event) => {
          if (event.currentTarget.checkValidity() && name.trim()) {
            onCommit(name.trim());
            onEditing(false);
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.blur();
        }}
      />
    </Field>
  );
}

export function ModelSettings({
  models = [],
  credentials,
  designProviders,
  onChange,
  onCredential,
  onError,
  onRename,
  modelUsage,
  onNameEditing,
}: {
  models: EditableSettings['models'];
  credentials: SettingsSnapshot['credentials'];
  designProviders: SettingsSnapshot['catalog']['designProviders'];
  onChange: (models: Model[]) => void;
  onCredential: (provider: string) => void;
  onError: (error: string) => void;
  onRename: (index: number, next: string) => void;
  onNameEditing: (value: boolean) => void;
  modelUsage: Record<string, string[]>;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<number | null>(null);
  const defaultModelId = useId();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState('');
  const change = (index: number, patch: Partial<Model>) => {
    const provider = models[index].provider;
    const connection = Object.fromEntries(
      Object.entries(patch).filter(([key]) => ['baseUrl', 'api', 'providerName'].includes(key)),
    );
    onChange(
      models.map((model, position) => ({
        ...model,
        ...(model.provider === provider ? connection : {}),
        ...(position === index ? patch : {}),
      })),
    );
  };
  return (
    <>
      <h3 className="text-title font-semibold tracking-[-0.01em] text-foreground">
        {t('settings.modelPanel.title')}
      </h3>
      <p className="mt-1.5 text-caption leading-relaxed text-muted">
        {t('settings.modelPanel.description')}
      </p>
      <div className="mt-6 border-t border-hairline">
        <PreferenceRow
          id={defaultModelId}
          label={t('settings.modelPanel.default')}
          hint={t('settings.modelPanel.defaultHint')}
        >
          <Select
            id={defaultModelId}
            aria-label={t('settings.modelPanel.default')}
            aria-describedby={`${defaultModelId}-hint`}
            className="w-44 shrink-0 max-[680px]:w-full"
            value={models[0]?.alias ?? ''}
            onChange={(value) => {
              const model = models.find((item) => item.alias === value);
              if (model) onChange([model, ...models.filter((item) => item !== model)]);
              setSelected(null);
            }}
            options={models.map((model) => ({
              value: model.alias,
              label: model.alias || t('settings.modelPanel.newModel'),
            }))}
          />
        </PreferenceRow>
      </div>
      <div className="border-t border-hairline empty:hidden">
        {models.map((model, index) => (
          <details
            className="group/model border-b border-hairline"
            key={model.alias}
            open={selected === index}
            onToggle={(event) => {
              if (event.currentTarget.open) setSelected(index);
              else setSelected((current) => (current === index ? null : current));
            }}
          >
            <summary className={summaryClass}>
              <span className={tileClass}>
                <Cpu size={16} strokeWidth={1.7} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <strong className="block truncate text-label font-medium text-foreground">
                  {model.alias || t('settings.modelPanel.newModel')}
                </strong>
                <small className="mt-0.5 block truncate text-caption text-muted">
                  {model.modelId || t('settings.modelPanel.detailsMissing')}
                  {model.providerName ? ` · ${model.providerName}` : ''}
                </small>
              </span>
              {index === 0 ? (
                <span className="shrink-0 rounded-xs border border-hairline bg-surface-secondary px-1.5 py-0.5 text-micro font-medium text-muted">
                  {t('settings.modelPanel.defaultBadge')}
                </span>
              ) : null}
              <ChevronDown size={15} className={chevronClass} aria-hidden="true" />
            </summary>
            <div className="-mx-2 px-2 pb-5">
              <div className="grid grid-cols-2 gap-x-4 max-[680px]:grid-cols-1">
                <ModelName
                  value={model.alias}
                  otherNames={models
                    .filter((_, position) => position !== index)
                    .map((item) => item.alias)}
                  onCommit={(value) => onRename(index, value)}
                  onEditing={onNameEditing}
                />
                <Field label={t('settings.modelPanel.modelId')}>
                  <Input
                    required
                    value={model.modelId}
                    onChange={(event) => change(index, { modelId: event.target.value })}
                  />
                </Field>
              </div>
              <Field label={t('settings.modelPanel.baseUrl')}>
                <Input
                  type="url"
                  required
                  value={model.baseUrl}
                  onChange={(event) => change(index, { baseUrl: event.target.value })}
                />
              </Field>
              <Field label={t('settings.modelPanel.connectionName')}>
                <Input
                  value={model.providerName ?? ''}
                  onChange={(event) => change(index, { providerName: event.target.value })}
                />
              </Field>
              <details className="group/advanced mb-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md py-1.5 text-caption font-medium text-foreground/75 transition-colors duration-150 ease-standard hover:text-foreground [&::-webkit-details-marker]:hidden">
                  {t('settings.modelPanel.advanced')}
                  <ChevronDown
                    size={14}
                    className="text-muted transition-transform duration-200 ease-out group-open/advanced:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div className="mt-3 border-l border-hairline pl-4">
                  <Field label={t('settings.modelPanel.api')}>
                    <Select<Model['api']>
                      value={model.api}
                      onChange={(value) => change(index, { api: value })}
                      options={(
                        [
                          'openai-completions',
                          'openai-responses',
                          'anthropic-messages',
                          'google-generative-ai',
                        ] as const
                      ).map((value) => ({ value, label: value }))}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-x-4 max-[680px]:grid-cols-1">
                    {(['contextWindow', 'maxTokens'] as const).map((key) => (
                      <Field
                        key={key}
                        label={
                          key === 'contextWindow'
                            ? t('settings.modelPanel.contextWindow')
                            : t('settings.modelPanel.maxTokens')
                        }
                      >
                        <Input
                          type="number"
                          min={1}
                          value={model[key] ?? ''}
                          onChange={(event) =>
                            change(index, {
                              [key]: event.target.value ? Number(event.target.value) : undefined,
                            })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                  <Checkbox
                    className="mb-2 text-label"
                    isSelected={model.reasoning ?? false}
                    onChange={(value) => change(index, { reasoning: value })}
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      {t('settings.modelPanel.reasoning')}
                    </Checkbox.Content>
                  </Checkbox>
                  <Checkbox
                    className="mb-2 text-label"
                    isSelected={model.input?.includes('image') ?? false}
                    onChange={(value) =>
                      change(index, {
                        input: value ? (['text', 'image'] as const) : (['text'] as const),
                      })
                    }
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      {t('settings.modelPanel.vision')}
                    </Checkbox.Content>
                  </Checkbox>
                  <p className="-mt-1 mb-2 text-caption leading-relaxed text-muted">
                    {t('settings.modelPanel.visionHint')}
                  </p>
                </div>
              </details>
              <button
                type="button"
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md px-1.5 text-caption',
                  'transition-colors duration-150 ease-standard',
                  'enabled:text-danger-soft-foreground enabled:hover:bg-danger-soft',
                  'disabled:cursor-not-allowed disabled:text-muted',
                )}
                disabled={models.length <= 1 || !!modelUsage[model.alias]?.length}
                title={
                  modelUsage[model.alias]?.length
                    ? t('settings.modelPanel.removeInUse', {
                        names: modelUsage[model.alias].join(' / '),
                      })
                    : models.length <= 1
                      ? t('settings.modelPanel.removeOnly')
                      : t('settings.modelPanel.remove')
                }
                onClick={() => {
                  onChange(models.filter((_, position) => position !== index));
                  setSelected(null);
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                {t('settings.modelPanel.remove')}
              </button>
            </div>
          </details>
        ))}
      </div>
      <button
        type="button"
        className={cn(
          'mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg',
          'border border-dashed border-hairline-strong text-label text-muted',
          'transition-colors duration-150 ease-standard',
          'hover:border-border hover:bg-surface-secondary hover:text-foreground',
        )}
        onClick={() => {
          let number = models.length + 1;
          while (
            models.some(
              (model) => model.alias === t('settings.modelPanel.newModelNumbered', { number }),
            )
          )
            number++;
          setSelected(models.length);
          onChange([
            ...models,
            {
              alias: t('settings.modelPanel.newModelNumbered', { number }),
              provider: `provider-${crypto.randomUUID().slice(0, 8)}`,
              baseUrl: '',
              modelId: '',
              api: 'openai-completions',
            },
          ]);
        }}
      >
        <Plus size={14} aria-hidden="true" />
        {t('settings.modelPanel.add')}
      </button>
      <h4 className="mt-8 border-t border-hairline pt-6 text-body font-medium text-foreground">
        {t('settings.modelPanel.connections')}
      </h4>
      <p className="mt-1.5 text-caption leading-relaxed text-muted">
        {t('settings.modelPanel.connectionsHint')}
      </p>
      <div className="mt-3 border-t border-hairline empty:hidden">
        {credentials.map((credential) => {
          const name = credential.provider.startsWith('design:')
            ? (designProviders.find((provider) => provider.id === credential.provider.slice(7))
                ?.title ?? credential.provider)
            : models.find((model) => model.provider === credential.provider)?.providerName ||
              credential.provider;
          return (
            <details className="group/model border-b border-hairline" key={credential.provider}>
              <summary className={summaryClass}>
                <span className={tileClass}>
                  <KeyRound size={15} strokeWidth={1.7} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-label font-medium text-foreground">
                    {name}
                  </strong>
                </span>
                <span
                  className={cn(
                    'shrink-0 text-micro',
                    credential.configured ? 'text-success-soft-foreground' : 'text-muted',
                  )}
                >
                  {credential.configured
                    ? t('settings.modelPanel.keySaved')
                    : t('settings.modelPanel.keyMissing')}
                </span>
                <ChevronDown size={15} className={chevronClass} aria-hidden="true" />
              </summary>
              <div className="-mx-2 flex gap-2 px-2 pb-4 max-[680px]:flex-col">
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    credential.configured
                      ? t('settings.modelPanel.keyReplacePlaceholder')
                      : t('settings.modelPanel.keyPlaceholder')
                  }
                  aria-label={t('settings.modelPanel.keyLabel', { name })}
                  value={keys[credential.provider] ?? ''}
                  className={cn(controlClass, 'w-auto flex-1')}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    event.currentTarget.parentElement
                      ?.querySelector<HTMLButtonElement>('button')
                      ?.click();
                  }}
                  onChange={(event) =>
                    setKeys((previous) => ({
                      ...previous,
                      [credential.provider]: event.target.value,
                    }))
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  isDisabled={!keys[credential.provider] || !!saving}
                  onClick={async () => {
                    setSaving(credential.provider);
                    onError('');
                    try {
                      await request('/settings/credentials', {
                        provider: credential.provider,
                        key: keys[credential.provider],
                      });
                      setKeys((previous) => ({ ...previous, [credential.provider]: '' }));
                      onCredential(credential.provider);
                    } catch (error) {
                      onError(error instanceof Error ? error.message : String(error));
                    } finally {
                      setSaving('');
                    }
                  }}
                >
                  {saving === credential.provider
                    ? t('settings.saving')
                    : t('settings.modelPanel.keySave')}
                </Button>
              </div>
            </details>
          );
        })}
      </div>
    </>
  );
}
