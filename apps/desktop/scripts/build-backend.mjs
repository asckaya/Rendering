import { build } from 'vite';

export async function buildBackend() {
  await build({
    configFile: false,
    build: {
      ssr: 'electron/backend.ts',
      outDir: 'dist-main',
      target: 'node24',
      rolldownOptions: { output: { entryFileNames: 'backend.mjs' } },
    },
  });
}
if (process.argv[1] === import.meta.filename) await buildBackend();
