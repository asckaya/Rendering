import { copyFile, cp, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist');
const outfile = join(outDir, 'rendering-server');
const entry = join(root, 'packages/backend/src/modes/http/main.ts');

await mkdir(outDir, { recursive: true });
// --no-script bypasses this package's own `compile` script; AOT executables can only load
// on-disk modules (rendering.config.ts, extensions) with --aot-allow-code-from-disk.
const build = Bun.spawnSync(
  ['bun', 'compile', '--no-script', '--aot-allow-code-from-disk', entry, '--outfile', outfile],
  {
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
  },
);
if (build.exitCode !== 0) process.exit(build.exitCode);

// pi's image tools read this wasm next to process.execPath in a compiled binary.
const backendRequire = createRequire(join(root, 'packages/backend/package.json'));
const piManifest = backendRequire.resolve('@earendil-works/pi-coding-agent/package.json');
const piRequire = createRequire(piManifest);
const photonWasm = piRequire.resolve('@silvia-odwyer/photon-node/photon_rs_bg.wasm');
await copyFile(photonWasm, join(outDir, 'photon_rs_bg.wasm'));

const playwrightRequire = createRequire(backendRequire.resolve('@playwright/test/cli'));
const playwrightDir = dirname(playwrightRequire.resolve('playwright/package.json'));
const coreDir = dirname(
  createRequire(join(playwrightDir, 'package.json')).resolve('playwright-core/package.json'),
);
const playwrightOut = join(outDir, 'playwright');
await rm(playwrightOut, { recursive: true, force: true });
await cp(playwrightDir, playwrightOut, { recursive: true });
await cp(coreDir, join(playwrightOut, 'node_modules/playwright-core'), { recursive: true });

const pdfjsDir = dirname(backendRequire.resolve('pdfjs-dist/package.json'));
const pdfjsOut = join(outDir, 'pdfjs');
await rm(pdfjsOut, { recursive: true, force: true });
await mkdir(pdfjsOut, { recursive: true });
await cp(join(pdfjsDir, 'cmaps'), join(pdfjsOut, 'cmaps'), { recursive: true });
await cp(join(pdfjsDir, 'standard_fonts'), join(pdfjsOut, 'standard_fonts'), {
  recursive: true,
});

console.log(`compiled ${relative(root, outfile)} (run with --root <workspace>)`);
