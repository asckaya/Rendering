import { useState } from 'react';
import type { EditableExpert } from './components/ExpertSettings';
import i18n from './i18n';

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
      setNotice(i18n.t('errors.demoApplied'));
    },
    reset() {
      setDraft(null);
      setNotice('');
    },
  };
}
export type DemoExpertsState = ReturnType<typeof useDemoExperts>;
