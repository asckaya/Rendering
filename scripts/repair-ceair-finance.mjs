/** Reproducible correction of the reviewed finance delivery; publish creates a new version. */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [mode, parentRunId, outputArg] = process.argv.slice(2);
if (
  !['--prepare', '--publish'].includes(mode) ||
  !/^[a-f0-9-]{36}$/.test(parentRunId ?? '') ||
  !outputArg
)
  throw new Error(
    'Usage: node scripts/repair-ceair-finance.mjs --prepare|--publish <parent-run-id> <staging-directory>',
  );
const staging = resolve(outputArg);
const text =
  '修复本轮财务工作台：成功、加载、失败状态互斥；紧凑手机页头和月份选择；图表键盘可达；重复参数保存提示；离线统一字体。保留五个业务模块、原始东航 Logo 和全部已有需求。';
if (mode === '--prepare') {
  const response = await fetch(`http://127.0.0.1:8787/api/runs/${parentRunId}/artifacts/page.html`);
  if (!response.ok) throw new Error(`Read parent delivery: ${response.status}`);
  let html = await response.text();
  const replace = (before, after) => {
    if (!html.includes(before))
      throw new Error(`Reviewed source does not match: ${before.slice(0, 65)}`);
    html = html.replace(before, after);
  };
  replace(
    '</head>',
    `<link rel="stylesheet" href="assets/fonts/fonts.css">
<style id="verified-finance-revision">
/* State semantics win over layout classes; print-only row exceptions stay scoped to print. */
[hidden]:not([hidden="until-found"]){display:none!important}
:root{--font-mono:"Roboto Mono Variable","Noto Sans SC Variable",monospace}
.budget-month-compact{display:none}
@media(max-width:767px){
  .header-inner{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.5rem;min-height:76px;padding-block:4px;flex-wrap:nowrap}
  .brand{min-width:0;justify-self:start}.brand img{height:64px;max-width:100%;object-fit:contain}
  .header-tools{margin-left:0}.header-tools .tool-theme{display:none}
  #budget-month{display:none}.budget-month-compact{display:block}
  label.budget-month-compact{font-size:.875rem;color:var(--color-ink-muted);margin-bottom:.35rem}
  select.budget-month-compact{width:100%;min-height:44px}
  :root{--tabbar-h:56px}
}
@media(max-height:480px) and (orientation:landscape){
  .header-inner{min-height:72px;padding-block:0}.brand img{height:64px}
  :root{--tabbar-h:48px}.tabbar a{min-height:48px;padding-block:2px}
}
</style>
</head>`,
  );
  replace(
    '<div class="segmented" role="group" aria-label="选择预算期间" id="budget-month"></div>',
    '<label class="budget-month-compact" for="budget-month-select">预算期间</label><select class="budget-month-compact" id="budget-month-select" aria-label="预算期间"></select><div class="segmented" role="group" aria-label="选择预算期间" id="budget-month"></div>',
  );
  replace(
    'function renderBudget() {',
    `function renderBudget() {
  $('#budget-month-select').innerHTML = MONTHS.slice().reverse().map(month => '<option value="' + month + '"' + (month === budgetMonth ? ' selected' : '') + '>' + MONTH_LABEL[month] + '</option>').join('');`,
  );
  replace(
    "$('#budget-month').addEventListener('change',",
    "$('#budget-month-select').addEventListener('change', event => { budgetMonth = event.target.value; renderBudget(); });\n  $('#budget-month').addEventListener('change',",
  );
  replace(
    'function openSaveDialog() {',
    "function openSaveDialog() {\n  if (!current.stale && currentResultSaved()) { toast('这组参数已经保存，可在方案对比中查看。修改参数并重新计算后可保存新方案。'); return; }",
  );
  html = html.replaceAll(
    '<div class="chart" role="img"',
    '<div class="chart" role="group" tabindex="0"',
  );
  await mkdir(join(staging, 'assets/fonts'), { recursive: true });
  let css = '';
  for (const [name, family] of [
    ['noto-sans-sc', 'Noto Sans SC Variable'],
    ['roboto-mono', 'Roboto Mono Variable'],
  ]) {
    const packageDir = join(root, 'apps/desktop/node_modules/@fontsource-variable', name);
    const sourceCss = await readFile(join(packageDir, 'index.css'), 'utf8');
    const blocks = sourceCss.match(/@font-face\s*\{[^}]+\}/g) ?? [];
    for (const block of blocks) {
      const match = /url\(\.\/files\/([^)]+)\)/.exec(block);
      if (!match || (name === 'roboto-mono' && !match[1].includes('-latin-'))) continue;
      await writeFile(
        join(staging, 'assets/fonts', match[1]),
        await readFile(join(packageDir, 'files', match[1])),
      );
      css +=
        block
          .replace(/font-family:\s*[^;]+;/, `font-family: '${family}';`)
          .replace('./files/', './') + '\n';
    }
    await writeFile(
      join(staging, 'assets/fonts', name + '-LICENSE.txt'),
      await readFile(join(packageDir, 'LICENSE')),
    );
  }
  await writeFile(join(staging, 'assets/fonts/fonts.css'), css);
  await writeFile(join(staging, 'page.html'), html);
  await writeFile(join(staging, 'revision-input.json'), JSON.stringify({ parentRunId, text }));
  console.log(
    JSON.stringify({
      staging,
      htmlBytes: Buffer.byteLength(html),
      fontFiles: (await readdir(join(staging, 'assets/fonts'))).length,
    }),
  );
} else {
  const { loadConfig, openDatabase, SqliteRunStore, createRendering } = await import(
    '../packages/backend/dist/index.mjs'
  );
  const config = await loadConfig({ root, cwd: root });
  const app = await createRendering({
    config,
    store: new SqliteRunStore(openDatabase(config.databasePath)),
  });
  try {
    const revisionInput = JSON.parse(await readFile(join(staging, 'revision-input.json'), 'utf8'));
    if (revisionInput.parentRunId !== parentRunId || !revisionInput.text?.trim())
      throw new Error('修订说明与父版本不匹配');
    const files = [
      {
        name: 'page.html',
        kind: 'html',
        contents: await readFile(join(staging, 'page.html'), 'utf8'),
      },
    ];
    for (const name of await readdir(join(staging, 'assets/fonts')))
      files.push({
        name: 'assets/fonts/' + name,
        kind: 'asset',
        contents: await readFile(join(staging, 'assets/fonts', name)),
      });
    const run = app.revise(parentRunId, { text: revisionInput.text, files });
    const consume = (async () => {
      for await (const event of run.events)
        if (['step:start', 'step:done', 'run:fail'].includes(event.type))
          console.log(JSON.stringify(event));
    })();
    const result = await run.result;
    await consume;
    await writeFile(join(staging, 'published-run-id'), result.id);
    console.log(
      JSON.stringify({
        id: result.id,
        summary: result.result.state.report?.summary,
        modelCalls: 0,
      }),
    );
  } finally {
    await app.close();
  }
}
