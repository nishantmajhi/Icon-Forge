#!/usr/bin/env node
/*
 * Run the real pipeline in a real browser.
 *
 * `tests/*.test.js` covers the writers, the presets, the plan and the palette,
 * all of which are arithmetic. It cannot touch `resize.ts` or `pipeline.ts`:
 * those need a canvas, `pica` and JSZip's browser build, and that is the half
 * where a defect reaches the file the user downloads. So this builds
 * `harness.ts` with the project's own Vite, serves it over loopback, and reads
 * the assertions back out of the page.
 *
 *   node tests/browser/run.js          build, run, report
 *   node tests/browser/run.js --keep   leave the built harness in place
 *
 * It exits 0 and says SKIP if no Chrome is found, so it is safe to run
 * anywhere -- which is also why it is deliberately not in the main `npm test`:
 * a skip there would read as a pass. CI fails the job on a SKIP line.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, serve, openPage } from './cdp.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const KEEP = process.argv.includes('--keep');

/* --------------------------------------------------------------- building --- */

function buildHarness() {
  const outDir = mkdtempSync(path.join(tmpdir(), 'iconforge-browser-'));
  /*
   * The staging directory lives inside the project because the harness imports
   * jszip by bare specifier, and module resolution finds node_modules by walking
   * up from the importing file. A directory in the system temp folder would
   * find none.
   */
  const stageDir = path.join(ROOT, '.tmp-harness');
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });

  writeFileSync(path.join(stageDir, 'harness.ts'), readFileSync(path.join(HERE, 'harness.ts'), 'utf8'));
  writeFileSync(
    path.join(stageDir, 'index.html'),
    [
      '<!doctype html>',
      '<html lang="en"><head><meta charset="utf-8"><title>Icon Forge browser checks</title></head>',
      '<body><pre id="out">running</pre>',
      /*
       * A classic inline script, deliberately before the module.
       *
       * Module scripts are deferred, so this runs first and its handlers are in
       * place while the module graph is still evaluating. The harness installs
       * handlers of its own, but only after its imports have run, so anything
       * that throws while a module is being evaluated -- which is where
       * `new Pica()` happens -- would otherwise leave the page saying "running"
       * and the driver reporting no results at all.
       */
      '<script>',
      '(function () {',
      '  function bail(what, detail) {',
      '    var out = document.getElementById("out");',
      '    if (!out || out.textContent.indexOf("RESULTS_BEGIN") !== -1) return;',
      '    out.textContent = "RESULTS_BEGIN" + JSON.stringify({',
      '      fatal: what + ": " + detail, results: []',
      '    }) + "RESULTS_END";',
      '  }',
      '  window.addEventListener("error", function (e) {',
      '    bail("load-time error", (e.error && (e.error.message + "\\n" + e.error.stack)) || e.message);',
      '  });',
      '  window.addEventListener("unhandledrejection", function (e) {',
      '    bail("load-time rejection", (e.reason && (e.reason.message + "\\n" + e.reason.stack)) || String(e.reason));',
      '  });',
      '})();',
      '</script>',
      '<script type="module" src="./harness.ts"></script>',
      '</body></html>',
      '',
    ].join('\n'),
  );

  const config = `
import { defineConfig } from 'vite';
export default defineConfig({
  root: ${JSON.stringify(stageDir)},
  logLevel: 'warn',
  resolve: {
    alias: [
      { find: /^SRC\\//, replacement: ${JSON.stringify(path.join(ROOT, 'src').replace(/\\/g, '/') + '/')} },
      { find: /^TESTS\\//, replacement: ${JSON.stringify(path.join(ROOT, 'tests').replace(/\\/g, '/') + '/')} },
    ],
  },
  build: {
    outDir: ${JSON.stringify(outDir)},
    emptyOutDir: true,
    target: 'esnext',
    minify: false,
  },
});
`;
  const configPath = path.join(stageDir, 'vite.harness.config.mjs');
  writeFileSync(configPath, config);

  /*
   * Vite's own entry script, run by this Node, rather than `npx vite`. On
   * Windows `npx` needs a shell, and a shell needs every path quoted -- this
   * project's directory has a space in its name, so the unquoted config path
   * arrived as two arguments and the build failed. No shell, no quoting.
   */
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) {
    throw new Error(`vite is not installed at ${viteBin}. Run \`npm install\` first.`);
  }
  const vite = spawnSync(process.execPath, [viteBin, 'build', '--config', configPath], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (vite.status !== 0) {
    throw new Error(`vite build failed:\n${vite.stdout}\n${vite.stderr}`);
  }

  if (!KEEP) rmSync(stageDir, { recursive: true, force: true });
  return outDir;
}

