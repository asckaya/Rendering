import { useState } from 'react';
import type { EditableExpert } from './components/ExpertSettings';

/** The example workspace owns a session-only draft; it never reaches /settings. */
export function useDemoExperts() {
  const [draft, setDraft] = useState<EditableExpert[] | null>(null);
  const [baseline, setBaseline] = useState<EditableExpert[] | null>(null);
  const [notice, setNotice] = useState('');
  return {
    draft,
    baseline,
    notice,
    update(value: EditableExpert[]) {
      setDraft(value);
      setNotice('');
    },
    apply(value: EditableExpert[]) {
      setBaseline(value);
      setDraft(null);
      setNotice('示例改动已应用，仅在本次示例会话生效。');
    },
    reset() {
      setDraft(null);
      setNotice('');
    },
  };
}
export type DemoExpertsState = ReturnType<typeof useDemoExperts>;
