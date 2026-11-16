import {
  Braces,
  Check,
  CircleAlert,
  Palette,
  ShieldCheck,
  TriangleAlert,
  Type,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RunRecord } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface Token {
  path: string;
  value: string | number | boolean | null;
}
function flatten(value: unknown, path = ''): Token[] {
  if (value !== null && typeof value === 'object')
    return Object.entries(value).flatMap(([key, item]) =>
      flatten(item, path ? `${path}.${key}` : key),
    );
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  )
    return [{ path, value }];
  return [];
}

function TokenPreview({ token }: { token: Token }) {
  const value = typeof token.value === 'number' ? `${token.value}px` : String(token.value);
  if (value.includes('var(')) return null;
  if (/^(space|spacing)\./.test(token.path) && CSS.supports('width', value))
    return (
      <span
        aria-hidden="true"
        className="ml-auto mt-2 block h-2 max-w-full rounded-full bg-accent/45"
        style={{ width: value }}
      />
    );
  if (/^radius\./.test(token.path) && CSS.supports('border-radius', value))
    return (
      <span
        aria-hidden="true"
        className="ml-auto mt-2 block h-8 w-14 border border-accent/30 bg-accent-soft"
        style={{ borderRadius: value }}
      />
    );
  if (/^(font|typography)\./.test(token.path)) {
    if (CSS.supports('font-size', value))
      return (
        <span
          aria-hidden="true"
          className="mt-2 block text-foreground"
          style={{ fontSize: `clamp(12px, ${value}, 40px)` }}
        >
          Aa 字
        </span>
      );
    if (typeof token.value === 'string' && CSS.supports('font-family', value))
      return (
        <span
          aria-hidden="true"
          className="mt-2 block text-section text-foreground"
          style={{ fontFamily: value }}
        >
          Rendering / 设计
        </span>
      );
  }
  return null;
}

export function DesignDocument({ content, file }: { content: string; file: string }) {
  const { t } = useTranslation();
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch (error) {
    return (
      <p role="alert" className="m-6 rounded-xl bg-danger-soft p-4 text-body text-danger">
        {t('artifact.jsonError', {
          message: error instanceof Error ? error.message : String(error),
        })}
      </p>
    );
  }
  const tokens = flatten(data);
  const colors = tokens.filter(
    (item) =>
      typeof item.value === 'string' &&
      /^(#|rgba?\(|hsla?\(|oklch\(|oklab\()/i.test(item.value) &&
      CSS.supports('color', item.value),
  );
  const remaining = tokens.filter((item) => !colors.includes(item));
  const groups = new Map<string, Token[]>();
  for (const token of remaining) {
    const group = token.path.split('.')[0];
    const list = groups.get(group) ?? [];
    list.push(token);
    groups.set(group, list);
  }
  return (
    <article className="@container mx-auto w-full max-w-[800px] p-7 @max-[480px]:p-5">
      <header className="mb-7 border-b border-hairline pb-6">
        <span className="mb-4 inline-flex items-center gap-2 rounded-md border border-hairline bg-surface px-2 py-1 text-micro text-muted">
          <Braces size={12} />
          {file}
        </span>
        <h2 className="text-title font-semibold tracking-tight">{t('documents.designTitle')}</h2>
        <p className="mt-2 text-body text-muted">
          {t('documents.designDescription', { count: tokens.length })}
        </p>
      </header>
      {colors.length ? (
        <section className="mb-8">
          <h3 className="mb-4 flex items-center gap-2 text-section font-semibold">
            <Palette size={17} className="text-muted" />
            {t('documents.palette')}
          </h3>
          <div className="grid grid-cols-2 gap-3 @min-[500px]:grid-cols-3">
            {colors.map((token) => (
              <div
                key={token.path}
                className="min-w-0 rounded-xl border border-hairline-strong bg-surface p-2"
              >
                <div
                  style={{ backgroundColor: String(token.value) }}
                  className="h-20 rounded-lg border border-hairline"
                />
                <div className="px-1 pb-1 pt-3">
                  <p className="break-all text-caption font-medium">{token.path}</p>
                  <code className="mt-1 block break-all font-mono text-micro text-muted">
                    {token.value}
                  </code>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {[...groups].map(([name, items]) => (
        <section key={name} className="mb-8">
          <h3 className="mb-4 flex items-center gap-2 text-section font-semibold">
            {/typography|font/i.test(name) ? (
              <Type size={17} className="text-muted" />
            ) : (
              <Braces size={17} className="text-muted" />
            )}
            {/^(font|typography)$/.test(name)
              ? t('documents.typography')
              : /^(space|spacing)$/.test(name)
                ? t('documents.spacing')
                : name === 'radius'
                  ? t('documents.radius')
                  : name}
          </h3>
          <dl className="divide-y divide-hairline rounded-xl border border-hairline-strong bg-surface px-4">
            {items.map((token) => (
              <div
                key={token.path}
                className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-4 py-3"
              >
                <dt className="break-all text-caption text-muted">{token.path}</dt>
                <dd className="min-w-0 break-all text-right font-mono text-caption font-medium">
                  {String(token.value)}
                  <TokenPreview token={token} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </article>
  );
}

export function ReportDocument({
  content,
  file,
  summary,
}: {
  content: string;
  file: string;
  summary: RunRecord['summary'];
}) {
  const { t } = useTranslation();
  return (
    <article className="mx-auto w-full max-w-[800px] p-7">
      <header className="mb-7 border-b border-hairline pb-6">
        <span className="mb-4 inline-flex items-center gap-2 rounded-md border border-hairline bg-surface px-2 py-1 text-micro text-muted">
          <ShieldCheck size={12} />
          {file}
        </span>
        <h2 className="text-title font-semibold tracking-tight">{t('documents.reportTitle')}</h2>
        <p className="mt-2 text-body text-muted">{t('documents.reportDescription')}</p>
      </header>
      {summary ? (
        <dl className="mb-7 grid grid-cols-3 gap-3">
          {(
            [
              {
                key: 'pass',
                count: summary.pass,
                icon: Check,
                tone: 'bg-success-soft text-success',
              },
              {
                key: 'warn',
                count: summary.warn,
                icon: CircleAlert,
                tone: 'bg-warning-soft text-warning',
              },
              {
                key: 'fail',
                count: summary.fail,
                icon: TriangleAlert,
                tone: 'bg-danger-soft text-danger',
              },
            ] as const
          ).map((item) => (
            <div key={item.key} className="rounded-xl border border-hairline-strong bg-surface p-4">
              <dt className="flex flex-wrap items-center gap-2 text-caption text-muted">
                <span className={`grid size-6 place-items-center rounded-md ${item.tone}`}>
                  <item.icon size={13} />
                </span>
                {t(`documents.${item.key}`)}
              </dt>
              <dd className="mt-3 text-title font-semibold tabular-nums">{item.count}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <MarkdownContent content={content} />
    </article>
  );
}