/* ---------------------------------------------------------------- driving --- */

/*
 * Poll `#out` until the harness says `done`, then return its text.
 *
 * The harness republishes after every check, so whatever is there when the
 * deadline passes is still the most complete picture available, and naming
 * the check it stopped on is the whole point of publishing as it goes.
 */
async function pollResults(page, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  let latest = '';
  while (Date.now() < deadline) {
    const text = (await page.evaluate("document.getElementById('out')?.textContent ?? ''")) || '';
    if (text) latest = text;
    if (text.includes('"done":true') || text.includes('"fatal"')) return text;
    await new Promise((r) => setTimeout(r, 250));
  }
  return latest;
}

/*
 * Delimited at both ends, because the page republishes as it goes and the text
 * read out mid-write would otherwise be indistinguishable from a finished one.
 */
function parseResults(text) {
  const begin = text.indexOf('RESULTS_BEGIN');
  const end = text.indexOf('RESULTS_END');
  if (begin === -1 || end === -1) return null;
  const json = text.slice(begin + 'RESULTS_BEGIN'.length, end);
  try {
    return JSON.parse(json);
  } catch (e) {
    throw new Error(`could not parse the results block: ${e.message}\n${json.slice(0, 600)}`);
  }
}

/* ------------------------------------------------------------------- main --- */

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    console.log('SKIP: no Chrome or Edge found. Set CHROME=<path to chrome.exe> to run these checks.');
    process.exit(0);
  }

  const outDir = buildHarness();
  const { server, port } = await serve(outDir);
  let pageText = '';
  let consoleLines = [];
  let page;
  try {
    page = await openPage(chrome, `http://127.0.0.1:${port}/index.html`);
    pageText = await pollResults(page);
    consoleLines = page.consoleLines;
  } finally {
    page?.close();
    server.close();
    if (!KEEP) rmSync(outDir, { recursive: true, force: true });
    else console.log(`Harness left at ${outDir}`);
  }

  const parsed = parseResults(pageText);
  if (!parsed) {
    console.error('The harness page produced no results block. What the page said:');
    console.error(`  #out: ${(pageText || '(nothing)').slice(0, 2000)}`);
    if (consoleLines.length) console.error(`  console:\n    ${consoleLines.join('\n    ')}`);
    process.exit(1);
  }
  if (parsed.fatal) console.error(`The harness threw before finishing:\n${parsed.fatal}`);
  if (!parsed.done && !parsed.fatal) {
    console.error(`The harness did not finish. It stopped in: ${parsed.stage}`);
    if (consoleLines.length) console.error(`  console:\n    ${consoleLines.join('\n    ')}`);
  }

  const passed = parsed.results.filter((r) => r.ok);
  const failed = parsed.results.filter((r) => !r.ok);
  for (const r of parsed.results) {
    console.log(`${r.ok ? 'ok  ' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n        ${r.detail.replace(/\n/g, '\n        ')}`}`);
  }
  console.log(`\n${passed.length} passed, ${failed.length} failed, ${parsed.results.length} checks`);

  process.exit(failed.length === 0 && !parsed.fatal && parsed.done ? 0 : 1);
}

main().catch((err) => {
  console.error(err.stack || String(err));
  process.exit(1);
});
