import '@fontsource-variable/geist';
import './i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Rendering root element is missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
