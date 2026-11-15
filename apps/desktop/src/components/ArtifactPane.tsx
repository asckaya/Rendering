import type { ElementFeedback } from '@rendering/backend/contracts';
import { isPreviewFeedbackMessage, withFeedbackBridge } from '@rendering/backend/preview-feedback';
import '../feedback.css';
import {
  ArrowDownToLine,
  Check,
  Code2,
  Copy,
  FileCode2,
  FileJson2,
  FileText,
  Maximize2,
  MessageSquare,
  Monitor,
  RefreshCw,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { download, type RunView } from '../types';
import { type ArtifactsState, demoContents } from '../useArtifacts';
import { FeedbackComment, type FeedbackTarget } from './FeedbackComment';

const labels: Record<string, string> = {
  'page.html': '页面',
  'tokens.json': '规范',
  'report.md': '检查',
  'conflicts.md': '分歧',
  'design.json': '设计源',
};
function fileIcon(name: string) {
  return name.endsWith('.html') ? FileCode2 : name.endsWith('.json') ? FileJson2 : FileText;
}

function JsonValue({ value, name }: { value: unknown; name?: string }) {
  if (value !== null && typeof value === 'object') {
    return (
      <section className="json-section">
        {name ? <h3>{name}</h3> : null}
        <div>
          {Object.entries(value).map(([key, item]) => (
            <JsonValue key={key} name={key} value={item} />
          ))}
        </div>
      </section>
    );
  }
  const text = String(value);
  const color = typeof value === 'string' && /^#[\da-f]{3,8}$/i.test(value);
  return (
    <div className="json-value">
      <span>{name}</span>
      <code>
        {color ? <i className="color-swatch" style={{ backgroundColor: text }} /> : null}
        {text}
      </code>
    </div>
  );
}
function JsonDocument({ content }: { content: string }) {
  try {
    return (
      <div className="json-document">
        <JsonValue value={JSON.parse(content)} />
      </div>
    );
  } catch (error) {
    return (
      <div className="document-error">
        JSON 文件格式错误：{error instanceof Error ? error.message : String(error)}
      </div>
    );
  }
}
function MarkdownDocument({ content }: { content: string }) {
  const lines = content.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.startsWith('|') && /^\|\s*:?-+/.test(lines[i + 1] ?? '')) {
      const cells = (row: string) =>
        row
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((cell) => cell.trim());
      const headings = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].startsWith('|')) {
        rows.push(cells(lines[i]));
        i++;
      }
      i--;
      blocks.push(
        <div className="markdown-table" key={i}>
          <table>
            <thead>
              <tr>
                {headings.map((heading, n) => (
                  <th key={n}>{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, n) => (
                <tr
                  key={n}
                  className={
                    row[0] === 'FAIL' ? 'finding-fail' : row[0] === 'WARN' ? 'finding-warn' : ''
                  }
                >
                  {row.map((cell, c) => (
                    <td key={c}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (line.startsWith('# ')) blocks.push(<h2 key={i}>{line.slice(2)}</h2>);
    else if (line.startsWith('## ')) blocks.push(<h3 key={i}>{line.slice(3)}</h3>);
    else if (line.startsWith('### ')) blocks.push(<h4 key={i}>{line.slice(4)}</h4>);
    else if (/^- /.test(line))
      blocks.push(
        <p className="markdown-item" key={i}>
          {line.slice(2)}
        </p>,
      );
    else blocks.push(<p key={i}>{line}</p>);
  }
  return <article className="markdown-document">{blocks}</article>;
}
interface Props {
  view: RunView;
  artifacts: ArtifactsState;
  active: string;
  onTab: (name: string) => void;
  onClose: () => void;
  onFeedback: (feedback: ElementFeedback) => boolean;
}
export function ArtifactPane({ view, artifacts, active, onTab, onClose, onFeedback }: Props) {
  const [document, setDocument] = useState({ key: '', content: '', error: '', loading: false });
  const [source, setSource] = useState(false);
  const [width, setWidth] = useState(1440);
  const [bounds, setBounds] = useState({ width: 600, height: 700 });
  const [revision, setRevision] = useState(0);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [target, setTarget] = useState<FeedbackTarget | null>(null);
  const [anchorCount, setAnchorCount] = useState<number | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const channel = useRef(crypto.randomUUID());
  const { manifest, scope, latest, loading: manifestLoading, error: manifestError } = artifacts;
  const files = artifacts.files.filter((item) => item.kind !== 'asset' && item.kind !== 'archive');
  const viewport = useRef<HTMLDivElement>(null);
  const demo = view.record.id.startsWith('demo-');
  const file = files.find((item) => item.name === active);
  const key = `${view.record.id}/${scope.type}/${scope.id}/${active}/${file?.mtime ?? 0}/${revision}`;
  const page = active.endsWith('.html') && !source;
  const ready = document.key === key && !document.loading && !document.error;
  const content = document.key === key ? document.content : '';
  const error = manifestError || (document.key === key ? document.error : '');
  const feedbackSource = scope.type === 'runs' ? scope.id : file?.runId;
  const canComment = page && ready && !!feedbackSource && !latest && view.record.status === 'done';
  function configureFeedback(enabled = commenting) {
    frame.current?.contentWindow?.postMessage(
      { protocol: 'rendering-feedback-v1', type: 'configure', channel: channel.current, enabled },
      '*',
    );
  }
  useEffect(() => {
    setTarget(null);
    setAnchorCount(null);
    setFeedbackNotice('');
    setCommenting(false);
  }, [key, source]);
  useEffect(() => {
    const receive = (event: MessageEvent<unknown>) => {
      if (
        event.source !== frame.current?.contentWindow ||
        !isPreviewFeedbackMessage(event.data, channel.current)
      )
        return;
      const message = event.data;
      if (message.type === 'ready') setAnchorCount(message.count);
      else if (commenting && canComment) {
        if (message.type === 'select') {
          setTarget({ uiId: message.uiId, tag: message.tag, rect: message.rect });
          setFeedbackNotice('');
        } else if (message.type === 'position')
          setTarget((previous) => (previous ? { ...previous, rect: message.rect } : null));
        else if (message.type === 'invalid') setFeedbackNotice(message.message);
        else if (message.type === 'clear') setTarget(null);
        else if (message.type === 'escape') {
          if (target) setTarget(null);
          else {
            setCommenting(false);
            configureFeedback(false);
          }
        }
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [commenting, canComment, target]);
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setBounds({
        width: Math.max(1, entry.contentRect.width),
        height: Math.max(1, entry.contentRect.height),
      }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!file) return;
    let disposed = false;
    setDocument({ key, content: '', error: '', loading: true });
    setCopyError('');
    void (demo ? Promise.resolve(demoContents[active]) : api.artifact(scope, active))
      .then((text) => {
        if (!disposed) setDocument({ key, content: text, error: '', loading: false });
      })
      .catch((reason) => {
        if (!disposed)
          setDocument({
            key,
            content: '',
            error: reason instanceof Error ? reason.message : String(reason),
            loading: false,
          });
      });
    return () => {
      disposed = true;
    };
  }, [key, active, scope.type, scope.id, demo, !!file]);
  function refresh() {
    setRevision((value) => value + 1);
    artifacts.refresh();
  }
  const frameWidth = width || bounds.width;
  const frameHeight =
    width === 1440 ? 900 : width === 768 ? 1024 : width === 375 ? 812 : bounds.height;
  const scale = Math.min(1, bounds.width / frameWidth, bounds.height / frameHeight);
  const src = manifest?.previewUrl
    ? `${manifest.previewUrl}?v=${file?.mtime ?? 0}-${revision}`
    : undefined;
  return (
    <aside className="artifact-pane" aria-label="产物预览">
      <header className="artifact-topbar">
        <div className="artifact-tabs" role="tablist" aria-label="产物文件">
          {files.map((item, index) => {
            const Icon = fileIcon(item.name);
            return (
              <button
                type="button"
                key={item.name}
                role="tab"
                aria-selected={active === item.name}
                aria-controls="artifact-panel"
                title={item.name}
                className={active === item.name ? 'active' : ''}
                onClick={() => {
                  onTab(item.name);
                  setSource(false);
                }}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
                  event.preventDefault();
                  const next =
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? files.length - 1
                        : (index + (event.key === 'ArrowRight' ? 1 : -1) + files.length) %
                          files.length;
                  onTab(files[next].name);
                  setSource(false);
                  const buttons =
                    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                      'button',
                    );
                  buttons?.[next]?.focus();
                }}
                tabIndex={active === item.name ? 0 : -1}
              >
                <Icon size={14} />
                {labels[item.name] ?? item.name}
              </button>
            );
          })}
          {!files.length ? <span className="artifact-empty-title">交付文件</span> : null}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="关闭预览"
          title="关闭预览"
          onClick={onClose}
        >
          <X size={17} />
        </button>
      </header>
      <div className="preview-toolbar">
        {page ? (
          <>
            <div className="device-controls" role="toolbar" aria-label="预览尺寸">
              {[
                { size: 0, label: '适应宽度', icon: Maximize2 },
                { size: 1440, label: '桌面 1440×900', icon: Monitor },
                { size: 768, label: '平板 768×1024', icon: Tablet },
                { size: 375, label: '手机 375×812', icon: Smartphone },
              ].map((device) => (
                <button
                  type="button"
                  key={device.size}
                  aria-label={device.label}
                  title={device.label}
                  aria-pressed={width === device.size}
                  className={width === device.size ? 'active' : ''}
                  onClick={() => setWidth(device.size)}
                >
                  <device.icon size={14} />
                </button>
              ))}
            </div>
            <span className="viewport-label">
              {width ? `${width} × ${frameHeight} · ${Math.round(scale * 100)}%` : '适应宽度'}
            </span>
          </>
        ) : (
          <span className="inspector-filename">{active}</span>
        )}
        <div className="toolbar-actions">
          {page ? (
            <button
              type="button"
              className={`icon-button ${commenting ? 'is-active' : ''}`}
              aria-label={commenting ? '退出点评' : '点评区块'}
              title={commenting ? '退出点评' : '点评区块'}
              aria-pressed={commenting}
              disabled={!canComment}
              onClick={() => {
                const enabled = !commenting;
                setCommenting(enabled);
                setTarget(null);
                setFeedbackNotice('');
                configureFeedback(enabled);
              }}
            >
              <MessageSquare size={15} />
            </button>
          ) : null}
          <button
            type="button"
            className={`icon-button ${source ? 'is-active' : ''}`}
            title={source ? '返回预览' : '查看源文件'}
            aria-label={source ? '返回预览' : '查看源文件'}
            aria-pressed={source}
            onClick={() => setSource(!source)}
          >
            <Code2 size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            title={copied ? '已复制' : '复制文件'}
            aria-label={copied ? '已复制' : '复制文件'}
            disabled={!ready || !file}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(content);
                setCopied(true);
                setCopyError('');
                setTimeout(() => setCopied(false), 2000);
              } catch (reason) {
                setCopyError(reason instanceof Error ? reason.message : String(reason));
              }
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <button
            type="button"
            className="icon-button"
            title="刷新文件"
            aria-label="刷新文件"
            onClick={refresh}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>
      {commenting ? (
        <p className="feedback-status" role="status">
          {feedbackNotice ||
            (anchorCount === 0
              ? '页面没有 data-ui-id，暂时无法定位区块。'
              : '点击作品中的区块留下意见 · Tab / Enter 也可选区 · Esc 退出')}
        </p>
      ) : feedbackNotice ? (
        <p className="feedback-status" role="status">
          {feedbackNotice}
        </p>
      ) : null}
      {latest ? (
        <div className="artifact-provenance">
          <span>正在查看项目最新交付，可能来自其他轮次。</span>
          <button type="button" className="text-button" onClick={artifacts.showRun}>
            返回本次任务
          </button>
        </div>
      ) : null}
      {copyError ? (
        <p className="form-error" role="alert">
          {copyError}
        </p>
      ) : null}
      <div
        className={`preview-viewport ${!page ? 'source-viewport' : ''}`}
        ref={viewport}
        id="artifact-panel"
        role="tabpanel"
        aria-label={`${active} 内容`}
      >
        {error ? (
          <div className="pane-state">
            <FileText size={26} />
            <h3>文件读取失败</h3>
            <p>{error}</p>
            <button type="button" className="secondary-button" onClick={refresh}>
              重新读取
            </button>
          </div>
        ) : !file ? (
          <div className="pane-state">
            {manifestLoading ? (
              <>
                <span className="loading-spinner" />
                正在读取文件清单…
              </>
            ) : (
              <>
                <FileText size={26} />
                <h3>{files.length ? '选择一份交付文件' : '暂无可预览的交付'}</h3>
                <p>
                  {manifest?.reason ??
                    (files.length ? '从上方选择一份文件。' : '这次任务没有可预览的文件。')}
                </p>
                {!latest &&
                ['SNAPSHOT_UNAVAILABLE', 'SNAPSHOT_MISSING'].includes(manifest?.code ?? '') ? (
                  <button type="button" className="secondary-button" onClick={artifacts.showLatest}>
                    查看项目最新文件
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : !ready ? (
          <div className="pane-state">
            <span className="loading-spinner" />
            正在读取文件…
          </div>
        ) : page ? (
          <div
            className="preview-frame-wrap"
            style={{ width: frameWidth * scale, height: frameHeight * scale }}
          >
            <iframe
              key={key}
              ref={frame}
              onLoad={() => configureFeedback()}
              title="生成页面预览"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={demo ? withFeedbackBridge(content) : undefined}
              src={src}
              style={{
                width: frameWidth,
                height: frameHeight,
                transform: `scale(${scale})`,
              }}
            />
            {target && commenting && feedbackSource ? (
              <FeedbackComment
                key={`${key}/${target.uiId}`}
                target={target}
                scale={scale}
                sourceRunId={feedbackSource}
                file={active}
                onClose={() => {
                  setTarget(null);
                  configureFeedback();
                }}
                onAdd={(feedback) => {
                  if (!onFeedback(feedback)) return false;
                  setTarget(null);
                  configureFeedback();
                  setFeedbackNotice('意见已加入需求草稿，发送前可以继续调整。');
                  return true;
                }}
              />
            ) : null}
          </div>
        ) : !source && active.endsWith('.json') ? (
          <JsonDocument content={content} />
        ) : !source && active.endsWith('.md') ? (
          <MarkdownDocument content={content} />
        ) : (
          <div className="source-lines">
            {content.split('\n').map((line, index) => (
              <div className="source-line" key={index}>
                <span>{index + 1}</span>
                <code>{line || ' '}</code>
              </div>
            ))}
          </div>
        )}
      </div>
      <footer className="preview-footer">
        <span className="file-meta">
          {file ? (
            <>
              <span className="mini-dot" />
              {active}
              <span className="file-size">{(file.bytes / 1024).toFixed(1)} KB</span>
            </>
          ) : (
            '等待文件'
          )}
        </span>
        {manifest?.archive ? (
          <button
            type="button"
            className="download-button"
            disabled={downloading}
            onClick={async () => {
              setDownloading(true);
              setCopyError('');
              try {
                download(
                  `${view.record.project}-交付包.zip`,
                  await api.artifactBytes(scope, manifest.archive as string),
                  'application/zip',
                );
              } catch (error) {
                setCopyError(error instanceof Error ? error.message : String(error));
              } finally {
                setDownloading(false);
              }
            }}
          >
            <ArrowDownToLine size={13} />
            {downloading ? '下载中…' : '交付包'}
          </button>
        ) : null}
        <button
          type="button"
          className="download-button"
          disabled={!ready || !file}
          onClick={() =>
            download(active, content, active.endsWith('.html') ? 'text/html' : 'text/plain')
          }
        >
          <ArrowDownToLine size={13} />
          下载
        </button>
      </footer>
    </aside>
  );
}
