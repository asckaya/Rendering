import { Check, Search, X } from 'lucide-react';
import { useId, useState } from 'react';
import type { SkillInfo } from '../types';

const titles: Record<string, string> = {
  'frontend-design': '界面视觉设计',
  'responsive-design': '响应式布局',
  'svg-logo-designer': 'SVG 标志设计',
  'extract-design-system': '提取设计系统',
  'web-artifacts-builder': '页面与组件构建',
  'webapp-testing': '页面与交互测试',
  'electron-development': 'Electron 客户端开发',
  'vercel-react-best-practices': 'React 最佳实践',
  'vercel-composition-patterns': 'React 组件组合',
  'typescript-advanced-types': 'TypeScript 类型设计',
  'tailwind-design-system': 'Tailwind 设计系统',
  shadcn: 'shadcn 组件设计',
};
export const skillTitle = (name: string) => titles[name] ?? name;

export function SkillPicker({
  skills,
  value,
  onChange,
  label = '选择技能',
}: {
  skills: readonly SkillInfo[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  label?: string;
}) {
  const [query, setQuery] = useState('');
  const id = useId();
  const term = query.trim().toLocaleLowerCase();
  const choices = skills.filter((skill) =>
    `${skillTitle(skill.name)} ${skill.name} ${skill.description}`
      .toLocaleLowerCase()
      .includes(term),
  );
  return (
    <section className="skill-picker" aria-label={label}>
      {value.length ? (
        <div className="selected-skills">
          {value.map((name) => (
            <span key={name}>
              {skillTitle(name)}
              <button
                type="button"
                aria-label={`移除${skillTitle(name)}`}
                onClick={() => onChange(value.filter((item) => item !== name))}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <search className="skill-search">
        <Search size={15} />
        <input
          id={id}
          type="search"
          aria-label={`搜索${label}`}
          value={query}
          placeholder="搜索技能名称或用途"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      </search>
      <div className="skill-choices">
        {choices.map((skill) => (
          <label key={skill.name} className={value.includes(skill.name) ? 'checked' : ''}>
            <input
              type="checkbox"
              checked={value.includes(skill.name)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...value, skill.name]
                    : value.filter((item) => item !== skill.name),
                )
              }
            />
            <span className="choice-check" aria-hidden="true">
              {value.includes(skill.name) ? <Check size={12} /> : null}
            </span>
            <span>
              <strong>{skillTitle(skill.name)}</strong>
              <small title={skill.description}>{skill.description}</small>
            </span>
          </label>
        ))}
        {!choices.length ? (
          <p className="picker-empty">
            {skills.length ? '没有找到匹配的技能，换个关键词试试。' : '技能库目前为空。'}
          </p>
        ) : null}
      </div>
    </section>
  );
}
