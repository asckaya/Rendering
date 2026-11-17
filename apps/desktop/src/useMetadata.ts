import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Metadata } from './types';

/** Catalog reads: experts, skills, workflows, themes. Cached once per connect. */
export function useMetadata(connected: boolean) {
  const query = useQuery<Metadata>({
    queryKey: ['metadata'],
    queryFn: () => api.metadata(),
    enabled: connected,
  });

  return {
    data: query.data ?? null,
    loading: query.isFetching,
    error: query.error instanceof Error ? query.error.message : '',
    refresh: async () => {
      await query.refetch();
    },
  };
}
