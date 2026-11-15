import { spawn } from 'node:child_process';
import electron from 'electron';
import { createServer } from 'vite';
import { buildBrand } from './brand-assets.mjs';
import { buildBackend } from './build-backend.mjs';

await buildBrand();
await buildBackend();
const server = await createServer();
await server.listen();
server.printUrls();
const child = spawn(electron, ['.'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    RENDERING_RENDERER_URL:
      server.resolvedUrls.local[0] + (process.argv.includes('--demo') ? '?demo=1' : ''),
  },
});
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  child.kill('SIGTERM');
  await server.close();
}
child.on('exit', async (code) => {
  await close();
  process.exit(code ?? 0);
});
process.on('SIGINT', close);
process.on('SIGTERM', close);
