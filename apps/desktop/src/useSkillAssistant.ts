import type {
  SkillAssistantResult,
  SkillAssistantService,
  SkillUpdateProposal,
} from '@rendering/backend/contracts';
import { useEffect, useRef, useState } from 'react';
import { request } from './api';

type Phase = 'choose' | 'generating' | 'review' | 'applying' | 'saved' | 'clarification' | 'error';
type Receipt = Awaited<ReturnType<SkillAssistantService['apply']>>;
type ContractProposal = Extract<SkillAssistantResult, { kind: 'contract-proposal' }>;
interface State {
  text: string;
  phase: Phase;
  proposal?: SkillUpdateProposal;
  message?: string | undefined;
  receipt?: Receipt;
  contract?: ContractProposal;
  contractReceipt?: { id: string; revision: string; alreadyActive: boolean };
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
      else if (result.kind === 'contract-proposal')
        setState({ text, phase: 'review', contract: result });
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
  async function revert() {
    if (!state?.receipt || applying.current) return;
    const snapshot = state;
    const version = ++operation.current;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setState({ ...snapshot, phase: 'generating', message: undefined });
    try {
      const proposal = await request<SkillUpdateProposal>(
        '/library/evolution/revert',
        { id: snapshot.receipt?.id },
        undefined,
        undefined,
        current.signal,
      );
      if (operation.current === version)
        setState({ text: proposal.text, phase: 'review', proposal });
    } catch (error) {
      if (operation.current === version && !current.signal.aborted)
        setState({ ...snapshot, message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (controller.current === current) controller.current = null;
    }
  }
  async function apply() {
    if (!state || (!state.proposal && !state.contract) || applying.current) return;
    if (
      state.contract &&
      (!state.contract.report.canActivate || !state.contract.report.affected.length)
    )
      return;
    const snapshot = state;
    applying.current = true;
    setState({ ...snapshot, phase: 'applying', message: undefined });
    try {
      if (snapshot.contract) {
        const contractReceipt = await request<NonNullable<State['contractReceipt']>>(
          '/library/evolution/contract-activate',
          { id: snapshot.contract.report.id, revision: snapshot.contract.report.revision },
        );
        setState({ ...snapshot, phase: 'saved', contractReceipt, message: undefined });
      } else {
        const receipt = await request<Receipt>('/library/evolution/apply', {
          id: snapshot.proposal?.id,
        });
        setState({ ...snapshot, phase: 'saved', receipt, message: undefined });
      }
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
    revert,
    close,
    page,
  };
}
