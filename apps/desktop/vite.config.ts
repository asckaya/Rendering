import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [tailwindcss(), react()],
  // The workspace package is consumed from source in this repository; its dist is a deploy artifact.
  resolve: {
    alias: {
      '@rendering/backend/contracts': resolve(
        import.meta.dirname,
        '../../packages/backend/src/contracts.ts',
      ),
      '@rendering/backend/preview-feedback': resolve(
        import.meta.dirname,
        '../../packages/backend/src/core/infra/preview-feedback.ts',
      ),
    },
  },
  // 只跑在 Electron 45（Chromium 156）里，不需要为旧浏览器降级 CSS/JS。
  build: {
    target: 'chrome156',
    cssTarget: 'chrome156',
    // Keep fonts as same-origin files: the workbench CSP disallows data: fonts.
    assetsInlineLimit: (path) => (/\.(woff2?|ttf|otf)$/i.test(path) ? false : undefined),
    // Split by change frequency: vendor code stays cached across app releases.
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (/node_modules\/(react-markdown|remark-|mdast-|micromark|unified|hast-)/.test(id))
            return 'markdown';
          if (id.includes('node_modules/i18next') || id.includes('node_modules/react-i18next'))
            return 'i18n';
          if (id.includes('node_modules/@tanstack/')) return 'query';
          return 'vendor';
        },
      },
    },
  },
  server: {
    watch: { usePolling: true, interval: 300 },
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
