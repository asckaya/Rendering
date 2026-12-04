import { ArrowRight, ArrowUpRight, Layers3, MousePointer2, UsersRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HomeHeading } from './HomeHeading';
import { Button } from './ui';

/** Illustrations describe starting points, never pretend to be generated work. */
function DesignSketch({ kind }: { kind: 'website' | 'dashboard' | 'mobile' }) {
  return (
    <div
      aria-hidden="true"
      className="relative flex h-26 items-end justify-center overflow-hidden rounded-t-xl bg-workspace px-7 pt-3"
    >
      {kind === 'mobile' ? (
        <div className="w-24 translate-y-3 -rotate-6 rounded-2xl border border-hairline-strong bg-surface p-2 shadow-card transition-transform group-hover:rotate-0 motion-reduce:transform-none">
          <div className="mx-auto mb-3 h-1 w-6 rounded-full bg-foreground/25" />
          <div className="h-10 rounded-lg bg-accent-soft p-2">
            <div className="h-1.5 w-9 rounded-full bg-accent/50" />
            <div className="mt-1 h-1 w-6 rounded-full bg-accent/25" />
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <div className="h-9 rounded-md bg-surface-tertiary" />
            <div className="h-9 rounded-md bg-surface-tertiary" />
          </div>
        </div>
      ) : (
        <div className="w-full max-w-56 translate-y-2 rounded-t-lg border border-hairline-strong bg-surface shadow-card transition-transform group-hover:translate-y-0 motion-reduce:transform-none">
          <div className="flex h-5 items-center gap-1 border-b border-hairline px-2">
            <i className="size-1 rounded-full bg-muted/35" />
            <i className="size-1 rounded-full bg-muted/25" />
            <i className="size-1 rounded-full bg-muted/15" />
            <div className="ml-auto h-1 w-8 rounded-full bg-hairline-strong" />
          </div>
          {kind === 'website' ? (
            <div className="grid grid-cols-[1.3fr_1fr] gap-3 p-2.5">
              <div>
                <div className="mt-1 h-2 w-4/5 rounded-sm bg-foreground/75" />
                <div className="mt-1.5 h-2 w-3/5 rounded-sm bg-foreground/75" />
                <div className="mt-2 h-1 w-full rounded-full bg-hairline-strong" />
                <div className="mt-1 h-1 w-4/5 rounded-full bg-hairline-strong" />
                <div className="mt-2.5 h-3 w-9 rounded-sm bg-accent" />
              </div>
              <div className="relative grid place-items-center rounded-md bg-accent-soft">
                <div className="size-10 rotate-12 rounded-lg border border-accent/25 bg-accent/15" />
                <div className="absolute size-7 -rotate-12 rounded-md border border-accent/35 bg-surface" />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-[28px_1fr] gap-2 p-2">
              <div className="space-y-2 border-r border-hairline pr-2">
                {['a', 'b', 'c', 'd'].map((key) => (
                  <div key={key} className="h-1 w-full rounded-full bg-hairline-strong" />
                ))}
              </div>
              <div>
                <div className="flex gap-1.5">
                  {['a', 'b', 'c'].map((key) => (
                    <div key={key} className="h-5 flex-1 rounded-sm bg-surface-secondary" />
                  ))}
                </div>
                <div className="mt-2 flex h-10 items-end gap-1.5 rounded-sm bg-accent-soft px-2 pt-2">
                  {[35, 65, 45, 85, 60, 100, 75].map((height) => (
                    <div
                      key={height}
                      style={{ height: `${height}%` }}
                      className="flex-1 rounded-t-xs bg-accent/45"
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function StudioHome({
  composer,
  error,
  onDraft,
  onDemo,
  onExperts,
}: {
  composer: ReactNode;
  error: ReactNode;
  onDraft: (text: string) => void;
  onDemo: () => void;
  onExperts: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="scene-enter mx-auto flex w-full max-w-[840px] flex-col px-7 pb-6 pt-[clamp(24px,3vh,36px)] @max-[600px]:px-5">
        <div className="mb-5 flex items-center justify-between gap-4">
          <span className="flex items-center gap-2 text-micro font-medium tracking-[0.16em] text-muted">
            <span className="size-1.5 rounded-full bg-accent" /> DESIGN, TOGETHER.
          </span>
          <Button variant="ghost" size="sm" onPress={onExperts} icon={<UsersRound size={14} />}>
            {t('studio.meetTeam')}
            <ArrowUpRight size={12} />
          </Button>
        </div>
        <HomeHeading />
        <div className="mt-6">
          {error}
          {composer}
        </div>
        <section className="mt-6" aria-labelledby="starting-points">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="starting-points" className="text-label font-medium">
              {t('studio.startingPoints')}
            </h2>
            <span className="text-micro text-muted">{t('studio.draftOnly')}</span>
          </div>
          <div className="grid grid-cols-3 gap-3 @max-[540px]:grid-cols-1">
            {(['website', 'dashboard', 'mobile'] as const).map((kind) => (
              <button
                type="button"
                key={kind}
                onClick={() => onDraft(t(`studio.directions.${kind}.prompt`))}
                className="group min-w-0 rounded-xl border border-hairline-strong bg-surface text-left transition-[border-color,box-shadow] hover:border-accent/45 hover:shadow-card"
              >
                <DesignSketch kind={kind} />
                <div className="px-4 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-label font-medium">
                      {t(`studio.directions.${kind}.title`)}
                    </h3>
                    <ArrowUpRight
                      size={14}
                      className="text-muted transition-colors group-hover:text-accent"
                    />
                  </div>
                  <p className="mt-1 text-micro text-muted">
                    {t(`studio.directions.${kind}.description`)}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>
        <button
          type="button"
          onClick={onDemo}
          className="group mt-5 flex items-center gap-4 rounded-xl border border-hairline bg-surface-secondary px-5 py-3 text-left transition-colors hover:border-hairline-strong hover:bg-default"
        >
          <span className="grid size-11 shrink-0 place-items-center rounded-lg border border-hairline-strong bg-surface text-accent">
            <Layers3 size={21} strokeWidth={1.5} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-label font-medium">
              {t('studio.exampleTitle')}
              <span className="rounded-sm border border-hairline-strong px-1.5 py-0.5 text-micro font-normal text-muted">
                {t('studio.exampleBadge')}
              </span>
            </span>
            <span className="mt-1 block text-caption text-muted">
              {t('studio.exampleDescription')}
            </span>
          </span>
          <ArrowRight
            size={17}
            className="shrink-0 text-muted transition-transform group-hover:translate-x-1 motion-reduce:transform-none"
          />
        </button>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-micro text-muted">
          <MousePointer2 size={12} />
          <span>{t('studio.footer')}</span>
        </div>
      </div>
    </div>
  );
}
