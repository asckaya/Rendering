import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type SupportedLanguage, setLanguage } from '../../i18n';
import { cn } from '../../lib/utils';

/** One control, two languages: the label always shows the target language. */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const current: SupportedLanguage = i18n.language === 'en-US' ? 'en-US' : 'zh-CN';
  const next: SupportedLanguage = current === 'zh-CN' ? 'en-US' : 'zh-CN';

  return (
    <button
      type="button"
      onClick={() => void setLanguage(next)}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-micro text-muted',
        'transition-colors duration-150 hover:bg-default hover:text-foreground',
        className,
      )}
      title={t('nav.switchLanguage')}
      aria-label={t('nav.switchLanguage')}
    >
      <Globe size={12} strokeWidth={1.8} className="opacity-80" />
      {/* Language names stay in their own language; translating an endonym makes it harder to find. */}
      <span>{next === 'en-US' ? 'English' : '简体中文'}</span>
    </button>
  );
}
