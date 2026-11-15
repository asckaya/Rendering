import type { ElementFeedback } from '@rendering/backend/contracts';
import type { FeedbackRect } from '@rendering/backend/preview-feedback';
import { MessageSquare, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

export interface FeedbackTarget {
  uiId: string;
  tag: string;
  rect: FeedbackRect;
}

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
        className="feedback-comment"
        popover="auto"
        ref={panel}
        role="dialog"
        aria-labelledby={`${id}-title`}
        style={{ positionAnchor: anchor }}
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
        <header>
          <span>
            <MessageSquare size={16} />
            <h3 id={`${id}-title`}>修改这一区块</h3>
          </span>
          <button type="button" className="icon-button" aria-label="取消区块意见" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <p className="feedback-target-label">
          <code>{target.uiId}</code>
          <span>{file}</span>
        </p>
        <form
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
              setError('最多加入 10 条意见，请先移除草稿中的一条。');
          }}
        >
          <label htmlFor={`${id}-comment`}>希望这里怎样改？</label>
          <textarea
            ref={field}
            id={`${id}-comment`}
            required
            rows={3}
            maxLength={2000}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            placeholder="例如：标题区域压低一些，保留右侧配图。"
          />
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
          <footer>
            <span>加入草稿后，明确发送才会运行。</span>
            <button type="submit" className="primary-button" disabled={!comment.trim()}>
              加入修改意见
            </button>
          </footer>
        </form>
      </section>
    </>
  );
}
