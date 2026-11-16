import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [tailwindcss(), react()],
  // 只跑在 Electron 45（Chromium 156）里，不需要为旧浏览器降级 CSS/JS。
  build: { target: 'chrome156', cssTarget: 'chrome156' },
  server: {
    watch: { usePolling: true, interval: 300 },
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        rewrite: (path) => path.replace(/^\/api/, ''),
        configure(proxy) {
          proxy.on('proxyReq', (request) => {
            try {
              const token = readFileSync(
                resolve(import.meta.dirname, '../../.rendering/projects/server-token'),
                'utf8',
              ).trim();
              request.setHeader('Authorization', `Bearer ${token}`);
            } catch {
              /* Backend has not started yet. */
            }
          });
        },
      },
    },
  },
});
