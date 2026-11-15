import type { EditableSettings, SettingsSnapshot } from '@rendering/backend/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from './api';

export function useSettings(connected: boolean) {
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [draft, setDraft] = useState<EditableSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [nameEditing, setNameEditingState] = useState(false);
  const [editVersion, setEditVersion] = useState(0);
  const unsaved = useRef(false);
  const lastSnapshot = useRef<SettingsSnapshot | null>(null);
  const setNameEditing = useCallback((value: boolean) => {
    if (value) unsaved.current = true;
    setNameEditingState(value);
  }, []);
  const refresh = useCallback(async (discard = false) => {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await request<SettingsSnapshot>('/settings');
      if (!discard && unsaved.current && lastSnapshot.current) {
        setSnapshot((previous) =>
          previous
            ? { ...previous, catalog: result.catalog, credentials: result.credentials }
            : previous,
        );
        if (result.revision !== lastSnapshot.current.revision)
          setError('偏好已在其他位置更新。请先撤销本地修改，再读取最新偏好。');
        return;
      }
      lastSnapshot.current = result;
      unsaved.current = false;
      setSnapshot(result);
      setDraft(result.settings);
      setEditVersion((version) => version + 1);
      setNameEditingState(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (connected) void refresh();
  }, [connected, refresh]);
  function update<K extends keyof EditableSettings>(key: K, value: EditableSettings[K]) {
    unsaved.current = true;
    setDraft((previous) => (previous ? { ...previous, [key]: value } : previous));
    setNotice('');
  }
  async function save() {
    if (!snapshot || !draft || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await request<SettingsSnapshot>('/settings', {
        revision: snapshot.revision,
        settings: draft,
      });
      setSnapshot(result);
      setDraft(result.settings);
      lastSnapshot.current = result;
      unsaved.current = false;
      setNotice('已保存，新的设计会使用这些偏好。');
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setSaving(false);
    }
  }
  function renameModel(index: number, next: string) {
    const model = draft?.models?.[index];
    if (!model) throw new Error('正在编辑的模型已不存在');
    if (
      !next.trim() ||
      draft?.models?.some((item, position) => position !== index && item.alias === next)
    ) {
      setError('请为模型填写一个不重复的名称。');
      return;
    }
    const previous = model.alias;
    unsaved.current = true;
    setDraft((value) =>
      value
        ? {
            ...value,
            models: value.models?.map((model, position) =>
              position === index ? { ...model, alias: next } : model,
            ),
            experts: value.experts?.map((expert) =>
              expert.model === previous ? { ...expert, model: next } : expert,
            ),
          }
        : value,
    );
    setNotice('');
    setError('');
  }
  function credentialSaved(provider: string) {
    setSnapshot((value) =>
      value
        ? {
            ...value,
            credentials: value.credentials.map((item) =>
              item.provider === provider ? { ...item, configured: true } : item,
            ),
          }
        : value,
    );
    setNotice('连接密钥已保存。');
  }
  return {
    snapshot,
    draft,
    loading,
    saving,
    error,
    notice,
    refresh,
    save,
    update,
    renameModel,
    credentialSaved,
    setError,
    setNameEditing,
    editVersion,
    dirty:
      nameEditing ||
      (snapshot && draft ? JSON.stringify(snapshot.settings) !== JSON.stringify(draft) : false),
    reset: () => {
      setDraft(snapshot?.settings ?? null);
      setError('');
      setNotice('');
      setEditVersion((version) => version + 1);
      setNameEditingState(false);
      unsaved.current = false;
    },
  };
}
export type SettingsState = ReturnType<typeof useSettings>;
