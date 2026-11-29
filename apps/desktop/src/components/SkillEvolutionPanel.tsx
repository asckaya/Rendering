import type { SkillEvolutionService } from '@rendering/backend/contracts';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../api';
import { useSkillAssistant } from '../useSkillAssistant';
import { Modal } from './Overlay';
import { SkillAssistantDialog } from './SkillAssistantDialog';
import { SkillContractsPanel } from './SkillContractsPanel';
import { Button } from './ui';
import { Select } from './ui/Select';

type Catalog = Awaited<ReturnType<SkillEvolutionService['catalog']>>;
type Match = Awaited<ReturnType<SkillEvolutionService['match']>>;
type Saved = Awaited<ReturnType<SkillEvolutionService['save']>>;
const field =
  'w-full rounded-lg border border-border bg-background p-2 text-label text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const stages = [
  'discover',
  'business',
  'brand',
  'ux',
  'ui',
  'implement',
  'review',
  'critique',
  'refine',
] as const;
export function SkillEvolutionPanel({
  onClose,
  onChanged,
  embedded,
  initialSkillName,
}: {
  onClose: () => void;
  onChanged: () => void;
  embedded: boolean;
  initialSkillName?: string | undefined;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [catalog, setCatalog] = useState<Catalog>();
  const [selectedName, setSelectedName] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [concepts, setConcepts] = useState<string[]>([]);
  const [selectedStages, setSelectedStages] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [updateRequest, setUpdateRequest] = useState('');
  const [manualOpen, setManualOpen] = useState(!!initialSkillName);
  const assistant = useSkillAssistant(() => {
    onChanged();
    void request<Catalog>('/library/evolution')
      .then(setCatalog)
      .catch((error) => setMessage(String(error)));
  });
  const [match, setMatch] = useState<Match>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const selected = catalog?.skills.find((s) => s.name === selectedName);
  useEffect(() => {
    let mounted = true;
    void request<Catalog>('/library/evolution')
      .then((next) => {
        if (mounted) {
          setCatalog(next);
          setSelectedName(
            initialSkillName ??
              next.skills.find((s) => s.editable)?.name ??
              next.skills[0]?.name ??
              '',
          );
        }
      })
      .catch((error) => {
        if (mounted) setMessage(String(error));
      });
    return () => {
      mounted = false;
    };
  }, [initialSkillName]);
  useEffect(() => {
    setName(selected?.editable ? selected.name : `ceair-${selected?.name ?? ''}`);
    setDescription(selected?.description ?? '');
    setBody(selected?.body ?? '');
    setConcepts([...new Set(selected?.bindings.map((b) => b.concept) ?? [])]);
    setSelectedStages([...new Set(selected?.bindings.flatMap((b) => b.stages) ?? [])]);
  }, [selected]);
  async function perform(operation: () => Promise<void>) {
    setPending(true);
    setMessage('');
    try {
      await operation();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(false);
    }
  }
  function toggle(values: string[], value: string) {
    return values.includes(value) ? values.filter((v) => v !== value) : [...values, value];
  }
  return (
    <>
      <SkillAssistantDialog assistant={assistant} />
      <Modal
        title={t('skillEvolution.title')}
        embedded={embedded}
        onClose={onClose}
        className="h-[min(820px,calc(100dvh-40px))] w-[min(1100px,calc(100vw-40px))] [&>div]:h-full"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-6 max-[680px]:p-4">
            <div className="flex flex-wrap items-center gap-3">
              <Button onPress={onClose}>{t('skillEvolution.back')}</Button>
              <p className="min-w-0 flex-1 text-label text-muted">
                {t('skillEvolution.editorHint')}
              </p>
            </div>
            <section className="space-y-3 rounded-xl border border-border p-4">
              <h3 className="text-section font-semibold">{t('skillAssistant.autoTitle')}</h3>
              <label className="block text-label">
                {t('skillAssistant.requestLabel')}
                <textarea
                  className={`${field} min-h-24`}
                  value={updateRequest}
                  disabled={assistant.busy}
                  onChange={(event) => setUpdateRequest(event.target.value)}
                  placeholder={t('skillAssistant.example')}
                />
              </label>
              <Button
                variant="accent"
                isDisabled={assistant.busy || !updateRequest.trim()}
                onPress={() => assistant.open(updateRequest.trim())}
              >
                {t('skillAssistant.generate')}
              </Button>
              <p className="text-caption text-muted">{t('skillAssistant.autoHint')}</p>
            </section>
            <details className="rounded-xl border border-border p-4">
              <summary className="cursor-pointer text-label font-medium">
                {t('skillContracts.advanced')}
              </summary>
              <div className="mt-4">
                <SkillContractsPanel />
              </div>
            </details>
            <details
              className="rounded-xl border border-border p-4"
              open={manualOpen}
              onToggle={(event) => setManualOpen(event.currentTarget.open)}
            >
              <summary className="cursor-pointer text-label font-medium">
                {t('skillAssistant.manual')}
              </summary>
              <div className="mt-4 space-y-5">
                <div className="space-y-2">
                  <label htmlFor={`${id}-skill`} className="text-label">
                    {t('skillEvolution.skill')}
                  </label>
                  <Select
                    id={`${id}-skill`}
                    value={selectedName}
                    disabled={pending}
                    onChange={setSelectedName}
                    options={
                      catalog?.skills.map((s) => ({
                        value: s.name,
                        label: `${s.name} · ${s.version}`,
                      })) ?? []
                    }
                  />
                </div>
                {selected ? (
                  <>
                    <div className="space-y-1">
                      <h3 className="text-section font-semibold">
                        {t('skillEvolution.editorTitle')}
                      </h3>
                      <p id={`${id}-editor-hint`} className="text-caption text-muted">
                        {t('skillEvolution.bodyHint')}
                      </p>
                    </div>
                    <label className="block text-label">
                      {t('skillEvolution.body')}
                      <textarea
                        className={`${field} min-h-64 resize-y font-mono leading-relaxed`}
                        rows={14}
                        aria-describedby={`${id}-editor-hint`}
                        value={body}
                        disabled={pending}
                        onChange={(e) => setBody(e.target.value)}
                      />
                    </label>
                    <details className="rounded-xl border border-border p-4">
                      <summary className="cursor-pointer text-label font-medium">
                        {t('skillEvolution.basics')}
                      </summary>
                      <div className="mt-4 space-y-4">
                        <label className="block text-label">
                          {t('skillEvolution.name')}
                          <input
                            className={field}
                            value={name}
                            disabled={pending}
                            onChange={(e) => setName(e.target.value)}
                          />
                        </label>
                        <label className="block text-label">
                          {t('skillEvolution.description')}
                          <input
                            className={field}
                            value={description}
                            disabled={pending}
                            onChange={(e) => setDescription(e.target.value)}
                          />
                        </label>
                      </div>
                    </details>
                    <details
                      className="rounded-xl border border-border p-4"
                      open={!concepts.length || !selectedStages.length}
                    >
                      <summary className="cursor-pointer text-label font-medium">
                        {t('skillEvolution.semanticSettings', {
                          concepts: concepts.length,
                          stages: selectedStages.length,
                        })}
                      </summary>
                      <div className="mt-4 space-y-4">
                        <fieldset
                          className="space-y-3 rounded-xl border border-border p-4"
                          disabled={pending}
                        >
                          <legend className="px-1 text-label">
                            {t('skillEvolution.concepts')}
                          </legend>
                          {catalog?.ontology?.concepts.map((c) => (
                            <label key={c.id} className="flex items-start gap-3 text-label">
                              <input
                                type="checkbox"
                                className="mt-1 accent-accent"
                                checked={concepts.includes(c.id)}
                                onChange={() => setConcepts((old) => toggle(old, c.id))}
                              />
                              <span>
                                <strong>{c.label}</strong>
                                <span className="mt-1 block text-caption text-muted">
                                  {c.definition}
                                </span>
                                {concepts.includes(c.id) && c.properties.length ? (
                                  <span className="mt-1 block text-caption">
                                    {c.properties.map((p) => `${p.name}：${p.meaning}`).join('；')}
                                  </span>
                                ) : null}
                              </span>
                            </label>
                          ))}
                        </fieldset>
                        <fieldset
                          className="space-y-2 rounded-xl border border-border p-4"
                          disabled={pending}
                        >
                          <legend className="px-1 text-label">
                            {t('skillEvolution.stageLabel')}
                          </legend>
                          <div className="flex flex-wrap gap-4">
                            {stages.map((stage) => (
                              <label
                                key={stage}
                                className="inline-flex items-center gap-2 text-label"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedStages.includes(stage)}
                                  onChange={() => setSelectedStages((old) => toggle(old, stage))}
                                />
                                {t(`skillEvolution.stages.${stage}`)}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                      </div>
                    </details>
                  </>
                ) : null}
              </div>
            </details>
            <details className="rounded-xl border border-border p-4">
              <summary className="cursor-pointer text-label font-medium">
                {t('skillEvolution.matchTitle')}
              </summary>
              <div className="mt-4">
                <section className="space-y-3 rounded-xl border border-border p-4">
                  <h3 className="text-body font-medium">{t('skillEvolution.matchTitle')}</h3>
                  <label className="block text-label">
                    {t('skillEvolution.query')}
                    <input
                      className={field}
                      value={query}
                      disabled={pending}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setMatch(undefined);
                      }}
                    />
                  </label>
                  <Button
                    isDisabled={pending || !query.trim()}
                    onPress={() =>
                      void perform(async () => {
                        setMatch(await request<Match>('/library/evolution/match', { text: query }));
                      })
                    }
                  >
                    {t('skillEvolution.match')}
                  </Button>
                  <p className="text-caption text-muted">{t('skillEvolution.matchNote')}</p>
                  {match ? (
                    <div className="space-y-2 text-label">
                      <p>
                        {match.concepts
                          .map(
                            (concept) =>
                              catalog?.ontology?.concepts.find((c) => c.id === concept)?.label ??
                              concept,
                          )
                          .join(' / ') || t('skillEvolution.noMatch')}
                      </p>
                      {Object.entries(match.byStage).map(([stage, names]) => (
                        <p key={stage}>
                          {t(`skillEvolution.stages.${stage as (typeof stages)[number]}`)} →{' '}
                          {names.join(' / ')}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </section>{' '}
              </div>
            </details>
          </div>
          {manualOpen ? (
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-hairline bg-canvas px-6 py-4 max-[680px]:px-4">
              <p role="status" aria-live="polite" className="min-w-0 flex-1 text-label">
                {pending
                  ? t('skillEvolution.pending')
                  : message ||
                    (!concepts.length || !selectedStages.length
                      ? t('skillEvolution.missingBindings')
                      : t('skillEvolution.saveHint'))}
              </p>
              {selected ? (
                <>
                  <Button
                    variant="accent"
                    isDisabled={
                      pending ||
                      !name.trim() ||
                      !body.trim() ||
                      !description.trim() ||
                      !concepts.length ||
                      !selectedStages.length
                    }
                    onPress={() =>
                      void perform(async () => {
                        const saved = await request<Saved>('/library/evolution/save', {
                          name,
                          sourceName: selected.name,
                          description,
                          body,
                          expectedHash: selected.hash,
                          concepts,
                          stages: selectedStages,
                        });
                        const next = await request<Catalog>('/library/evolution');
                        setCatalog(next);
                        setSelectedName(saved.name);
                        onChanged();
                        setMessage(t('skillEvolution.done', { path: saved.path }));
                      })
                    }
                  >
                    {t('skillEvolution.save')}
                  </Button>{' '}
                </>
              ) : null}
            </footer>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
