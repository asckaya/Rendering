import { Plus, X } from 'lucide-react';

export function InstructionEditor({
  value,
  onChange,
}: {
  value: readonly string[];
  onChange: (value: string[]) => void;
}) {
  const rows = value.length ? value : [''];
  return (
    <div className="instruction-editor">
      {rows.map((item, index) => (
        <div className="instruction-row" key={index}>
          <textarea
            required={value.length > 0}
            aria-label={`设计要求 ${index + 1}`}
            rows={2}
            maxLength={2000}
            placeholder="例如：优先复用已有组件，支持键盘操作"
            value={item}
            onChange={(event) => {
              const next = [...value];
              next[index] = event.target.value;
              onChange(next.every((entry) => !entry.trim()) ? [] : next);
            }}
          />
          {value.length ? (
            <button
              type="button"
              className="icon-button"
              aria-label={`移除设计要求 ${index + 1}`}
              onClick={() => onChange(value.filter((_, position) => position !== index))}
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
      ))}
      <button
        type="button"
        className="settings-add"
        disabled={!value.length || !value[value.length - 1].trim()}
        onClick={() => onChange([...value, ''])}
      >
        <Plus size={14} />
        添加一条要求
      </button>
    </div>
  );
}
