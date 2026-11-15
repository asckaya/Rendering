import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import type { Metadata } from './types';

export function useMetadata(connected: boolean) {
  const [data, setData] = useState<Metadata | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api.metadata());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (connected) void refresh();
  }, [connected, refresh]);
  return { data, loading, error, refresh };
}
