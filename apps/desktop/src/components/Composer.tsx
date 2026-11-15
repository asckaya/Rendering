import type { ElementFeedback } from '@rendering/backend/contracts';
import {
  ArrowUp,
  ChevronDown,
  Folder,
  LoaderCircle,
  MessageSquare,
  Square,
  Workflow,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { ComposerActivity } from '../types';
import { Select } from './Select';

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  activity: ComposerActivity;
  onStop: () => void;
  project: string;
  projects: string[];
  onProject: (project: string) => void;
  onNewProject: () => void;
  onWorkflow: () => void;
  home: boolean;
  workflowLabel?: string;
  children?: ReactNode;
  feedback?: readonly ElementFeedback[];
  onRemoveFeedback?: (index: number) => void;
}
export function Composer({
  value,
  onChange,
  onSend,
  activity,
  onStop,
  project,
  projects,
  onProject,
  onNewProject,
  onWorkflow,
  home,
  workflowLabel = '页面设计',
  children,
  feedback = [],
  onRemoveFeedback,
}: Props) {
  const busy = activity === 'submitting' || activity === 'running' || activity === 'stopping';
  const canSend = (value.trim().length > 0 || feedback.length > 0) && !busy && activity !== 'demo';
  return (
    <div className={`composer-wrap ${home ? 'home-composer' : ''}`}>
      <form
        className="composer-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSend) onSend();
        }}
      >
        <div className="composer">
          {feedback.length ? (
            <ul className="feedback-drafts" aria-label="本次区块修改意见">
              {feedback.map((item, index) => (
                <li
                  className="feedback-draft"
                  key={`${item.sourceRunId}/${item.file}/${item.uiId}/${index}`}
                >
                  <MessageSquare size={15} />
                  <div>
                    <strong>{item.uiId}</strong>
                    <small>
                      {item.file} · 来源 {item.sourceRunId.slice(0, 8)}
                    </small>
                    <p>{item.comment}</p>
                  </div>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`移除 ${item.uiId} 的修改意见`}
                    onClick={() => onRemoveFeedback?.(index)}
                  >
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <textarea
            readOnly={activity === 'demo'}
            id="design-input"
            rows={home ? 3 : 2}
            value={value}
            placeholder={
              activity === 'demo'
                ? '示例仅供浏览，返回真实工作区后即可开始设计。'
                : home
                  ? '描述你想设计的页面，剩下的交给我们。'
                  : busy
                    ? '设计正在进行中，你可以继续整理想法…'
                    : '继续描述想法，开始下一轮设计…'
            }
            aria-label="设计需求"
            maxLength={16000}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                if (canSend) onSend();
              }
            }}
          />
          <div className="composer-controls">
            <div className="composer-left">
              <div className="composer-project">
                <Folder size={15} />
                <Select
                  aria-label="选择项目"
                  value={project}
                  onChange={(event) =>
                    event.target.value === '__new__'
                      ? onNewProject()
                      : onProject(event.target.value)
                  }
                >
                  {Array.from(new Set(['default', ...projects, project])).map((item) => (
                    <option value={item} key={item}>
                      {item === 'default' ? '默认项目' : item}
                    </option>
                  ))}
                  <option value="__new__">新建项目…</option>
                </Select>
              </div>
              <span className="composer-divider" />
              <button
                type="button"
                className="composer-pill"
                onClick={onWorkflow}
                title="选择本次设计的协作团队"
              >
                <Workflow size={15} />
                <span>{workflowLabel}</span>
                <ChevronDown size={12} />
              </button>
            </div>
            {activity === 'running' || activity === 'stopping' || activity === 'submitting' ? (
              <button
                type="button"
                className="send-button stop-button"
                title={
                  activity === 'submitting'
                    ? '正在提交需求'
                    : activity === 'stopping'
                      ? '正在停止，等待执行结束'
                      : '停止运行 ⌘.'
                }
                aria-label={
                  activity === 'submitting'
                    ? '正在提交需求'
                    : activity === 'stopping'
                      ? '正在停止'
                      : '停止运行'
                }
                disabled={activity !== 'running'}
                onClick={onStop}
              >
                {activity === 'running' ? (
                  <Square size={14} fill="currentColor" />
                ) : (
                  <LoaderCircle size={17} className="loading-spinner" />
                )}
              </button>
            ) : (
              <button
                type="submit"
                className="send-button"
                aria-label="开始设计"
                title="开始设计 ⌘Enter"
                disabled={!canSend}
              >
                <ArrowUp size={21} strokeWidth={2.1} />
              </button>
            )}
          </div>
        </div>
      </form>
      {children}
      {home ? <p className="composer-note">多位专家，协作完成</p> : null}
    </div>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div className="error-banner" role="alert">
      <span>{message}</span>
      <button type="button" className="icon-button" aria-label="关闭提示" onClick={onClose}>
        <X size={15} />
      </button>
    </div>
  );
}
