import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '../lib/utils';

const plugins = [remarkGfm];

/** Model text stays text: raw HTML is never executed and external images are not fetched. */
export const MarkdownContent = memo(function MarkdownContent({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'min-w-0 break-words text-body text-foreground/85 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
        className,
      )}
    >
      <Markdown
        skipHtml
        remarkPlugins={plugins}
        components={{
          h1: ({ children }) => (
            <h3 className="mb-4 mt-8 text-title font-semibold tracking-tight text-foreground">
              {children}
            </h3>
          ),
          h2: ({ children }) => (
            <h3 className="mb-3 mt-7 text-section font-semibold text-foreground">{children}</h3>
          ),
          h3: ({ children }) => (
            <h4 className="mb-2 mt-6 text-body font-semibold text-foreground">{children}</h4>
          ),
          p: ({ children }) => <p className="my-3 leading-[1.85]">{children}</p>,
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          ul: ({ children }) => (
            <ul className="my-3 list-disc space-y-2 pl-5 marker:text-muted">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-3 list-decimal space-y-2 pl-5 marker:text-muted">{children}</ol>
          ),
          blockquote: ({ children }) => (
            <blockquote className="my-4 border-l-2 border-accent/50 bg-accent-soft px-4 py-1 text-accent-soft-foreground">
              {children}
            </blockquote>
          ),
          pre: ({ children }) => (
            <pre className="my-4 max-w-full overflow-x-auto rounded-lg border border-hairline bg-workspace p-4 font-mono text-caption leading-relaxed [&>code]:bg-transparent [&>code]:p-0">
              {children}
            </pre>
          ),
          code: ({ children }) => (
            <code className="rounded-xs bg-surface-tertiary px-1.5 py-0.5 font-mono text-caption">
              {children}
            </code>
          ),
          table: ({ children }) => (
            <div className="my-5 overflow-x-auto rounded-lg border border-hairline-strong">
              <table className="w-full border-collapse text-left text-caption">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-hairline-strong bg-surface-secondary px-4 py-3 font-medium text-foreground">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-hairline px-4 py-3 align-top">{children}</td>
          ),
          hr: () => <hr className="my-6 border-hairline" />,
          a: ({ children, href }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-link underline decoration-accent/30 underline-offset-4 hover:decoration-accent"
            >
              {children}
            </a>
          ),
          img: ({ alt }) => <span className="text-caption text-muted">{alt}</span>,
        }}
      >
        {content}
      </Markdown>
    </div>
  );
});
