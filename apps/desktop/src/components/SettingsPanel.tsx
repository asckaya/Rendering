import { Check, Cpu, RotateCcw, Settings2 } from 'lucide-react';
import { useId, useState } from 'react';
import type { SettingsState } from '../useSettings';
import { KeyboardShortcut } from './KeyboardShortcut';
import { ModelSettings } from './ModelSettings';
import { Modal, type Theme } from './Overlay';
import { Select } from './Select';
import { SettingsTabs } from './SettingsTabs';

const sections = [
  { id: 'general', label: '常规', icon: Settings2 },
  { id: 'models', label: '模型与连接', icon: Cpu },
] as const;
export type SettingsSection = (typeof sections)[number]['id'];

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
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const panelId = useId();
  const { snapshot, draft, loading, saving, error, notice, dirty } = state;
  const modelUsage: Record<string, string[]> = {};
  for (const expert of draft?.experts ?? [])
    if (expert.model) {
      modelUsage[expert.model] ??= [];
      modelUsage[expert.model].push(expert.title);
    }
  return (
    <Modal title="设置" className="configuration-modal" onClose={onClose}>
      <form
        className="settings-form"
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
        <div className="configuration-layout" inert={saving}>
          <SettingsTabs
            items={sections}
            value={section}
            onChange={setSection}
            label="设置分类"
            panelId={panelId}
          />
          <div
            className="configuration-content"
            key={section}
            role="tabpanel"
            id={panelId}
            aria-labelledby={`${panelId}-tab-${section}`}
          >
            {section === 'general' ? (
              <>
                <h3>外观与体验</h3>
                <p className="config-description">让 Rendering 适合你的工作习惯。</p>
                <label className="preference-row" htmlFor={`${panelId}-appearance`}>
                  <span>
                    外观<small>选择浅色、深色或跟随系统</small>
                  </span>
                  <Select
                    id={`${panelId}-appearance`}
                    value={theme}
                    onChange={(event) => setTheme(event.target.value as Theme)}
                  >
                    <option value="system">跟随系统</option>
                    <option value="light">浅色</option>
                    <option value="dark">深色</option>
                  </Select>
                </label>
                <label className="setting-row">
                  <span>
                    显示详细过程<small>在协作记录中展示工具调用与缓存信息。</small>
                  </span>
                  <input
                    type="checkbox"
                    className="switch"
                    checked={tech}
                    onChange={(event) => setTech(event.target.checked)}
                  />
                </label>
                <section className="settings-shortcuts" aria-label="快捷键">
                  <h3>快捷键</h3>
                  {[
                    ['新建设计', '⌘ N'],
                    ['搜索任务', '⌘ K'],
                    ['切换导航', '⌘ B'],
                    ['打开设置', '⌘ ,'],
                    ['发送需求', '⌘ ↵'],
                    ['停止运行', '⌘ .'],
                  ].map(([label, key]) => (
                    <div key={key}>
                      <span>{label}</span>
                      <KeyboardShortcut>{key}</KeyboardShortcut>
                    </div>
                  ))}
                </section>
              </>
            ) : loading && !snapshot ? (
              <div className="pane-state">
                <span className="loading-spinner" />
                正在读取偏好…
              </div>
            ) : !snapshot || !draft ? (
              <div className="pane-state">
                <p>{error}</p>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void state.refresh()}
                >
                  重新读取
                </button>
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
        <footer className="configuration-footer">
          <div aria-live="polite">
            {error ? (
              <span className="form-error">{error}</span>
            ) : notice ? (
              <span className="settings-notice">
                <Check size={14} />
                {notice}
              </span>
            ) : dirty ? (
              '修改尚未保存，关闭窗口会保留草稿。'
            ) : section === 'general' ? (
              '外观与显示偏好自动保存'
            ) : (
              '用于今后新建的设计，进行中的任务不受影响。'
            )}
          </div>
          {section !== 'general' || dirty ? (
            <>
              {error ? (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={saving || loading}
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
                  onClick={state.reset}
                >
                  <RotateCcw size={14} />
                  撤销修改
                </button>
              ) : null}
              <button type="submit" className="primary-button" disabled={!dirty || saving}>
                {saving ? '保存中…' : '保存修改'}
              </button>
            </>
          ) : null}
        </footer>
      </form>
    </Modal>
  );
}
