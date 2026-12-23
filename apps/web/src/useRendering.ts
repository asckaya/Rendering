import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { api, stream } from './api';
import i18n from './i18n';
import type {
  ActiveRun,
  ComposerActivity,
  ProjectInfo,
  RenderingEvent,
  RunRecord,
  RunView,
  StreamEvent,
  TaskOptions,
} from './types';
export interface SendLifecycle {
  pending: (clientId: string) => void;
  accepted: (id: string, clientId: string) => void;
  rejected: (clientId: string) => void;
}

function message(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}
/**
 * Deltas of one step arrive dozens of times a second. The transcript only concatenates their text,
 * so adjacent deltas of the same step collapse into one event: streaming costs one string instead
 * of thousands of objects per step.
 */
function appendEvents(
  events: readonly RenderingEvent[],
  additions: readonly RenderingEvent[],
): RenderingEvent[] {
  const next = [...events];
  for (const event of additions) {
    const last = next.at(-1);
    if (event.type === 'agent:delta' && last?.type === 'agent:delta' && last.step === event.step)
      next[next.length - 1] = { ...last, text: last.text + event.text };
    else next.push(event);
  }
  return next;
}
function retainText(previous: RunView | undefined, next: RunView): RunView {
  const deltas = previous?.events.filter((event) => event.type === 'agent:delta') ?? [];
  return deltas.length ? { ...next, events: appendEvents(next.events, deltas) } : next;
}
/** An incremental poll appends only new events; the conversation changes on a full load only. */
function mergeView(previous: RunView, next: RunView): RunView {
  return {
    ...next,
    record: { ...previous.record, ...next.record },
    events: appendEvents(previous.events, next.events),
    ...(next.conversation === undefined && previous.conversation !== undefined
      ? { conversation: previous.conversation }
      : {}),
  };
}
/** One commit per 100ms keeps markdown parsing and layout well below the frame budget. */
const STREAM_COMMIT_MS = 100;
function isTerminal(status: RunRecord['status']) {
  return status !== 'running' && status !== 'queued';
}
function sortProjects(projects: readonly ProjectInfo[]) {
  return [...projects].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.name.localeCompare(b.name),
  );
}
export function useRendering() {
  const [records, setRecords] = useState<RunRecord[]>([]);
  const [views, setViews] = useState<Record<string, RunView>>({});
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    localStorage.getItem('rendering.v1.selectedRunId'),
  );
  useEffect(() => {
    if (selectedId) localStorage.setItem('rendering.v1.selectedRunId', selectedId);
    else localStorage.removeItem('rendering.v1.selectedRunId');
  }, [selectedId]);
  const selected = useRef(selectedId);
  const viewsRef = useRef(views);
  const connectedRef = useRef(false);
  const cursors = useRef(new Map<string, number>());
  const ticks = useRef(0);
  const liveIdsRef = useRef(new Set<string>());
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [runtimeRuns, setRuntimeRuns] = useState<ActiveRun[]>([]);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [cancellingIds, setCancellingIds] = useState<string[]>([]);
  const [historyLimit, setHistoryLimit] = useState(100);
  function setError(value: string, id = selected.current) {
    setErrors((previous) => ({ ...previous, [id ?? 'home']: value }));
  }
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const controllers = useRef(new Map<string, { id: string; controller: AbortController }>());
  const selectionVersion = useRef(0);
  // Tokens arrive dozens of times a second; a markdown transcript is expensive to rebuild.
  const deltaBuffer = useRef(new Map<string, RenderingEvent[]>());
  const deltaTimer = useRef<number | null>(null);
  const flushDeltas = useCallback((urgent = false) => {
    if (deltaTimer.current !== null) {
      clearTimeout(deltaTimer.current);
      deltaTimer.current = null;
    }
    const buffered = deltaBuffer.current;
    if (buffered.size === 0) return;
    deltaBuffer.current = new Map();
    const apply = () =>
      setViews((previous) => {
        let next = previous;
        for (const [id, events] of buffered) {
          const view = next[id];
          if (!view) continue;
          next = { ...next, [id]: { ...view, events: appendEvents(view.events, events) } };
        }
        return next;
      });
    // A state transition is interruptible, so typing stays responsive while text streams in.
    if (urgent) apply();
    else startTransition(apply);
  }, []);

  const refresh = useCallback(
    async (force = false) => {
      const tick = ticks.current++;
      try {
        if (!connectedRef.current) {
          const health = await api.health();
          if (!health.ok) throw new Error(i18n.t('errors.unavailable'));
          connectedRef.current = true;
          setConnected(true);
        }
        const live = await api.active();
        const liveIds = new Set(live.map((run) => run.id));
        const vanished = [...liveIdsRef.current].filter((id) => !liveIds.has(id));
        liveIdsRef.current = liveIds;
        setRuntimeRuns(live);
        setCancellingIds((previous) => previous.filter((id) => liveIds.has(id)));

        // History and project manifests move on user actions, not on the poll's clock.
        if (force || tick === 0 || tick % 6 === 0 || vanished.length) {
          const [next, nextProjects] = await Promise.all([api.runs(historyLimit), api.projects()]);
          setRecords(next);
          setProjects(sortProjects(nextProjects));
        }

        // The run streamed in this tab is current already. Every other live run is polled
        // incrementally, so a poll costs only the events produced since the previous one.
        const streaming = new Set([...controllers.current.values()].map((entry) => entry.id));
        // A worker can finish and release its lease between polls. Fetch its final events once.
        const ids = new Set([...liveIds, ...vanished].filter((id) => !streaming.has(id)));
        const current = selected.current;
        if (current && !streaming.has(current) && !viewsRef.current[current]) ids.add(current);
        const after = new Map([...ids].map((id) => [id, cursors.current.get(id)]));
        const results = await Promise.allSettled([...ids].map((id) => api.run(id, after.get(id))));
        const loaded = results.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : [],
        );
        const failed = results.filter((result) => result.status === 'rejected');
        if (failed.length)
          setConnectionError(
            i18n.t('errors.syncFailed', {
              count: failed.length,
              list: failed.map((result) => message(result.reason)).join('; '),
            }),
          );
        else setConnectionError('');
        if (loaded.length || ids.size)
          setViews((previous) => {
            const updated = { ...previous };
            for (const view of loaded) {
              const id = view.record.id;
              const before = previous[id];
              updated[id] = !before
                ? view
                : after.get(id) === undefined
                  ? retainText(before, view)
                  : mergeView(before, view);
              cursors.current.set(id, view.cursor);
            }
            // Transcripts of runs nobody is watching are re-read on selection; keep only the record.
            for (const [id, view] of Object.entries(updated))
              if (
                !ids.has(id) &&
                !liveIds.has(id) &&
                id !== current &&
                view.events.length > 0 &&
                isTerminal(view.record.status)
              ) {
                updated[id] = { ...view, events: [] };
                cursors.current.delete(id);
              }
            return updated;
          });
        return true;
      } catch (reason) {
        connectedRef.current = false;
        setConnected(false);
        setConnectionError(message(reason));
        return false;
      } finally {
        setInitialLoading(false);
      }
    },
    [historyLimit],
  );
  useEffect(() => {
    viewsRef.current = views;
  }, [views]);
  useEffect(() => {
    // A larger history page must load on the next poll, not after the cadence tick.
    ticks.current = 0;
  }, [historyLimit]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refresh();
      if (!disposed) timer = setTimeout(() => void poll(), document.hidden ? 12000 : 5000);
    };
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [refresh]);
  useEffect(
    () => () => {
      for (const entry of controllers.current.values()) entry.controller.abort();
      if (deltaTimer.current !== null) clearTimeout(deltaTimer.current);
      deltaTimer.current = null;
      deltaBuffer.current.clear();
    },
    [],
  );

  const select = async (id: string | null) => {
    const version = ++selectionVersion.current;
    selected.current = id;
    setSelectedId(id);
    setError('');
    if (!id || [...controllers.current.values()].some((entry) => entry.id === id)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const view = await api.run(id);
      cursors.current.set(id, view.cursor);
      setViews((previous) => ({ ...previous, [id]: retainText(previous[id], view) }));
    } catch (reason) {
      if (selectionVersion.current === version) setError(message(reason));
    } finally {
      if (selectionVersion.current === version) setLoading(false);
    }
  };

  async function createProject(name: string) {
    const project = await api.createProject(name);
    setProjects((previous) => sortProjects([...previous, project]));
    return project;
  }

  async function updateProject(slug: string, patch: { name?: string; pinned?: boolean }) {
    const project = await api.updateProject(slug, patch);
    await refresh(true);
    return project;
  }

  async function deleteProject(slug: string) {
    const current = selected.current
      ? (views[selected.current]?.record ??
        records.find((record) => record.id === selected.current))
      : undefined;
    if (current?.project === slug) {
      selected.current = null;
      setSelectedId(null);
    }
    const result = await api.deleteProject(slug);
    await refresh(true);
    return result;
  }

  async function updateThread(id: string, patch: { title?: string | null; pinned?: boolean }) {
    const thread = await api.updateThread(id, patch);
    await refresh(true);
    return thread;
  }

  async function deleteThread(id: string) {
    const current = selected.current ? views[selected.current] : undefined;
    const root = current
      ? (current.conversation?.turns[0]?.id ?? current.record.threadId ?? current.record.id)
      : records.find((record) => record.id === selected.current)?.threadId;
    if (root === id) {
      selected.current = null;
      setSelectedId(null);
    }
    const result = await api.deleteThread(id);
    await refresh(true);
    return result;
  }

  async function send(
    input: string,
    project: string,
    lifecycle?: SendLifecycle,
    options: TaskOptions = {},
  ) {
    if (!connected) {
      setError(i18n.t('errors.unavailableHint'));
      return;
    }
    const controller = new AbortController();
    const previousSelection = selected.current;
    const clientId = crypto.randomUUID();
    let id: string = clientId;
    const startedAt = Date.now();
    const record: RunRecord = {
      id,

      ...(options.parentRunId
        ? {
            threadId:
              views[options.parentRunId]?.conversation?.turns[0]?.id ??
              views[options.parentRunId]?.record.threadId ??
              options.parentRunId,
            threadInput:
              views[options.parentRunId]?.conversation?.turns[0]?.input ??
              views[options.parentRunId]?.record.input,
          }
        : {}),
      input,
      project,
      userId: 'default',
      workflow: options.workflow ?? '',
      status: 'running',
      startedAt,
      endedAt: null,
      durationMs: null,
      error: null,
      summary: null,
    };
    controllers.current.set(clientId, { id, controller });
    setActiveIds((previous) => [...previous, id]);
    setViews((previous) => ({
      ...previous,
      [id]: { record, events: [], cursor: -1 },
    }));
    lifecycle?.pending(clientId);
    selected.current = id;
    setSelectedId(id);
    selectionVersion.current++;
    setLoading(false);
    setError('');
    const onEvent = (event: StreamEvent) => {
      if (controller.signal.aborted) return;
      if (event.type === 'run:id') {
        id = event.id;
        lifecycle?.accepted(id, clientId);
        const entry = controllers.current.get(clientId);
        if (entry) entry.id = id;
        setActiveIds((previous) => previous.map((key) => (key === clientId ? id : key)));
        setViews((previous) => {
          const next = {
            ...previous,
            [id]: {
              record: { ...record, id },
              events: previous[clientId]?.events ?? [],
              cursor: -1,
            },
          };
          delete next[clientId];
          return next;
        });
        if (selected.current === clientId) {
          selected.current = id;
          setSelectedId(id);
        }
        setRecords((previous) => [
          { ...record, id },
          ...previous.filter((item) => item.id !== clientId && item.id !== id),
        ]);
        void api
          .run(id)
          .then((actual) => {
            cursors.current.set(id, actual.cursor);
            setViews((previous) => {
              const view = previous[actual.record.id];
              return view
                ? {
                    ...previous,
                    [actual.record.id]: {
                      ...view,
                      record: { ...view.record, workflow: actual.record.workflow },
                      ...(actual.conversation ? { conversation: actual.conversation } : {}),
                    },
                  }
                : previous;
            });
          })
          .catch((reason) => setError(message(reason), id));
        return;
      }
      if (event.type === 'result') return;
      if (event.type === 'agent:delta') {
        const queued = deltaBuffer.current.get(id) ?? [];
        queued.push(event);
        deltaBuffer.current.set(id, queued);
        if (deltaTimer.current === null)
          deltaTimer.current = window.setTimeout(() => flushDeltas(), STREAM_COMMIT_MS);
        return;
      }
      // Anything that changes run state must see the text that arrived before it.
      flushDeltas(true);
      setViews((previous) => {
        const view = previous[id];
        if (!view) return previous;
        const status =
          event.type === 'run:paused'
            ? 'paused'
            : event.type === 'run:resumed'
              ? 'running'
              : event.type === 'run:done'
                ? 'done'
                : event.type === 'run:cancelled'
                  ? 'cancelled'
                  : event.type === 'run:fail'
                    ? 'failed'
                    : event.type === 'run:queued'
                      ? 'queued'
                      : event.type === 'run:start'
                        ? 'running'
                        : view.record.status;
        return {
          ...previous,
          [id]: {
            ...view,
            ...(event.type === 'run:memory'
              ? {
                  conversation: {
                    task: event.task,
                    turns: event.turns,
                    ...(event.parentRunId ? { parentRunId: event.parentRunId } : {}),
                  },
                }
              : {}),
            record: {
              ...view.record,
              status,
              ...(event.type === 'run:done'
                ? {
                    durationMs: event.ms,
                    endedAt: Date.now(),
                    ...(event.usage === undefined ? {} : { usage: event.usage }),
                  }
                : {}),
              ...(event.type === 'run:fail' ? { error: event.error } : {}),
            },
            events: [...view.events, event],
          },
        };
      });
    };
    try {
      await stream(input, project, controller.signal, onEvent, options);
      const view = await api.run(id);
      cursors.current.set(id, view.cursor);
      setViews((previous) => ({ ...previous, [id]: retainText(previous[id], view) }));
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(message(reason), id === clientId ? previousSelection : id);
      // A dropped connection is not a failed run; once the service returns an id, history reconciles the real state.
      if (id === clientId) {
        lifecycle?.rejected(clientId);
        setRecords((previous) => previous.filter((item) => item.id !== clientId));
        setViews((previous) => {
          const next = { ...previous };
          delete next[clientId];
          return next;
        });
        cursors.current.delete(clientId);
        if (selected.current === clientId) {
          selected.current = previousSelection;
          setSelectedId(previousSelection);
        }
      }
    } finally {
      controllers.current.delete(clientId);
      setActiveIds((previous) => previous.filter((key) => key !== id && key !== clientId));
      await refresh(true);
    }
  }

  async function answer(view: RunView, answers: Record<string, string>) {
    setError('');
    const question = view.events.findLast((event) => event.type === 'question:asked');
    await api.answer(
      view.record.id,
      answers,
      question?.type === 'question:asked' ? question.formId : undefined,
    );
    if (!activeIds.includes(view.record.id) && selected.current === view.record.id)
      await select(view.record.id);
  }
  async function resume(view: RunView) {
    setError('');
    try {
      await api.resume(view.record.id);
      await refresh(true);
      if (selected.current === view.record.id) await select(view.record.id);
    } catch (reason) {
      setError(message(reason), view.record.id);
    }
  }
  // Live records carry fresh status; the history row owns the thread identity a poll omits.
  const runs = records.map((record) => {
    const liveRecord = views[record.id]?.record;
    return liveRecord
      ? {
          ...liveRecord,
          threadId: record.threadId,
          threadInput: record.threadInput,
          threadTitle: record.threadTitle,
        }
      : record;
  });
  const live = runtimeRuns.find((run) => run.id === selectedId);
  const local = [...controllers.current.entries()].find(([, entry]) => entry.id === selectedId);
  const currentView = selectedId ? views[selectedId] : undefined;
  const terminal =
    currentView && !['running', 'queued', 'paused'].includes(currentView.record.status);
  const busy =
    !terminal &&
    (currentView?.record.status === 'paused' ||
      live !== undefined ||
      (selectedId !== null && activeIds.includes(selectedId)));
  const activity: ComposerActivity = !busy
    ? 'idle'
    : local && local[0] === local[1].id
      ? 'submitting'
      : live?.cancelRequested || (selectedId !== null && cancellingIds.includes(selectedId))
        ? 'stopping'
        : 'running';
  async function stop() {
    const id = selected.current;
    if (!id || activity === 'submitting' || activity === 'stopping' || !busy) return;
    setCancellingIds((previous) => [...previous, id]);
    try {
      await api.cancel(id);
      await refresh(true);
    } catch (reason) {
      setError(message(reason), id);
      setCancellingIds((previous) => previous.filter((key) => key !== id));
    }
  }
  return {
    runs,
    projects,
    createProject,
    updateProject,
    deleteProject,
    updateThread,
    deleteThread,
    needsInput: Object.values(views)
      .filter((view) => {
        const question = view.events.findLast((event) => event.type === 'question:asked');
        return (
          ['running', 'paused'].includes(view.record.status) &&
          question?.type === 'question:asked' &&
          !view.events.some(
            (event) =>
              (event.type === 'question:answered' || event.type === 'question:skipped') &&
              event.formId === question.formId,
          )
        );
      })
      .map((view) => view.record.id),
    view: selectedId ? views[selectedId] : undefined,
    selectedId,
    connected,
    connectionError,
    error: errors[selectedId ?? 'home'] ?? '',
    loading,
    initialLoading,
    refresh,
    select,
    send,
    answer,
    resume,
    busyId: busy ? selectedId : null,
    activity,
    controllable:
      live !== undefined || local !== undefined || currentView?.record.status === 'paused',
    hasMoreHistory: records.length >= historyLimit,
    loadMoreHistory: () => setHistoryLimit((value) => value + 100),
    clearError: () => setError(''),
    stop,
  };
}
