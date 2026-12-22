import { copyFile, cp, mkdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface CompileOptions {
  /** Directory that receives the executable and its runtime companions. Defaults to `dist/`. */
  readonly outDir?: string;
  /** Explicit executable path; overrides `outDir` + the platform executable name. */
  readonly outfile?: string;
  /** Bun compile target such as `bun-windows-x64`; defaults to the current host. */
  readonly target?: string;
  /** Bun executable used to compile; defaults to `BUN_BIN` or `bun` on `PATH`. */
  readonly bun?: string;
}

export interface CompileResult {
  readonly outfile: string;
  readonly bytes: number;
  readonly bunVersion: string;
}

/** Compile the HTTP entry into a standalone executable with its wasm and PDF.js data beside it. */
export async function compileServer(options: CompileOptions = {}): Promise<CompileResult> {
  const outDir = resolve(options.outDir ?? join(root, 'dist'));
  const outfile = resolve(
    options.outfile ??
      join(outDir, process.platform === 'win32' ? 'rendering-server.exe' : 'rendering-server'),
  );
  const entry = join(root, 'packages/backend/src/modes/http/main.ts');
  const bun = options.bun ?? process.env.BUN_BIN ?? 'bun';
  await mkdir(dirname(outfile), { recursive: true });

  // --no-script bypasses this package's own `compile` script; AOT executables can only load
  // on-disk modules (rendering.config.ts, extensions) with --aot-allow-code-from-disk.
  const args = [
    'compile',
    '--no-script',
    '--aot-allow-code-from-disk',
    ...(options.target === undefined ? [] : [`--target=${options.target}`]),
    entry,
    '--outfile',
    outfile,
  ];
  const build = Bun.spawnSync([bun, ...args], {
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (build.exitCode !== 0) throw new Error(`bun compile failed with exit code ${build.exitCode}`);
  const version = Bun.spawnSync([bun, '--version'], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const bunVersion = version.stdout.toString().trim() || 'unknown';
  const bytes = (await stat(outfile)).size;
  if (bytes < 1_000_000)
    throw new Error(`Compiled executable is unexpectedly small (${bytes} bytes): ${outfile}`);

  const targetDir = dirname(outfile);
  // pi's image tools read this wasm next to process.execPath in a compiled binary.
  const backendRequire = createRequire(join(root, 'packages/backend/package.json'));
  const piManifest = backendRequire.resolve('@earendil-works/pi-coding-agent/package.json');
  const piRequire = createRequire(piManifest);
  const photonWasm = piRequire.resolve('@silvia-odwyer/photon-node/photon_rs_bg.wasm');
  await copyFile(photonWasm, join(targetDir, 'photon_rs_bg.wasm'));

  const pdfjsDir = dirname(backendRequire.resolve('pdfjs-dist/package.json'));
  const pdfjsOut = join(targetDir, 'pdfjs');
  await rm(pdfjsOut, { recursive: true, force: true });
  await mkdir(pdfjsOut, { recursive: true });
  await cp(join(pdfjsDir, 'cmaps'), join(pdfjsOut, 'cmaps'), {
    recursive: true,
  });
  await cp(join(pdfjsDir, 'standard_fonts'), join(pdfjsOut, 'standard_fonts'), { recursive: true });

  console.log(
    `compiled ${relative(root, outfile)} (${(bytes / 1024 / 1024).toFixed(1)} MiB, Bun ${bunVersion})`,
  );
  return { outfile, bytes, bunVersion };
}

if (import.meta.main) await compileServer();
