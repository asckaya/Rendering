import type { EditableSettings, SettingsSnapshot } from '@rendering/backend/contracts';
import { Bot, ChevronDown, Plus, Trash2 } from 'lucide-react';
import { useId } from 'react';
import { PathPicker } from './PathPicker';
import { Select } from './Select';
import { Field } from './SettingsFields';
import { SkillPicker } from './SkillPicker';

export type EditableExpert = NonNullable<EditableSettings['experts']>[number];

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
  const detailId = useId();
  const expert = experts.find((item) => item.id === selected) ?? experts[0];
  const usage = expert ? (workflowUsage[expert.id] ?? []) : [];
  const change = (patch: Partial<EditableExpert>) => {
    if (!expert) return;
    onChange(experts.map((item) => (item.id === expert.id ? { ...item, ...patch } : item)));
  };
  return (
    <div className="expert-manager-layout">
      <div className="expert-manager-sidebar">
        <div className="expert-manager-list-heading">
          <span>专家</span>
          <span>{experts.length}</span>
        </div>
        <nav className="expert-manager-list" aria-label="选择要编辑的专家">
          {experts.map((item) => (
            <button
              type="button"
              key={item.id}
              className={item.id === expert?.id ? 'selected' : ''}
              aria-current={item.id === expert?.id ? 'true' : undefined}
              aria-controls={detailId}
              onClick={() => onSelect(item.id)}
            >
              <span className="expert-manager-avatar">
                <Bot size={17} aria-hidden="true" />
              </span>
              <span>
                <strong>{item.title || '未命名专家'}</strong>
                <small>
                  {item.skills.length} 项技能 · {item.model || '默认模型'}
                </small>
              </span>
            </button>
          ))}
        </nav>
        <button
          type="button"
          className="secondary-button expert-add-button"
          onClick={() => {
            const id = `expert-${crypto.randomUUID().slice(0, 8)}`;
            onChange([...experts, { id, title: '新专家', brief: '', skills: [], mcp: [] }]);
            onSelect(id);
          }}
        >
          <Plus size={15} aria-hidden="true" />
          新建专家
        </button>
      </div>
      <div className="expert-manager-content" id={detailId}>
        {expert ? (
          <div key={expert.id} className="expert-editor">
            <header className="expert-editor-heading">
              <span className="expert-editor-symbol">
                <Bot size={24} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <div>
                <h3>{expert.title || '未命名专家'}</h3>
                <p>为团队分配专长、模型与技能。</p>
              </div>
            </header>
            <Field label="专家名称（必填）">
              <input
                required
                name="expert-title"
                value={expert.title}
                onChange={(event) => change({ title: event.target.value })}
              />
            </Field>
            <Field
              label="职责说明（必填）"
              hint="描述这位专家负责什么，以及完成任务时应该关注什么。"
            >
              <textarea
                required
                name="expert-brief"
                rows={3}
                value={expert.brief}
                onChange={(event) => change({ brief: event.target.value })}
              />
            </Field>
            <div className="config-grid">
              <Field label="使用模型">
                <Select
                  name="expert-model"
                  value={expert.model ?? ''}
                  onChange={(event) => change({ model: event.target.value || undefined })}
                >
                  <option value="">默认模型</option>
                  {models.map((model) => (
                    <option key={model.alias}>{model.alias}</option>
                  ))}
                </Select>
              </Field>
              <Field label="思考程度">
                <Select
                  name="expert-thinking"
                  value={expert.thinkingLevel ?? ''}
                  onChange={(event) =>
                    change({
                      thinkingLevel: (event.target.value ||
                        undefined) as EditableExpert['thinkingLevel'],
                    })
                  }
                >
                  <option value="">跟随默认</option>
                  <option value="off">关闭</option>
                  <option value="minimal">最少</option>
                  <option value="low">较低</option>
                  <option value="medium">中等</option>
                  <option value="high">较高</option>
                </Select>
              </Field>
            </div>
            <section className="expert-skills-section" aria-labelledby={`${detailId}-skills`}>
              <div className="expert-section-heading">
                <h4 id={`${detailId}-skills`}>专业技能</h4>
                <button type="button" className="text-button" onClick={onLibrary}>
                  管理技能库
                </button>
              </div>
              <SkillPicker
                label="专家技能"
                skills={catalog.skills}
                value={expert.skills}
                onChange={(skills) => change({ skills })}
              />
            </section>
            <details className="settings-advanced expert-tools">
              <summary>
                允许使用的设计工具
                <ChevronDown size={14} aria-hidden="true" />
              </summary>
              {catalog.designProviders.length ? (
                <div className="choice-list">
                  {catalog.designProviders.map((provider) => (
                    <label key={provider.id}>
                      <input
                        type="checkbox"
                        disabled={!provider.available && !expert.designTools?.includes(provider.id)}
                        checked={expert.designTools?.includes(provider.id) ?? false}
                        onChange={(event) =>
                          change({
                            designTools: event.target.checked
                              ? [...(expert.designTools ?? []), provider.id]
                              : expert.designTools?.filter((id) => id !== provider.id),
                          })
                        }
                      />
                      <span>
                        {provider.title}
                        {!provider.available ? (
                          <small> · {provider.unavailableReason}</small>
                        ) : null}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="expert-field-note">
                  {demo ? '示例不连接外部设计工具。' : '没有可配置的设计工具。'}
                </p>
              )}
              <p className="expert-field-note">
                {expert.mcp.length
                  ? `运行环境提供的连接：${expert.mcp.join('、')}`
                  : '外部连接由运行环境统一管理。'}
              </p>
            </details>
            <section className="expert-remove-section">
              {usage.length ? (
                <p id={`${detailId}-usage`} className="expert-field-note">
                  正在被「{usage.join('」「')}」使用。先调整协作流程中的分工，再移除这位专家。
                </p>
              ) : null}
              <button
                type="button"
                className="settings-remove"
                disabled={usage.length > 0}
                aria-describedby={usage.length ? `${detailId}-usage` : undefined}
                onClick={() => {
                  const remaining = experts.filter((item) => item.id !== expert.id);
                  onChange(remaining);
                  onSelect(remaining[0]?.id ?? '');
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                移除专家
              </button>
              <small>保存前可撤销所有修改。</small>
            </section>
            {!demo ? (
              <details className="settings-advanced skill-library-settings">
                <summary>
                  技能库来源
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                <p className="expert-field-note">
                  读取文件夹中的技能，保存后即可供专家与本次设计选择。
                </p>
                <ul className="skill-root-list">
                  {skillRoots.map((root) => (
                    <li key={root}>
                      <span title={root}>
                        {root === catalog.builtinSkillRoot ? 'Rendering 内置技能' : root}
                      </span>
                      {root !== catalog.builtinSkillRoot ? (
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={`移除技能目录 ${root}`}
                          onClick={() => onSkillRoots(skillRoots.filter((item) => item !== root))}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      ) : (
                        <small>内置</small>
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
          <div className="pane-state">
            <Bot size={28} aria-hidden="true" />
            <p>从一位专家开始，建立自己的协作团队。</p>
          </div>
        )}
      </div>
    </div>
  );
}
