import '@fontsource-variable/noto-sans-sc';
import '@fontsource-variable/roboto-mono';
import './i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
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

const root = document.getElementById('root');
if (!root) throw new Error('Rendering root element is missing');
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
