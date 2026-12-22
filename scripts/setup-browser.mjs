#!/usr/bin/env bun
/**
 * Install chrome-headless-shell into puppeteer's cache using the already-installed
 * @puppeteer/browsers package. No `bunx --yes` and no extra registry download is needed.
 *
 * Online / staging machine:
 *   bun scripts/setup-browser.mjs
 *   PUPPETEER_DOWNLOAD_BASE_URL=https://internal-mirror/chrome-for-testing-public bun scripts/setup-browser.mjs
 *
 * Air-gapped target: extract a prepared cache directory and set PUPPETEER_CACHE_DIR, or point
 * PUPPETEER_EXECUTABLE_PATH directly at a chrome-headless-shell binary.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
  options: {
    'cache-dir': { type: 'string' },
    'base-url': { type: 'string' },
    'build-id': { type: 'string' },
    force: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (values.help) {
  console.log(
    [
      'Usage: bun scripts/setup-browser.mjs [--cache-dir DIR] [--base-url URL] [--build-id stable] [--force]',
      '',
      'Environment:',
      '  PUPPETEER_CACHE_DIR         target cache directory (default: user puppeteer cache)',
      '  PUPPETEER_DOWNLOAD_BASE_URL alternate Chrome for Testing mirror base URL',
    ].join('\n'),
  );
  process.exit(0);
}

const backendRequire = createRequire(join(root, 'packages/backend/package.json'));
const browsersEntry = backendRequire.resolve('@puppeteer/browsers');
const browsers = await import(pathToFileURL(browsersEntry).href);
const { Browser, detectBrowserPlatform, getInstalledBrowsers, install } = browsers;

const cacheDir = resolve(
  values['cache-dir'] ??
    process.env.PUPPETEER_CACHE_DIR?.trim() ??
    (process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'puppeteer')
      : join(homedir(), '.cache', 'puppeteer')),
);
const baseUrl = values['base-url'] ?? process.env.PUPPETEER_DOWNLOAD_BASE_URL?.trim();

const existing = (await getInstalledBrowsers({ cacheDir }).catch(() => []))
  .filter((item) => item.browser === Browser.CHROMEHEADLESSSHELL)
  .sort((a, b) => b.buildId.localeCompare(a.buildId, undefined, { numeric: true }));
if (existing.length > 0 && !values.force) {
  console.log(`chrome-headless-shell already installed: ${existing[0].executablePath}`);
  process.exit(0);
}

const platform = detectBrowserPlatform();
if (!platform) throw new Error(`Unsupported platform: ${process.platform}/${process.arch}`);
const buildId =
  values['build-id'] ??
  (await browsers.resolveBuildId(Browser.CHROMEHEADLESSSHELL, platform, 'stable'));
const installed = await install({
  browser: Browser.CHROMEHEADLESSSHELL,
  buildId,
  cacheDir,
  ...(baseUrl ? { baseUrl } : {}),
});
if (!existsSync(installed.executablePath))
  throw new Error(
    `Browser installation finished without an executable: ${installed.executablePath}`,
  );
console.log(`chrome-headless-shell ${installed.buildId}: ${installed.executablePath}`);
