import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { withFeedbackBridge } from '../../packages/backend/src/core/infra/preview-feedback.ts';
import { demoHtml } from './src/demo.ts';

/** Where the demo run's page is served, both by the dev server and by the built renderer. */
const DEMO_PREVIEW = 'demo/page.html';

/**
 * The demo run has no delivered file to point the preview at, and a `srcdoc` frame inherits
 * the workbench CSP, which forbids the inline feedback bridge. Serving the same page as its
 * own document leaves it under the iframe sandbox only, so the bridge runs there as well.
 */
function demoPreview(): Plugin {
  const html = () => withFeedbackBridge(demoHtml);
  return {
    name: 'rendering-demo-preview',
    configureServer(server) {
      server.middlewares.use(`/${DEMO_PREVIEW}`, (_request, response) => {
        response.setHeader('content-type', 'text/html; charset=utf-8');
        response.setHeader('cache-control', 'no-store');
        response.end(html());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: DEMO_PREVIEW, source: html() });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [tailwindcss(), react(), demoPreview()],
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
