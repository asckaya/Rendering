import type { ElementFeedback } from '@rendering/backend/contracts';
import type { FeedbackRect } from '@rendering/backend/preview-feedback';
import { MessageSquare, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from './ui';

export interface FeedbackTarget {
  uiId: string;
  tag: string;
  rect: FeedbackRect;
}

/**
 * Comment bubble for one region of the preview. It is a real popover anchored to the selected
 * region, so the browser keeps it on screen while the artifact scrolls or scales.
 */
export function FeedbackComment({
  target,
  scale,
  sourceRunId,
  file,
  onAdd,
  onClose,
}: {
  target: FeedbackTarget;
  scale: number;
  sourceRunId: string;
  file: string;
  onAdd: (feedback: ElementFeedback) => boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const anchor = `--feedback-${id.replaceAll(':', '').replaceAll('«', '').replaceAll('»', '')}`;
  useEffect(() => {
    panel.current?.showPopover();
    field.current?.focus();
  }, []);
  return (
    <>
      <span
        className="feedback-anchor"
        style={{
          anchorName: anchor,
          left: target.rect.x * scale,
          top: target.rect.y * scale,
          width: target.rect.width * scale,
          height: target.rect.height * scale,
        }}
      />
      <section
        className="feedback-comment fixed inset-auto m-0 w-[320px] rounded-xl border border-hairline-strong bg-overlay p-0 text-foreground shadow-[var(--overlay-shadow)]"
        popover="auto"
        ref={panel}
        role="dialog"
        aria-labelledby={`${id}-title`}
        style={{ positionAnchor: anchor, positionArea: 'bottom span-right', marginTop: 8 }}
        onToggle={(event) => {
          if (event.newState === 'closed') onClose();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <header className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2.5">
          <span className="flex items-center gap-2">
            <MessageSquare size={14} className="text-accent" />
            <h3 id={`${id}-title`} className="text-caption font-medium">
              {t('preview.feedbackTitle')}
            </h3>
          </span>
          <IconButton size="xs" aria-label={t('preview.cancel')} onPress={onClose}>
            <X size={13} />
          </IconButton>
        </header>

        <div className="flex items-center gap-2 px-3 pt-2.5">
          <code className="max-w-[160px] truncate rounded-xs bg-default px-1.5 py-0.5 font-mono text-micro text-muted">
            {target.uiId}
          </code>
          <span className="truncate text-micro text-muted">{file}</span>
        </div>

        <form
          className="px-3 pb-3 pt-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!comment.trim()) return;
            if (
              !onAdd({
                sourceRunId,
                scope: 'run',
                file,
                uiId: target.uiId,
                comment: comment.trim(),
              })
            )
              setError(t('preview.feedbackLimit'));
          }}
        >
          <label htmlFor={`${id}-comment`} className="sr-only">
            {t('preview.feedbackTitle')}
          </label>
          <textarea
            ref={field}
            id={`${id}-comment`}
            required
            rows={3}
            maxLength={2000}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder={t('preview.feedbackPlaceholder')}
            className="w-full resize-none rounded-lg border border-field-border bg-field-background px-2.5 py-2 text-caption leading-relaxed text-foreground placeholder:text-field-placeholder focus:border-field-border-focus focus:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/12"
          />
          {error ? (
            <p className="mt-1.5 text-micro text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span className="text-micro leading-tight text-muted">{t('preview.feedbackNote')}</span>
            <button
              type="submit"
              disabled={!comment.trim()}
              className="inline-flex h-7 shrink-0 items-center rounded-md bg-foreground px-2.5 text-micro font-medium text-background transition-opacity hover:opacity-88 disabled:opacity-40"
            >
              {t('preview.addToTask')}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
