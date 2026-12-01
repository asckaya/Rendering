import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

const languages = ['zh-CN', 'en-US'] as const;
export type SupportedLanguage = (typeof languages)[number];

/*
 * Catalogs are split per namespace: `locales/<language>/<namespace>.json`.
 * A new screen adds its own file and needs no registry edit, and parallel work never edits one
 * shared catalog.
 */
const catalogs = import.meta.glob<{ default: Record<string, unknown> }>('./locales/*/*.json', {
  eager: true,
});

function resourcesFor(language: string) {
  // `app.json` holds the shared root keys; every other file is a namespace of its own.
  const translation: Record<string, unknown> = {};
  for (const [path, module] of Object.entries(catalogs)) {
    const [, folder, file] = path.match(/\.\/locales\/([^/]+)\/([^/]+)\.json$/) ?? [];
    if (folder !== language || !file) continue;
    if (file === 'app') Object.assign(translation, module.default);
    else translation[file] = module.default;
  }
  return translation;
}

function isSupported(value: string | null | undefined): value is SupportedLanguage {
  return !!value && (languages as readonly string[]).includes(value);
}

function detectLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const saved = localStorage.getItem('rendering.v1.language');
    if (isSupported(saved)) return saved;
  } catch {
    // Storage can be unavailable; the system language still decides.
  }
  const system = typeof navigator === 'undefined' ? '' : navigator.language;
  return system.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

const initialLanguage = detectLanguage();

void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(
    languages.map((language) => [language, { translation: resourcesFor(language) }]),
  ),
  lng: initialLanguage,
  fallbackLng: 'zh-CN',
  supportedLngs: [...languages],
  interpolation: { escapeValue: false },
  returnNull: false,
});

function syncDocumentLanguage(language: string) {
  // The same module is imported by node-side tests, where there is no document.
  if (typeof document === 'undefined') return;
  document.documentElement.lang = language;
  document.documentElement.dir = 'ltr';
  document.title = i18n.t('app.title');
}
syncDocumentLanguage(i18n.language);
i18n.on('languageChanged', syncDocumentLanguage);

export function setLanguage(language: SupportedLanguage) {
  if (typeof window === 'undefined') return i18n.changeLanguage(language);
  try {
    localStorage.setItem('rendering.v1.language', language);
  } catch {
    // The choice still applies to this session.
  }
  return i18n.changeLanguage(language);
}

export default i18n;
