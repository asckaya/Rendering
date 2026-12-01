import '@fontsource-variable/noto-sans-sc';
import '@fontsource-variable/roboto-mono';
import './i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ApiError, request } from './api';
import { TokenGate } from './components/TokenGate';
import './styles.css';

// Server state is read through this cache: one place for retries, staleness and invalidation.
const client = new QueryClient({
  defaultOptions: {
    queries: {
      // The backend is local and fast; a failed read is a real error, not a slow network.
      retry: 0,
      staleTime: 30_000,
      refetchOnWindowFocus: false,
    },
  },
});

/** A remote server answers 401 until the browser presents a token an admin issued. */
function Gate() {
  const [state, setState] = useState<'checking' | 'ready' | 'locked'>('checking');
  useEffect(() => {
    let cancelled = false;
    void request<{ user?: unknown }>('/session')
      .then((body) => {
        // The admin credential manages accounts; it does not belong to a person's workspace.
        if (!cancelled) setState(body.user === undefined ? 'locked' : 'ready');
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setState(error instanceof ApiError && error.status === 401 ? 'locked' : 'ready');
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (state === 'checking') return null;
  return state === 'locked' ? <TokenGate /> : <App />;
}

const root = document.getElementById('root');
if (!root) throw new Error('Rendering root element is missing');
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <Gate />
    </QueryClientProvider>
  </StrictMode>,
);
