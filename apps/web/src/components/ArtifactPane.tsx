import type { ElementFeedback } from '@rendering/backend/contracts';
import { isPreviewFeedbackMessage } from '@rendering/backend/preview-feedback';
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
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { cn } from '../lib/utils';
import { download, type RunView } from '../types';
import type { ArtifactsState } from '../useArtifacts';
import { DesignDocument, ReportDocument } from './ArtifactDocument';
import { FeedbackComment, type FeedbackTarget } from './FeedbackComment';
import { MarkdownContent } from './MarkdownContent';
import { IconButton } from './ui';

function fileIcon(name: string) {
  return name.endsWith('.html') ? FileCode2 : name.endsWith('.json') ? FileJson2 : FileText;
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
  const { t } = useTranslation();
  const [document, setDocument] = useState({ key: '', content: '', error: '', loading: false });
  const [source, setSource] = useState(false);
  const [width, setWidth] = useState(1440);
  const [bounds, setBounds] = useState({ width: 600, height: 700 });
  const [revision, setRevision] = useState(0);
  // Two frames, one on top. A new delivery loads into the hidden one and is revealed only
  // after it has painted, so the panel keeps showing the previous page instead of blanking.
  const [slots, setSlots] = useState<[string, string]>(['', '']);
  const [slot, setSlot] = useState<0 | 1>(0);
  const loaded = useRef('');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [target, setTarget] = useState<FeedbackTarget | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const channel = useRef(crypto.randomUUID());
  const { manifest, scope, latest, loading: manifestLoading, error: manifestError } = artifacts;
  const files = artifacts.files.filter((item) => item.kind !== 'asset' && item.kind !== 'archive');

  const labels: Record<string, string> = {
    'page.html': t('preview.preview'),
    'tokens.json': t('preview.tokens'),
    'report.md': t('preview.report'),
    'conflicts.md': t('preview.conflicts'),
    'design.json': t('preview.source'),
    'prd.md': t('preview.filePrd'),
    'competitive-analysis.md': t('preview.fileCompetitiveMd'),
    'competitive-analysis.pptx': t('preview.fileCompetitivePptx'),
    'deck.pptx': t('preview.fileDeck'),
    'outline.md': t('preview.fileOutline'),
  };
  const viewport = useRef<HTMLDivElement>(null);
  const file = files.find((item) => item.name === active);
  const key = `${view.record.id}/${scope.type}/${scope.id}/${active}/${file?.mtime ?? 0}/${revision}`;
  const binary = file?.kind === 'pptx' || active.toLowerCase().endsWith('.pptx');
  const page = active.endsWith('.html') && !source;
  const ready = document.key === key && !document.loading && !document.error;
  const content = document.key === key ? document.content : '';
  const error = manifestError || (document.key === key ? document.error : '');
  const feedbackSource = scope.type === 'runs' ? scope.id : file?.runId;
  const canComment = page && ready && !!feedbackSource && !latest && view.record.status === 'done';

  const configureFeedback = useCallback(
    (enabled = commenting) => {
      frame.current?.contentWindow?.postMessage(
        { protocol: 'rendering-feedback-v1', type: 'configure', channel: channel.current, enabled },
        '*',
      );
    },
    [commenting],
  );
  // The effect is keyed by the artifact identity and source mode; none of those values are read
  // in the body, but changing either invalidates the selected element.
  useEffect(() => {
    setTarget(null);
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
      if (commenting && canComment) {
        if (message.type === 'select') {
          setTarget({
            tag: message.tag,
            path: message.path,
            text: message.text,
            uiId: message.uiId,
            region: message.region,
            rect: message.rect,
          });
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
  }, [commenting, canComment, target, configureFeedback]);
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
  // `scope` and `file` get a new identity on every parent render, so the effect must key on
  // the string that actually changed — otherwise each streamed event refetched the document.
  useEffect(() => {
    if (!file || loaded.current === key) return;
    loaded.current = key;
    let disposed = false;
    setCopyError('');
    if (binary) {
      setDocument({ key, content: '', error: '', loading: false });
      return;
    }
    setDocument((previous) => ({ ...previous, key, error: '', loading: true }));
    void api
      .artifact(scope, active)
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
  }, [key, file, binary, scope, active]);
  function refresh() {
    setRevision((value) => value + 1);
    artifacts.refresh();
  }
  const frameWidth = width || bounds.width;
  const frameHeight =
    width === 1440 ? 900 : width === 768 ? 1024 : width === 375 ? 812 : bounds.height;
  const scale = Math.min(1, bounds.width / frameWidth, bounds.height / frameHeight);
  const delivered = manifest?.previewUrl
    ? `${manifest.previewUrl}?v=${file?.mtime ?? 0}-${revision}`
    : undefined;
  const src = delivered;

  // Load the fresh delivery into the frame nobody is looking at.
  useEffect(() => {
    if (!ready || !src) return;
    setSlots((current) =>
      current[slot] === src ? current : slot === 0 ? [current[0], src] : [src, current[1]],
    );
  }, [ready, src, slot]);

  return (
    <aside
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas"
      aria-label={t('artifact.panel')}
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-hairline pl-3 pr-2">
        <div
          role="tablist"
          aria-label={t('artifact.files')}
          className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg bg-surface-secondary p-0.5"
        >
          {files.map((item, index) => {
            const Icon = fileIcon(item.name);
            const selected = active === item.name;
            return (
              <button
                type="button"
                key={item.name}
                role="tab"
                aria-selected={selected}
                aria-controls="artifact-panel"
                title={item.name}
                className={cn(
                  'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-caption transition-[background-color,color,box-shadow] duration-150',
                  selected
                    ? 'bg-surface font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
                    : 'text-muted hover:text-foreground',
                )}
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
                tabIndex={selected ? 0 : -1}
              >
                <Icon size={13} strokeWidth={1.8} />
                <span className="truncate">{labels[item.name] ?? item.name}</span>
              </button>
            );
          })}
          {!files.length ? (
            <span className="px-2 text-caption text-muted">{t('artifact.files')}</span>
          ) : null}
        </div>
        <span className="flex-1" />
        <IconButton aria-label={t('artifact.close')} title={t('artifact.close')} onPress={onClose}>
          <X size={16} />
        </IconButton>
      </header>

      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-hairline px-2.5">
        {page ? (
          <div
            className="flex items-center gap-0.5"
            role="toolbar"
            aria-label={t('preview.preview')}
          >
            {[
              { size: 0, label: t('preview.fit'), icon: Maximize2 },
              { size: 1440, label: t('preview.desktop'), icon: Monitor },
              { size: 768, label: t('preview.tablet'), icon: Tablet },
              { size: 375, label: t('preview.phone'), icon: Smartphone },
            ].map((device) => (
              <button
                type="button"
                key={device.size}
                aria-label={device.label}
                title={device.label}
                aria-pressed={width === device.size}
                className={cn(
                  'grid size-6.5 place-items-center rounded-md transition-colors duration-150',
                  width === device.size
                    ? 'bg-default text-foreground'
                    : 'text-muted hover:bg-default/70 hover:text-foreground',
                )}
                onClick={() => setWidth(device.size)}
              >
                <device.icon size={13} />
              </button>
            ))}
            <span className="ml-1.5 text-micro tabular-nums text-muted">
              {width ? `${width} × ${frameHeight} · ${Math.round(scale * 100)}%` : t('preview.fit')}
            </span>
          </div>
        ) : (
          <span className="truncate text-micro text-muted">{active}</span>
        )}
        <div className="flex items-center gap-0.5">
          {page ? (
            <IconButton
              size="sm"
              className={cn(commenting && 'bg-accent-soft text-accent-soft-foreground')}
              aria-label={commenting ? t('preview.commentExit') : t('preview.commentMode')}
              title={commenting ? t('preview.commentExit') : t('preview.commentMode')}
              aria-pressed={commenting}
              isDisabled={!canComment}
              onPress={() => {
                const enabled = !commenting;
                setCommenting(enabled);
                setTarget(null);
                setFeedbackNotice('');
                configureFeedback(enabled);
              }}
            >
              <MessageSquare size={14} />
            </IconButton>
          ) : null}
          <IconButton
            size="sm"
            className={cn(source && 'bg-default text-foreground')}
            title={source ? t('preview.rendered') : t('preview.sourceCode')}
            aria-label={source ? t('preview.rendered') : t('preview.sourceCode')}
            aria-pressed={source}
            isDisabled={binary}
            onPress={() => setSource(!source)}
          >
            <Code2 size={14} />
          </IconButton>
          <IconButton
            size="sm"
            title={copied ? t('conversation.copied') : t('preview.copyContent')}
            aria-label={copied ? t('conversation.copied') : t('preview.copyContent')}
            isDisabled={!ready || !file || binary}
            onPress={async () => {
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
          </IconButton>
          <IconButton
            size="sm"
            title={t('artifact.refresh')}
            aria-label={t('artifact.refresh')}
            onPress={refresh}
          >
            <RefreshCw size={14} />
          </IconButton>
        </div>
      </div>

      {commenting ? (
        <p
          className="flex min-h-8 shrink-0 items-center bg-accent-soft px-3 py-1.5 text-micro text-accent-soft-foreground"
          role="status"
        >
          {feedbackNotice || t('preview.commentHint')}
        </p>
      ) : feedbackNotice ? (
        <p
          className="flex min-h-8 shrink-0 items-center px-3 py-1.5 text-micro text-muted"
          role="status"
        >
          {feedbackNotice}
        </p>
      ) : null}

      {manifest?.draft ? (
        <p
          className="shrink-0 border-b border-hairline bg-warning-soft px-3 py-2 text-label text-warning-soft-foreground"
          role="status"
        >
          {t('artifact.draftNotice')}
        </p>
      ) : null}

      {latest ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-hairline bg-warning-soft px-3 py-1.5 text-micro text-warning-soft-foreground">
          <span className="min-w-0 flex-1">{t('artifact.latestNotice')}</span>
          <button
            type="button"
            className="shrink-0 font-medium underline decoration-warning/40 underline-offset-2"
            onClick={artifacts.showRun}
          >
            {t('artifact.backToRun')}
          </button>
        </div>
      ) : null}

      {copyError ? (
        <p className="shrink-0 px-3 py-1.5 text-micro text-danger" role="alert">
          {copyError}
        </p>
      ) : null}

      <div
        className={cn(
          'relative flex min-h-0 flex-1 overflow-auto',
          page ? 'items-center justify-center bg-workspace p-5' : 'bg-background-secondary',
        )}
        ref={viewport}
        id="artifact-panel"
        role="tabpanel"
        aria-label={t('artifact.panelFor', { file: active })}
      >
        {error ? (
          <div className="m-auto flex max-w-[320px] flex-col items-center gap-2.5 text-center text-caption text-muted">
            <FileText size={22} />
            <h3 className="text-label font-medium text-foreground">{t('artifact.readFailed')}</h3>
            <p className="break-words">{error}</p>
            <button
              type="button"
              className="mt-1 h-8 rounded-lg bg-default px-3 text-caption font-medium text-default-foreground hover:bg-default-hover"
              onClick={refresh}
            >
              {t('artifact.reload')}
            </button>
          </div>
        ) : !file ? (
          <div className="m-auto flex max-w-[320px] flex-col items-center gap-2.5 px-6 text-center text-caption text-muted">
            {manifestLoading ? (
              <>
                <span className="size-4 animate-spin rounded-full border-[1.5px] border-border border-t-muted" />
                {t('artifact.readingManifest')}
              </>
            ) : (
              <>
                <FileText size={22} />
                <h3 className="text-label font-medium text-foreground">
                  {files.length ? t('artifact.chooseFile') : t('artifact.noDelivery')}
                </h3>
                <p>
                  {manifest?.reason ??
                    (files.length ? t('artifact.chooseHint') : t('artifact.noFilesHint'))}
                </p>
                {!latest &&
                ['SNAPSHOT_UNAVAILABLE', 'SNAPSHOT_MISSING'].includes(manifest?.code ?? '') ? (
                  <button
                    type="button"
                    className="mt-1 h-8 rounded-lg bg-default px-3 text-caption font-medium text-default-foreground hover:bg-default-hover"
                    onClick={artifacts.showLatest}
                  >
                    {t('artifact.viewLatest')}
                  </button>
                ) : null}
              </>
            )}
          </div>
        ) : !ready ? (
          <div className="m-auto flex items-center gap-2 text-caption text-muted">
            <span className="size-4 animate-spin rounded-full border-[1.5px] border-border border-t-muted" />
            {t('artifact.reading')}
          </div>
        ) : binary ? (
          <article className="m-auto flex w-full max-w-[480px] flex-col items-center gap-3 rounded-2xl border border-hairline-strong bg-surface p-8 text-center">
            <span className="grid size-12 place-items-center rounded-xl bg-accent-soft text-accent">
              <FileText size={22} />
            </span>
            <h3 className="text-section font-semibold text-foreground">
              {t('artifact.pptxTitle')}
            </h3>
            <p className="text-caption leading-relaxed text-muted">
              {t('artifact.pptxDescription')}
            </p>
            <span className="font-mono text-micro text-muted">
              {active} · {(file.bytes / 1024).toFixed(1)} KB
            </span>
          </article>
        ) : page ? (
          <div
            className="relative shrink-0 overflow-hidden rounded-md bg-white ring-1 ring-black/10 shadow-[0_18px_60px_-24px_rgb(0_0_0/0.35)]"
            style={{ width: frameWidth * scale, height: frameHeight * scale }}
          >
            {[0, 1].map((index) =>
              slots[index] ? (
                <iframe
                  key={index}
                  ref={index === slot ? frame : undefined}
                  title={t('artifact.iframeTitle')}
                  sandbox="allow-scripts"
                  referrerPolicy="no-referrer"
                  src={slots[index]}
                  tabIndex={index === slot ? undefined : -1}
                  aria-hidden={index !== slot}
                  onLoad={
                    index === slot
                      ? () => configureFeedback()
                      : () => {
                          setSlot(index as 0 | 1);
                          configureFeedback();
                        }
                  }
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: frameWidth,
                    height: frameHeight,
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                    opacity: index === slot ? 1 : 0,
                    pointerEvents: index === slot ? undefined : 'none',
                  }}
                />
              ) : null,
            )}
            {target && commenting && feedbackSource ? (
              <FeedbackComment
                key={`${key}/${target.path}`}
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
                  setFeedbackNotice(t('preview.added'));
                  return true;
                }}
              />
            ) : null}
          </div>
        ) : !source && active.endsWith('.json') ? (
          <DesignDocument content={content} file={active} />
        ) : !source && active.endsWith('.md') ? (
          active === 'report.md' ? (
            <ReportDocument
              content={content}
              file={active}
              summary={latest ? null : view.record.summary}
            />
          ) : (
            <article className="mx-auto w-full max-w-[800px] p-7">
              <MarkdownContent content={content} />
            </article>
          )
        ) : (
          <div className="min-w-0 flex-1 py-3 font-mono text-micro leading-[1.75]">
            {content.split('\n').map((line, index) => (
              <div key={index} className="flex gap-4 px-3 hover:bg-surface-secondary">
                <span className="w-9 shrink-0 select-none text-right text-muted/60 tabular-nums">
                  {index + 1}
                </span>
                <code className="min-w-0 whitespace-pre-wrap break-all text-foreground/85">
                  {line || ' '}
                </code>
              </div>
            ))}
          </div>
        )}
      </div>

      <footer className="flex h-9 shrink-0 items-center justify-between gap-2 border-t border-hairline px-3">
        <span className="flex min-w-0 items-center gap-2 text-micro text-muted">
          {file ? (
            <>
              <span className={cn('size-1.5 rounded-full', page ? 'bg-success' : 'bg-muted/50')} />
              <span className="truncate">{active}</span>
              <span className="tabular-nums opacity-70">{(file.bytes / 1024).toFixed(1)} KB</span>
            </>
          ) : (
            t('artifact.waitingFile')
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {manifest?.archive ? (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-micro text-muted transition-colors hover:bg-default hover:text-foreground disabled:opacity-50"
              disabled={downloading}
              onClick={async () => {
                setDownloading(true);
                setCopyError('');
                try {
                  download(
                    t('artifact.archiveName', { project: view.record.project }),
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
              <ArrowDownToLine size={12} />
              {downloading ? t('artifact.downloading') : t('artifact.package')}
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-micro text-muted transition-colors hover:bg-default hover:text-foreground disabled:opacity-50"
            disabled={!ready || !file}
            onClick={async () => {
              if (!file) return;
              try {
                setCopyError('');
                if (binary) {
                  download(
                    active,
                    await api.artifactBytes(scope, active),
                    file.mime || 'application/octet-stream',
                  );
                } else {
                  download(active, content, active.endsWith('.html') ? 'text/html' : 'text/plain');
                }
              } catch (error) {
                setCopyError(error instanceof Error ? error.message : String(error));
              }
            }}
          >
            <ArrowDownToLine size={12} />
            {t('artifact.download')}
          </button>
        </span>
      </footer>
    </aside>
  );
}
