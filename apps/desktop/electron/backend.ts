import { join } from 'node:path';
import { loadConfig, serve } from '@rendering/backend';
import defaults from '../../../rendering.config';

/**
 * The desktop shell owns one server, the same one a browser would talk to.
 * There is no second routing layer here: Electron loads the renderer from this origin,
 * so the client only ever speaks HTTP.
 */
export async function startBackend(root: string) {
  const config = await loadConfig({ cwd: root, root, values: defaults });
  return serve({
    config,
    port: 0,
    rendererDir: join(root, 'apps/desktop/dist'),
  });
}
