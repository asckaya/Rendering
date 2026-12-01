import type { TFunction } from 'i18next';

/** Status and duration are the two values every run surface formats the same way. */
export function statusLabel(status: string, t: TFunction) {
  return t(`status.${status}`);
}

export function duration(ms: number | null, t: TFunction) {
  if (ms === null) return t('duration.running');
  return ms < 60_000
    ? t('duration.seconds', { count: Math.max(1, Math.round(ms / 1000)) })
    : t('duration.minutes', {
        minutes: Math.floor(ms / 60_000),
        seconds: Math.round((ms % 60_000) / 1000),
      });
}
