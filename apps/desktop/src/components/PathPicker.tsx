import { FolderOpen, X } from 'lucide-react';
import { useState } from 'react';

export function PathPicker({
  value,
  onChange,
  kind,
  id,
  'aria-describedby': describedBy,
}: {
  value: string;
  onChange: (value: string | undefined) => void;
  kind: 'tokens-file' | 'skill-directory';
  id?: string;
  'aria-describedby'?: string;
}) {
  const [error, setError] = useState('');
  return (
    <span className="path-picker">
      <span className="path-picker-control">
        <input
          id={id}
          aria-describedby={describedBy}
          value={value}
          readOnly
          placeholder={kind === 'skill-directory' ? '选择一个技能文件夹' : '尚未选择文件'}
          title={value}
        />
        <button
          type="button"
          className="secondary-button"
          disabled={!window.rendering}
          onClick={async () => {
            try {
              const path = await window.rendering?.selectPath(kind);
              if (path) {
                onChange(path);
                setError('');
              }
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : String(reason));
            }
          }}
        >
          <FolderOpen size={14} />
          {value ? '更换' : kind === 'skill-directory' ? '选择文件夹' : '选择文件'}
        </button>
        {value ? (
          <button
            type="button"
            className="icon-button"
            aria-label="移除所选文件"
            onClick={() => onChange(undefined)}
          >
            <X size={14} />
          </button>
        ) : null}
      </span>
      {!window.rendering ? <small>请在桌面客户端中选择本机文件。</small> : null}
      {error ? (
        <small className="form-error" role="alert">
          {error}
        </small>
      ) : null}
    </span>
  );
}
