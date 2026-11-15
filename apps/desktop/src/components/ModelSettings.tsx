import type { EditableSettings, SettingsSnapshot } from '@rendering/backend/contracts';
import { ChevronDown, Cpu, KeyRound, Plus, Trash2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { request } from '../api';
import { Select } from './Select';
import { Field } from './SettingsFields';

type Model = NonNullable<EditableSettings['models']>[number];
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
  const [name, setName] = useState(value);
  const duplicate = otherNames.includes(name.trim());
  useEffect(() => () => onEditing(false), [onEditing]);
  return (
    <Field label="模型名称" hint={duplicate ? '这个名称已被其他模型使用' : undefined}>
      <input
        required
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          onEditing(event.target.value !== value);
          event.currentTarget.setCustomValidity(
            otherNames.includes(event.target.value.trim()) ? '这个模型名称已存在' : '',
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
      <h3>模型</h3>
      <p className="config-description">选择默认模型，也可以为每位专家单独指定。</p>
      <label className="preference-row" htmlFor={defaultModelId}>
        <span>
          默认模型<small>用于未单独指定模型的专家</small>
        </span>
        <Select
          id={defaultModelId}
          value={models[0]?.alias ?? ''}
          onChange={(event) => {
            const model = models.find((item) => item.alias === event.target.value);
            if (model) onChange([model, ...models.filter((item) => item !== model)]);
            setSelected(null);
          }}
        >
          {models.map((model, index) => (
            <option key={index} value={model.alias}>
              {model.alias || '新模型'}
            </option>
          ))}
        </Select>
      </label>
      <div className="settings-item-list">
        {models.map((model, index) => (
          <details
            className="settings-item"
            key={model.alias}
            open={selected === index}
            onToggle={(event) => {
              if (event.currentTarget.open) setSelected(index);
              else setSelected((current) => (current === index ? null : current));
            }}
          >
            <summary>
              <span className="settings-item-icon">
                <Cpu size={17} />
              </span>
              <span className="settings-item-title">
                <strong>{model.alias || '新模型'}</strong>
                <small>
                  {model.modelId || '填写模型信息'}
                  {model.providerName ? ` · ${model.providerName}` : ''}
                </small>
              </span>
              {index === 0 ? <span className="settings-default-label">默认</span> : null}
              <ChevronDown size={15} />
            </summary>
            <div className="settings-item-body">
              <div className="config-grid">
                <ModelName
                  value={model.alias}
                  otherNames={models
                    .filter((_, position) => position !== index)
                    .map((item) => item.alias)}
                  onCommit={(value) => onRename(index, value)}
                  onEditing={onNameEditing}
                />
                <Field label="模型 ID">
                  <input
                    required
                    value={model.modelId}
                    onChange={(event) => change(index, { modelId: event.target.value })}
                  />
                </Field>
              </div>
              <Field label="API 地址">
                <input
                  type="url"
                  required
                  value={model.baseUrl}
                  onChange={(event) => change(index, { baseUrl: event.target.value })}
                />
              </Field>
              <div className="config-grid">
                <Field label="连接名称">
                  <input
                    value={model.providerName ?? ''}
                    onChange={(event) => change(index, { providerName: event.target.value })}
                  />
                </Field>
              </div>
              <details className="settings-advanced">
                <summary>
                  高级参数
                  <ChevronDown size={13} />
                </summary>
                <Field label="API 协议">
                  <Select
                    value={model.api}
                    onChange={(event) => change(index, { api: event.target.value as Model['api'] })}
                  >
                    {[
                      'openai-completions',
                      'openai-responses',
                      'anthropic-messages',
                      'google-generative-ai',
                    ].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </Select>
                </Field>
                <div className="config-grid">
                  {(['contextWindow', 'maxTokens'] as const).map((key) => (
                    <Field
                      key={key}
                      label={key === 'contextWindow' ? '上下文窗口' : '最大输出 Token'}
                    >
                      <input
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
                <label className="config-check">
                  <input
                    type="checkbox"
                    checked={model.reasoning ?? false}
                    onChange={(event) => change(index, { reasoning: event.target.checked })}
                  />
                  支持推理
                </label>
              </details>
              <button
                type="button"
                className="settings-remove"
                disabled={models.length <= 1 || !!modelUsage[model.alias]?.length}
                title={
                  modelUsage[model.alias]?.length
                    ? `先为 ${modelUsage[model.alias].join('、')} 选择其他模型`
                    : models.length <= 1
                      ? '需要保留一个可用模型'
                      : '移除此模型'
                }
                onClick={() => {
                  onChange(models.filter((_, position) => position !== index));
                  setSelected(null);
                }}
              >
                <Trash2 size={13} />
                移除模型
              </button>
            </div>
          </details>
        ))}
      </div>
      <button
        type="button"
        className="settings-add"
        onClick={() => {
          let number = models.length + 1;
          while (models.some((model) => model.alias === `新模型 ${number}`)) number++;
          setSelected(models.length);
          onChange([
            ...models,
            {
              alias: `新模型 ${number}`,
              provider: `provider-${crypto.randomUUID().slice(0, 8)}`,
              baseUrl: '',
              modelId: '',
              api: 'openai-completions',
            },
          ]);
        }}
      >
        <Plus size={15} />
        添加模型
      </button>
      <h3 className="config-subheading">连接与密钥</h3>
      <p className="config-description">密钥仅保存在设备上，已有密钥不会显示。</p>
      <div className="settings-item-list">
        {credentials.map((credential) => {
          const name = credential.provider.startsWith('design:')
            ? (designProviders.find((provider) => provider.id === credential.provider.slice(7))
                ?.title ?? credential.provider)
            : models.find((model) => model.provider === credential.provider)?.providerName ||
              credential.provider;
          return (
            <details className="settings-item credential-item" key={credential.provider}>
              <summary>
                <span className="settings-item-icon">
                  <KeyRound size={16} />
                </span>
                <span className="settings-item-title">
                  <strong>{name}</strong>
                </span>
                <span className="credential-status">
                  {credential.configured ? '密钥已保存' : '未添加密钥'}
                </span>
                <ChevronDown size={15} />
              </summary>
              <div className="credential-form">
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={credential.configured ? '输入新密钥以替换' : '输入 API 密钥'}
                  aria-label={`${name} API 密钥`}
                  value={keys[credential.provider] ?? ''}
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
                <button
                  type="button"
                  className="secondary-button"
                  disabled={!keys[credential.provider] || !!saving}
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
                  {saving === credential.provider ? '保存中…' : '保存密钥'}
                </button>
              </div>
            </details>
          );
        })}
      </div>
    </>
  );
}
