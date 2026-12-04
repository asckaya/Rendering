import { Checkbox, Input } from '@heroui/react';
import { Search, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SkillInfo } from '../types';

const knownSkillNames: Record<string, string> = {
  'frontend-design': 'frontendDesign',
  'responsive-design': 'responsiveDesign',
  'svg-logo-designer': 'svgLogoDesigner',
  'extract-design-system': 'extractDesignSystem',
  'web-artifacts-builder': 'webArtifactsBuilder',
  'webapp-testing': 'webappTesting',
  'electron-development': 'electronDevelopment',
  'vercel-react-best-practices': 'vercelReactBestPractices',
  'vercel-composition-patterns': 'vercelCompositionPatterns',
  'typescript-advanced-types': 'typescriptAdvancedTypes',
  'tailwind-design-system': 'tailwindDesignSystem',
  shadcn: 'shadcn',
};

/**
 * Bundled and marketplace skills keep their real ids; only names the workspace ships with get a
 * readable title. Unknown ids are shown as-is rather than guessed.
 */
export function useSkillTitle() {
  const { t } = useTranslation();
  return (name: string) => {
    const key = knownSkillNames[name];
    return key ? t(`library.skillNames.${key}`) : name;
  };
}

export function SkillPicker({
  skills,
  designSystem,
  value,
  onChange,
  label,
}: {
  skills: readonly SkillInfo[];
  designSystem?: string;
  value: readonly string[];
  onChange: (value: string[]) => void;
  label?: string;
}) {
  const { t } = useTranslation();
  const skillTitle = useSkillTitle();
  const [query, setQuery] = useState('');
  const id = useId();
  const title = label ?? t('library.picker.label');
  const term = query.trim().toLocaleLowerCase();
  const choices = skills.filter(
    (skill) =>
      (skill.designSystems.length === 0 ||
        (designSystem !== undefined && skill.designSystems.includes(designSystem))) &&
      `${skillTitle(skill.name)} ${skill.name} ${skill.description}`
        .toLocaleLowerCase()
        .includes(term),
  );
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((name) => (
            <li
              key={name}
              className="inline-flex h-7 max-w-full items-center gap-1 rounded-sm border border-hairline bg-surface-secondary pl-2 pr-1 text-caption text-foreground"
            >
              <span className="truncate">{skillTitle(name)}</span>
              <button
                type="button"
                aria-label={t('library.picker.removeLabel', { name: skillTitle(name) })}
                className="grid size-5 shrink-0 place-items-center rounded-xs text-muted transition-colors duration-150 ease-standard hover:bg-default hover:text-foreground"
                onClick={() => onChange(value.filter((item) => item !== name))}
              >
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <search className="flex h-9 items-center gap-2 rounded-lg border border-field-border bg-field pl-2.5 pr-2 transition-colors duration-150 ease-standard has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus">
        <Search size={14} className="shrink-0 text-muted" />
        <Input
          id={id}
          type="search"
          aria-label={t('library.picker.searchLabel', { label: title })}
          className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-label shadow-none text-foreground outline-none placeholder:text-field-placeholder focus:outline-none focus:ring-0 focus:shadow-none"
          value={query}
          placeholder={t('library.picker.placeholder')}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      </search>
      <fieldset className="m-0 max-h-70 min-w-0 overflow-y-auto border-0 p-0">
        <legend className="sr-only">{title}</legend>
        {choices.map((skill) => {
          const checked = value.includes(skill.name);
          return (
            <Checkbox
              key={skill.name}
              isSelected={checked}
              onChange={(selected) =>
                onChange(
                  selected ? [...value, skill.name] : value.filter((item) => item !== skill.name),
                )
              }
              className="w-full rounded-xl border border-transparent p-3 transition-colors data-[selected]:border-accent/20 data-[selected]:bg-accent-soft hover:bg-surface-secondary"
            >
              <Checkbox.Content className="w-full items-start gap-3">
                <Checkbox.Control className="mt-0.5">
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span className="min-w-0 flex-1">
                  <strong className="block text-label font-medium text-foreground">
                    {skillTitle(skill.name)}
                  </strong>
                  <small className="mt-1 line-clamp-2 block text-caption leading-relaxed text-muted">
                    {skill.description}
                  </small>
                </span>
              </Checkbox.Content>
            </Checkbox>
          );
        })}
        {!choices.length ? (
          <p className="px-2 py-3 text-caption leading-relaxed text-muted">
            {skills.length ? t('library.picker.noMatch') : t('library.picker.empty')}
          </p>
        ) : null}
      </fieldset>
    </section>
  );
}
