#!/usr/bin/env bun
/**
 * Build an offline/intranet bundle from a Bun-compiled server executable.
 *
 * The bundle contains: one self-contained server binary (no Node/pnpm/node_modules on the
 * target), static web client, product config, start scripts and chrome-headless-shell in
 * puppeteer cache layout. React/Vue prototype builds are not included: offline mode uses the
 * static HTML target, which needs no frontend toolchain.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compileServer, root } from '../compile.ts';

function platformId(platform = process.platform, arch = process.arch) {
  const os = platform === 'win32' ? 'win' : platform;
  return `${os}-${arch}`;
}

const { values } = parseArgs({
  options: {
    platform: { type: 'string' },
    bun: { type: 'string' },
    'browser-base-url': { type: 'string' },
    'browser-cache': { type: 'string' },
    out: { type: 'string', default: 'dist-offline' },
    'skip-build': { type: 'boolean', default: false },
    'skip-browser': { type: 'boolean', default: false },
    'keep-staging': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

if (values.help) {
  console.log(`Usage: bun run offline:bundle [options]

Builds a single Bun-compiled server executable and an offline intranet bundle.

Options:
  --platform <id>          target platform: linux-x64 | linux-arm64 | win-x64 | darwin-x64 | darwin-arm64
                           (default: current machine; must match the build machine)
  --bun <path>             bun executable to compile with (default: BUN_BIN or "bun")
  --browser-base-url <url> Chrome for Testing mirror for chrome-headless-shell
  --browser-cache <dir>    copy an existing puppeteer cache instead of downloading
  --out <dir>              output directory (default: dist-offline)
  --skip-build             reuse an existing apps/web/dist and installed dependencies
  --skip-browser           do not bundle chrome-headless-shell (set PUPPETEER_EXECUTABLE_PATH on target)
  --keep-staging           keep the unpacked bundle directory next to the archive
  --help                   show this help

Staging machine requirements: Bun >= 1.5.0 (workspace install, web build and server compile) and
access to a Chrome for Testing mirror or an existing browser cache. Target machine needs no
Node, pnpm, Bun, node_modules or internet.
`);
  process.exit(0);
}

const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const currentPlatform = platformId();
const targetPlatform = values.platform ?? currentPlatform;
const supported = new Set(['linux-x64', 'linux-arm64', 'win-x64', 'darwin-x64', 'darwin-arm64']);
if (!supported.has(targetPlatform))
  throw new Error(`Unsupported target platform: ${targetPlatform}`);
if (targetPlatform !== currentPlatform)
  throw new Error(
    `Build the bundle on a machine matching the target platform (${targetPlatform}); current host is ${currentPlatform}. ` +
      'The compiled executable and browser cache are platform-specific.',
  );

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    env: options.env ?? process.env,
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    shell: options.shell ?? false,
  });
  if (result.error) throw new Error(`Cannot run ${command}: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = options.capture
      ? `\n${`${result.stdout ?? ''}${result.stderr ?? ''}`.trim()}`
      : '';
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(' ')}${detail}`);
  }
  return options.capture ? `${result.stdout ?? ''}${result.stderr ?? ''}` : '';
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

async function installBrowser(stage) {
  if (!values['browser-cache'] && values['skip-browser']) return null;
  const destination = join(stage, 'browser');
  mkdirSync(destination, { recursive: true });
  if (values['browser-cache']) {
    const source = resolve(values['browser-cache']);
    if (!existsSync(source)) throw new Error(`Browser cache does not exist: ${source}`);
    cpSync(source, destination, { recursive: true, verbatimSymlinks: true });
    return { source: 'copied', cache: source };
  }
  const backendRequire = createRequire(join(root, 'packages/backend/package.json'));
  const entry = backendRequire.resolve('@puppeteer/browsers');
  const browsers = await import(pathToFileURL(entry).href);
  const {
    Browser,
    detectBrowserPlatform,
    getInstalledBrowsers,
    getVersionComparator,
    install,
    resolveBuildId,
  } = browsers;
  const platform = detectBrowserPlatform();
  if (!platform)
    throw new Error(`Unsupported browser platform: ${process.platform}/${process.arch}`);
  const buildId = await resolveBuildId(Browser.CHROMEHEADLESSSHELL, platform, 'stable');
  const baseUrl = values['browser-base-url'] ?? process.env.PUPPETEER_DOWNLOAD_BASE_URL;
  await install({
    browser: Browser.CHROMEHEADLESSSHELL,
    buildId,
    cacheDir: destination,
    ...(baseUrl ? { baseUrl } : {}),
  });
  const installed = (await getInstalledBrowsers({ cacheDir: destination }))
    .filter((item) => item.browser === Browser.CHROMEHEADLESSSHELL)
    .sort((left, right) =>
      getVersionComparator(Browser.CHROMEHEADLESSSHELL)(right.buildId, left.buildId),
    );
  if (!installed[0]) throw new Error('chrome-headless-shell installation did not produce a binary');
  return {
    buildId: installed[0].buildId,
    executable: relative(stage, installed[0].executablePath).split('\\').join('/'),
  };
}

function copyRuntimeApp(stage) {
  const appDir = join(stage, 'app');
  mkdirSync(appDir, { recursive: true });
  const required = [
    'rendering.config.ts',
    'config/workflows/page.yaml',
    'apps/web/dist/index.html',
  ];
  for (const item of required)
    if (!existsSync(join(root, item)))
      throw new Error(
        `Missing build prerequisite: ${item}. Run bun install && bun run build first.`,
      );
  cpSync(join(root, 'rendering.config.ts'), join(appDir, 'rendering.config.ts'));
  cpSync(join(root, 'config'), join(appDir, 'config'), {
    recursive: true,
    dereference: false,
    verbatimSymlinks: true,
  });
  cpSync(join(root, 'apps/web/dist'), join(appDir, 'apps/web/dist'), {
    recursive: true,
    dereference: false,
    verbatimSymlinks: true,
  });
  cpSync(join(root, 'package.json'), join(appDir, 'package.json'));
}

function writeManifest(stage, details) {
  const manifest = {
    schemaVersion: 2,
    name: 'rendering-intranet',
    version: packageJson.version,
    platform: targetPlatform,
    createdAt: new Date().toISOString(),
    runtime: 'bun-compiled',
    bunVersion: details.binary.bunVersion,
    defaultTarget: 'static-html',
    offlineEnv: 'RENDERING_OFFLINE=1',
    entries: {
      binary: `bin/${basename(details.binary.outfile)}`,
      app: 'app/',
      browser: details.browser ? 'browser/' : null,
      start: targetPlatform.startsWith('win-')
        ? 'deploy/intranet/start.ps1'
        : 'deploy/intranet/start.sh',
    },
    checksums: {
      binarySha256: sha256File(details.binary.outfile),
    },
    browser: details.browser,
  };
  writeFileSync(join(stage, 'MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

async function main() {
  const bun = values.bun ?? process.env.BUN_BIN ?? 'bun';
  if (!values['skip-build']) {
    const env = { ...process.env, HUSKY: '0' };
    run(bun, ['install', '--frozen-lockfile'], { env });
    run(bun, ['run', 'build'], { env });
  }
  const outDir = resolve(root, values.out);
  const stage = join(outDir, `rendering-intranet-${packageJson.version}-${targetPlatform}`);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });

  console.log('[offline] compiling Bun server binary');
  const binary = await compileServer({
    outfile: join(
      stage,
      'bin',
      `rendering-server${targetPlatform.startsWith('win-') ? '.exe' : ''}`,
    ),
    ...(values.bun ? { bun: values.bun } : {}),
  });
  console.log(
    `[offline] binary: ${(statSync(binary.outfile).size / 1024 / 1024).toFixed(1)} MiB (Bun ${binary.bunVersion})`,
  );
  if (!existsSync(join(stage, 'bin', 'photon_rs_bg.wasm')))
    throw new Error('Compiled bundle is missing bin/photon_rs_bg.wasm');
  for (const dir of ['cmaps', 'standard_fonts'])
    if (!existsSync(join(stage, 'bin', 'pdfjs', dir)))
      throw new Error(`Compiled bundle is missing bin/pdfjs/${dir}`);

  console.log('[offline] copying static client, product config and deploy scripts');
  copyRuntimeApp(stage);
  const deployTemplate = join(root, 'deploy', 'intranet');
  if (!existsSync(deployTemplate))
    throw new Error('Missing deploy/intranet start scripts in the repository');
  mkdirSync(join(stage, 'deploy'), { recursive: true });
  cpSync(deployTemplate, join(stage, 'deploy', 'intranet'), { recursive: true });
  for (const script of ['start.sh', 'smoke.sh']) {
    const path = join(stage, 'deploy', 'intranet', script);
    if (existsSync(path) && process.platform !== 'win32') chmodSync(path, 0o755);
  }

  console.log('[offline] bundling chrome-headless-shell');
  const browser = await installBrowser(stage);
  if (!browser)
    console.warn(
      '[offline] browser skipped: page checks will require PUPPETEER_EXECUTABLE_PATH on the target',
    );

  const manifest = writeManifest(stage, { binary, browser });
  const archivePath = join(outDir, `${basename(stage)}.tar.gz`);
  rmSync(archivePath, { force: true });
  console.log('[offline] creating archive');
  run('tar', ['-czf', archivePath, '-C', outDir, basename(stage)]);
  const archiveSha = sha256File(archivePath);
  writeFileSync(`${archivePath}.sha256`, `${archiveSha}  ${basename(archivePath)}\n`);
  if (!values['keep-staging']) rmSync(stage, { recursive: true, force: true });

  console.log('');
  console.log(`Offline bundle ready: ${archivePath}`);
  console.log(`SHA-256: ${archiveSha}`);
  console.log(
    `Bun ${manifest.bunVersion} · binary ${(binary.bytes / 1024 / 1024).toFixed(1)} MiB · browser ${browser ? browser.buildId : 'not bundled'}`,
  );
  console.log(
    'Copy the archive and its .sha256 file into the intranet, verify with sha256sum -c, extract, then run deploy/intranet/start.sh (or start.ps1).',
  );
}

await main();
