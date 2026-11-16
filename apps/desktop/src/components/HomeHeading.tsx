import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function HomeHeading() {
  const { t, i18n } = useTranslation();
  // `returnObjects` hands back the catalog value; memoise per language so the typewriter effect
  // does not restart on every render.
  const list = useMemo(
    () => t('home.headline', { returnObjects: true }) as string[],
    // `t` changes identity when the language changes, so the language is the real dependency.
    [t, i18n.language],
  );
  const [text, setText] = useState(list[0]);
  const [reduced, setReduced] = useState(
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    setText(list[0]);
    if (reduced) return;
    let index = 0;
    let length = list[0].length;
    let deleting = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const phrase = list[index];
      length += deleting ? -1 : 1;
      setText(phrase.slice(0, length));
      let delay = deleting ? 34 : 95;
      if (length === 0) {
        index = (index + 1) % list.length;
        deleting = false;
        delay = 420;
      } else if (length === phrase.length) {
        deleting = true;
        delay = 3400;
      }
      timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, 3600);
    return () => clearTimeout(timer);
  }, [reduced, list]);
  return (
    <div className="min-w-0">
      <h1
        className="min-h-[2.7em] text-balance text-[clamp(1.75rem,3.5cqi,2.25rem)] font-semibold leading-[1.35] tracking-[-0.045em] text-foreground @min-[740px]:min-h-[1.35em]"
        aria-label={list[0]}
      >
        <span aria-hidden="true">
          {text}
          {reduced ? null : (
            <i className="ml-0.5 inline-block h-[1.05em] w-[1.5px] translate-y-[0.13em] animate-[caret_1.1s_steps(2,end)_infinite] bg-accent" />
          )}
        </span>
      </h1>
      <p className="mt-3 text-pretty text-body text-muted">{t('home.subtitle')}</p>
    </div>
  );
}
