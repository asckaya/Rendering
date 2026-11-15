import type { SettingsSnapshot } from '@rendering/backend/contracts';
import { taskOptionsSchema } from '@rendering/backend/contracts';
import { BookOpen, ChevronDown, Palette, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import type { TaskOptions } from '../types';
import { InstructionEditor } from './InstructionEditor';
import { Modal } from './Overlay';
import { PathPicker } from './PathPicker';
import { Select } from './Select';
import { Field } from './SettingsFields';
import { SettingsTabs } from './SettingsTabs';
import { SkillPicker } from './SkillPicker';

export type TaskSection = 'design' | 'skills';
const sections = [
  { id: 'design', label: '设计与交付', icon: Palette },
  { id: 'skills', label: '技能与规则', icon: BookOpen },
] as const;
type ChoiceKey =
  | 'target'
  | 'designSystem'
  | 'template'
  | 'uiKit'
  | 'theme'
  | 'themeMode'
  | 'fontScale'
  | 'workflow'
  | 'orchestrator';

export function TaskOptionsPanel({
  snapshot,
  loading,
  error,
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
  options: TaskOptions;
  onChange: (value: TaskOptions) => void;
  initialSection: TaskSection;
  onRefresh: () => void;
  onClose: () => void;
  onLibrary: () => void;
}) {
  const [section, setSection] = useState(initialSection);
  const [options, setOptions] = useState(initialOptions);
  const [validationError, setValidationError] = useState('');
  const panelId = useId();
  function update<K extends keyof TaskOptions>(key: K, value: TaskOptions[K]) {
    setOptions((previous) => ({ ...previous, [key]: value }));
    setValidationError('');
  }
  const defaults = snapshot?.settings;
  const catalog = snapshot?.catalog;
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
          onChange={(event) => {
            const value = event.target.value;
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
            } else update(key, (value || null) as TaskOptions[typeof key]);
          }}
        >
          {optional ? <option value="">自动选择</option> : null}
          {items.map((item) => (
            <option
              key={item.id}
              value={item.id}
              disabled={item.available === false}
              title={item.reason}
            >
              {item.title}
              {item.available === false ? '（暂不可用）' : ''}
            </option>
          ))}
        </Select>
      </Field>
    );
  }
  const target = options.target ?? defaults?.target;
  const provider =
    options.designProvider === undefined ? defaults?.designProvider : options.designProvider;
  return (
    <Modal title="本次设计" className="configuration-modal task-options-modal" onClose={onClose}>
      <form
        className="settings-form"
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
                ? '请填写完整的设计参考信息，或取消外部设计参考。'
                : field === 'instructions'
                  ? '请补全空白的设计要求，或移除这一项。'
                  : '请检查本次设计选项是否填写完整。',
            );
            return;
          }
          onChange(result.data);
          onClose();
        }}
      >
        <div className="configuration-layout">
          <SettingsTabs
            items={sections}
            value={section}
            onChange={setSection}
            label="任务选项"
            panelId={panelId}
          />
          <div
            className="configuration-content"
            key={section}
            role="tabpanel"
            id={panelId}
            aria-labelledby={`${panelId}-tab-${section}`}
          >
            {!catalog || !defaults ? (
              <div className="pane-state">
                {loading ? (
                  <>
                    <span className="loading-spinner" />
                    正在读取可用选项…
                  </>
                ) : (
                  <>
                    <p>{error || '请重新读取任务选项。'}</p>
                    <button type="button" className="secondary-button" onClick={onRefresh}>
                      重新读取
                    </button>
                  </>
                )}
              </div>
            ) : section === 'design' ? (
              <>
                <h3>设计与交付</h3>
                <p className="config-description">为这一次设计选择表达方式与交付形式。</p>
                <div className="config-grid">
                  {choice('target', '交付形式', catalog.targets)}
                  {choice('workflow', '协作团队', catalog.workflows)}
                  {choice(
                    'designSystem',
                    '品牌与设计系统',
                    catalog.designSystems.map((id) => ({
                      id,
                      title: id === 'eastern' ? '东方航空' : id,
                    })),
                  )}
                  {choice(
                    'template',
                    '起始模板',
                    catalog.templates.map((id) => ({
                      id,
                      title:
                        (
                          {
                            'landing-page': '品牌与产品首页',
                            dashboard: '管理工作台',
                            'mobile-app': '移动应用',
                          } as Record<string, string>
                        )[id] ?? id,
                    })),
                    true,
                  )}
                  {choice('theme', '配色方案', catalog.themes)}
                  {choice('themeMode', '页面外观', [
                    { id: 'light', title: '浅色' },
                    { id: 'dark', title: '深色' },
                    { id: 'auto', title: '跟随系统' },
                  ])}
                  {choice('fontScale', '页面字号', [
                    { id: 'sm', title: '紧凑' },
                    { id: 'md', title: '标准' },
                    { id: 'lg', title: '大字' },
                  ])}
                  {choice(
                    'uiKit',
                    '组件库',
                    catalog.uiKits.filter((kit) => kit.targets.includes(target ?? '')),
                    true,
                  )}
                </div>
                <details className="settings-advanced">
                  <summary>
                    设计参考与高级选项
                    <ChevronDown size={14} />
                  </summary>
                  {choice('orchestrator', '协作方式', [
                    { id: 'parallel', title: '并行协作' },
                    { id: 'sequential', title: '依次执行' },
                    { id: 'delegate', title: '委派子代理' },
                  ])}
                  <Field label="设计参考来源">
                    <Select
                      value={provider?.id ?? ''}
                      onChange={(event) =>
                        update(
                          'designProvider',
                          event.target.value ? { id: event.target.value, ref: '' } : null,
                        )
                      }
                    >
                      <option value="">由专家根据需求设计</option>
                      {catalog.designProviders.map((item) => (
                        <option
                          key={item.id}
                          value={item.id}
                          disabled={!item.available}
                          title={item.unavailableReason}
                        >
                          {item.title}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {provider ? (
                    <>
                      <Field
                        label={provider.id === 'figma' ? 'Figma 文件链接或标识' : '设计文件标识'}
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
                        <Field label="设计服务地址">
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
                    </>
                  ) : null}
                  <Field label="导入设计规范文件" hint="可选，使用本机的设计 Token JSON 文件。">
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
                <h3>技能与规则</h3>
                <button
                  type="button"
                  className="secondary-button library-manage-button"
                  onClick={onLibrary}
                >
                  发现与管理技能
                  <BookOpen size={14} />
                </button>
                <p className="config-description">
                  专家保留各自的基础技能，你可以为这次任务补充专长与要求。
                </p>
                <h4 className="settings-field-heading">补充技能</h4>
                <SkillPicker
                  skills={catalog.skills}
                  value={options.additionalSkills ?? []}
                  onChange={(value) => update('additionalSkills', value)}
                />
                <h4 className="config-subheading">补充要求</h4>
                <p className="config-description">这些要求会随需求一起交给本次协作团队。</p>
                <InstructionEditor
                  value={options.instructions ?? []}
                  onChange={(value) => update('instructions', value)}
                />
              </>
            )}
          </div>
        </div>
        <footer className="configuration-footer">
          <div aria-live="polite">
            {validationError ? (
              <span className="form-error">{validationError}</span>
            ) : (
              '仅用于本次发送，不修改全局偏好。'
            )}
          </div>
          {Object.keys(options).length ? (
            <button type="button" className="secondary-button" onClick={() => setOptions({})}>
              <RotateCcw size={14} />
              恢复默认
            </button>
          ) : null}
          <button type="button" className="secondary-button" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="primary-button" disabled={!snapshot}>
            应用选项
          </button>
        </footer>
      </form>
    </Modal>
  );
}
