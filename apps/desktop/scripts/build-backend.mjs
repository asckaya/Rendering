import { resolve } from 'node:path';
import { build } from 'vite';

// Bundle the backend from source: the workspace package has no built output in a fresh clone.
const source = (name) => resolve(import.meta.dirname, '../../../packages/backend/src', name);

export async function buildBackend() {
  await build({
    configFile: false,
    resolve: {
      alias: {
        '@rendering/backend/contracts': source('contracts.ts'),
        '@rendering/backend': source('index.ts'),
      },
    },
    build: {
      ssr: 'electron/backend.ts',
      outDir: 'dist-main',
      target: 'node24',
      rolldownOptions: { output: { entryFileNames: 'backend.mjs' } },
    },
  });
}
if (process.argv[1] === import.meta.filename) await buildBackend();
