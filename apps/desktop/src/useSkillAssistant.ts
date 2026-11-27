import type {
  SkillAssistantResult,
  SkillAssistantService,
  SkillUpdateProposal,
} from '@rendering/backend/contracts';
import { useEffect, useRef, useState } from 'react';
import { request } from './api';

type Phase = 'choose' | 'generating' | 'review' | 'applying' | 'saved' | 'clarification' | 'error';
type Receipt = Awaited<ReturnType<SkillAssistantService['apply']>>;
interface State {
  text: string;
  phase: Phase;
  proposal?: SkillUpdateProposal;
  message?: string | undefined;
  receipt?: Receipt;
}
export function useSkillAssistant(onChanged: () => void) {
  const [state, setState] = useState<State | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const operation = useRef(0);
  const continuePage = useRef<(() => void) | undefined>(undefined);
  const applying = useRef(false);
  useEffect(
    () => () => {
      operation.current++;
      controller.current?.abort();
    },
    [],
  );
  function close() {
    if (applying.current) return;
    operation.current++;
    controller.current?.abort();
    controller.current = null;
    setState(null);
    setDispatching(false);
    continuePage.current = undefined;
  }
  async function generate(text: string) {
    const version = ++operation.current;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setState({ text, phase: 'generating' });
    try {
      const result = await request<SkillAssistantResult>(
        '/library/evolution/assist',
        { text },
        undefined,
        undefined,
        current.signal,
      );
      if (operation.current !== version) return;
      if (result.kind === 'proposal')
        setState({ text, phase: 'review', proposal: result.proposal });
      else setState({ text, phase: 'clarification', message: result.message });
    } catch (error) {
      if (operation.current === version && !current.signal.aborted)
        setState({
          text,
          phase: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
    } finally {
      if (controller.current === current) controller.current = null;
    }
  }
  async function intercept(text: string, onPage: () => void): Promise<boolean> {
    const version = ++operation.current;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setDispatching(true);
    try {
      const response = await request<Awaited<ReturnType<SkillAssistantService['dispatch']>>>(
        '/library/evolution/dispatch',
        { text },
        undefined,
        undefined,
        current.signal,
      );
      if (operation.current !== version || current.signal.aborted) return true;
      if (response.kind === 'page') return false;
      continuePage.current = onPage;
      if (response.kind === 'clarify') setState({ text, phase: 'choose' });
      else void generate(text);
      return true;
    } catch (error) {
      if (operation.current === version && !current.signal.aborted)
        setState({
          text,
          phase: 'error',
          message: error instanceof Error ? error.message : String(error),
        });
      return true;
    } finally {
      if (controller.current === current) controller.current = null;
      setDispatching(false);
    }
  }
  function open(text: string) {
    continuePage.current = undefined;
    void generate(text);
  }
  async function apply() {
    if (!state?.proposal || applying.current) return;
    const snapshot = state;
    applying.current = true;
    setState({ ...snapshot, phase: 'applying', message: undefined });
    try {
      const receipt = await request<Receipt>('/library/evolution/apply', {
        id: snapshot.proposal?.id,
      });
      setState({ ...snapshot, phase: 'saved', receipt, message: undefined });
      onChanged();
    } catch (error) {
      setState({
        ...snapshot,
        phase: 'review',
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      applying.current = false;
    }
  }
  function page() {
    const next = continuePage.current;
    close();
    next?.();
  }
  return {
    state,
    dispatching,
    busy: dispatching || state?.phase === 'generating' || state?.phase === 'applying',
    canContinuePage: !!continuePage.current,
    intercept,
    open,
    generate,
    apply,
    close,
    page,
  };
}
