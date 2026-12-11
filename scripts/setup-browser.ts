/**
 * Installs the browser the checks need.
 *
 * `chrome-headless-shell` is the same Blink engine as Chrome without the browser UI, so a check
 * spawns two processes and ~85 MB instead of seven and ~545 MB. The runtime discovers the newest
 * build in the puppeteer cache on its own; this script only fills that cache.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Puppeteer's own default cache per platform, which the runtime also scans. */
const root =
  process.env['PUPPETEER_CACHE_DIR'] ??
  (process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Caches', 'puppeteer')
    : process.platform === 'win32'
      ? join(process.env['LOCALAPPDATA'] ?? homedir(), 'puppeteer')
      : join(homedir(), '.cache', 'puppeteer'));

mkdirSync(root, { recursive: true });
console.log(`chrome-headless-shell 将安装到 ${root}`);
execFileSync(
  'npx',
  ['--yes', '@puppeteer/browsers', 'install', 'chrome-headless-shell@stable', '--path', root],
  { stdio: 'inherit' },
);
console.log('安装完成；服务会自动发现缓存里最新的 shell，无需设置 CHROME_HEADLESS_SHELL_PATH。');
