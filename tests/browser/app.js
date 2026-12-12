#!/usr/bin/env node
/*
 * Drive the real app, as built for production, in a real browser.
 *
 * `run.js` checks the pipeline modules. This checks the page that wires them
 * together: what happens when a file arrives by the picker, by drop or by
 * paste, what the page says when it refuses one, what the download button
 * counts, the theme switch, and Remove. It builds with the project's own Vite
 * config, so the served page is what `npm run build` ships, including its
 * `base` path.
 *
 * Files are handed to the hidden picker with `DOM.setFileInputFiles`, which is
 * how a real selection arrives: Chrome derives the file's type from its
 * extension, as it does on Windows, so a renamed file reaches the app exactly
 * as it would in use. Drops and pastes are dispatched as real DragEvent and
 * ClipboardEvent objects carrying a DataTransfer.
 *
 * Exits 0 with SKIP when no Chrome is found, like run.js.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { findChrome, serve, openPage } from './cdp.js';
import { SIGNATURE, chunk, makePng } from '../pngbuild.js';
import { PRESETS } from '../../src/presets.ts';
import { previewOutputs } from '../../src/lib/zipPlan.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

/** The platforms App.svelte selects on first load. */
const DEFAULT_PRESETS = ['browser-extension', 'vscode-extension'];

/** A one-colour RGBA PNG of any shape; `makePng` only makes squares. */
function makeRectPng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const row = Buffer.alloc(1 + width * 4, 0x80);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function build() {
  const outDir = mkdtempSync(path.join(tmpdir(), 'iconforge-app-'));
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const vite = spawnSync(process.execPath, [viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (vite.status !== 0) throw new Error(`vite build failed:\n${vite.stdout}\n${vite.stderr}`);
  // The base path the build was made for, read back from the page it wrote.
  const html = readFileSync(path.join(outDir, 'index.html'), 'utf8');
  const m = html.match(/<script type="module"[^>]*src="([^"]*?)assets\//);
  if (!m) throw new Error('could not find the module script in the built index.html');
  return { outDir, base: m[1] };
}

const results = [];

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`ok    ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}\n        ${String(e.message).replace(/\n/g, '\n        ')}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    console.log('SKIP: no Chrome or Edge found. Set CHROME=<path to chrome.exe> to run these checks.');
    process.exit(0);
  }

  const fixtures = mkdtempSync(path.join(tmpdir(), 'iconforge-files-'));
  const file = (name, bytes) => {
    const p = path.join(fixtures, name);
    writeFileSync(p, bytes);
    return p;
  };
  const big = file('big.png', makePng(512));
  const tiny = file('tiny.png', makePng(16));
  const fake = file('fake.png', Buffer.from('this is text wearing a .png extension\n'));
  const text = file('notes.txt', Buffer.from('plain text\n'));
  const huge = file('huge.png', makeRectPng(8193, 1));

  const { outDir, base } = build();
  const { server, port } = await serve(outDir, base);
  const page = await openPage(chrome, `http://127.0.0.1:${port}${base}`);

  const js = (expr) => page.evaluate(expr);
  const waitFor = async (expr, what, timeoutMs = 20000) => {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      last = await js(expr).catch((e) => `error: ${e.message}`);
      if (last === true) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
  };
  const pick = async (filePath) => {
    const { root } = await page.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await page.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
  };
  const text$ = (sel) => js(`document.querySelector(${JSON.stringify(sel)})?.textContent.trim() ?? null`);
  const settle = () => new Promise((r) => setTimeout(r, 400));

  const expectedCount = previewOutputs(PRESETS.filter((p) => DEFAULT_PRESETS.includes(p.id))).length;

  try {
    await waitFor(`!!document.querySelector('.stage')`, 'the app to mount');

    await check('the empty page offers the stage as a button and no download', async () => {
      assert(await js(`document.querySelector('.stage').getAttribute('role') === 'button'`), 'stage is not a button');
      assert(await js(`!document.querySelector('button.cta')`), 'a download button is showing with no image');
    });

    await check('a PNG from the picker fills the ladder with six rendered sizes', async () => {
      await pick(big);
      await waitFor(
        `(() => { const imgs = [...document.querySelectorAll('.ladder img')];
           return imgs.length === 6 && imgs.every((i) => i.src.startsWith('blob:') && i.complete && i.naturalWidth === i.width); })()`,
        'six ladder images at their stated sizes',
      );
    });

    await check('the source line names the file and its dimensions', async () => {
      assert((await text$('.source__name')) === 'big.png', `name is ${await text$('.source__name')}`);
      const meta = await text$('.source__meta');
      assert(/512\s*×\s*512/.test(meta), `meta is ${meta}`);
      assert(!/not square/.test(meta), 'a square source is flagged as not square');
    });

    await check('the download button counts the files the plan names', async () => {
      await waitFor(`/^Download \\d+ icons$/.test(document.querySelector('button.cta')?.textContent.trim())`, 'a counted label');
      const label = await text$('button.cta');
      assert(label === `Download ${expectedCount} icons`, `label is "${label}", plan has ${expectedCount}`);
      assert(await js(`!document.querySelector('button.cta').disabled`), 'download is disabled');
    });

    await check('the file list shows one tile per file in the plan', async () => {
      await js(`document.querySelector('.files__toggle').click()`);
      await waitFor(`document.querySelectorAll('.files .file').length > 0`, 'file tiles');
      const n = await js(`document.querySelectorAll('.files .file').length`);
      assert(n === expectedCount, `${n} tiles for ${expectedCount} files`);
      await js(`document.querySelector('.files__toggle').click()`);
    });

    await check('a .png that does not decode is refused and the loaded image stays', async () => {
      await pick(fake);
      await waitFor(`!!document.querySelector('.note[role=alert]')`, 'the not-a-PNG note');
      assert((await text$('.source__name')) === 'big.png', 'the loaded image was replaced');
      await js(`document.querySelector('.note[role=alert] button').click()`);
      await waitFor(`!document.querySelector('.note[role=alert]')`, 'Dismiss to clear the note');
    });

    await check('a file that is not a PNG by type is refused', async () => {
      await pick(text);
      await waitFor(`!!document.querySelector('.note[role=alert]')`, 'the not-a-PNG note');
      assert((await text$('.source__name')) === 'big.png', 'the loaded image was replaced');
      await js(`document.querySelector('.note[role=alert] button').click()`);
    });

    await check('an oversize source is refused before it replaces anything', async () => {
      await pick(huge);
      await waitFor(`/8192px/.test(document.querySelector('.note[role=status]')?.textContent ?? '')`, 'the size refusal');
      assert((await text$('.source__name')) === 'big.png', 'the loaded image was replaced');
    });

    await check('a small source is warned about, and the warning names the size it falls short of', async () => {
      await pick(tiny);
      await waitFor(`document.querySelector('.source__name')?.textContent.trim() === 'tiny.png'`, 'tiny.png to load');
      await waitFor(
        `/smaller than the largest requested size \\(128px\\)/.test(document.querySelector('.note[role=status]')?.textContent ?? '')`,
        'the resolution warning',
      );
    });

    await check('regression: a refused replacement keeps the warning about the image still loaded', async () => {
      await pick(fake);
      await waitFor(`!!document.querySelector('.note[role=alert]')`, 'the not-a-PNG note');
      await settle();
      assert((await text$('.source__name')) === 'tiny.png', 'the loaded image was replaced');
      const status = await text$('.note[role=status]');
      assert(
        /smaller than the largest requested size/.test(status ?? ''),
        `the 16px image is still the one that will be exported, but its warning is gone (status: ${JSON.stringify(status)})`,
      );
      await js(`document.querySelector('.note[role=alert] button').click()`);
    });

    await check('regression: with no platform selected, no warning names a size nothing asks for', async () => {
      const status = () => text$('.note[role=status]');
      const bulk = (label) => js(`[...document.querySelectorAll('.bulk button')].find((b) => b.textContent.trim() === '${label}').click()`);
      try {
        await bulk('All');
        await waitFor(`/\\(1024px\\)/.test(document.querySelector('.note[role=status]')?.textContent ?? '')`, 'a warning naming 1024px');
        await bulk('None');
        await settle();
        assert((await status()) === null, `with nothing selected the note still says ${JSON.stringify(await status())}`);
      } finally {
        await bulk('None');
        for (const id of DEFAULT_PRESETS) {
          const label = PRESETS.find((p) => p.id === id).label;
          await js(`[...document.querySelectorAll('.chip')].find((c) => c.title === ${JSON.stringify(label)}).click()`);
        }
      }
      await waitFor(`/\\(128px\\)/.test(document.querySelector('.note[role=status]')?.textContent ?? '')`, 'the 128px warning back');
    });

    await check('dropping a PNG anywhere on the page replaces the image', async () => {
      const result = await js(`(async () => {
        const c = document.createElement('canvas'); c.width = c.height = 300;
        const ctx = c.getContext('2d'); ctx.fillStyle = '#123456'; ctx.fillRect(0, 0, 300, 300);
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], 'dropped.png', { type: 'image/png' }));
        const target = document.querySelector('.panel');
        target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
        await new Promise((r) => setTimeout(r, 50));
        const veil = !!document.querySelector('.veil');
        target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        await new Promise((r) => setTimeout(r, 50));
        return { veil, veilAfter: !!document.querySelector('.veil') };
      })()`);
      assert(result.veil, 'no "Release to replace" veil while a file was dragged over the page');
      assert(!result.veilAfter, 'the veil stayed up after the drop');
      await waitFor(`document.querySelector('.source__name')?.textContent.trim() === 'dropped.png'`, 'dropped.png to load');
    });

    await check('a drag that leaves the page takes the veil down', async () => {
      // Entering a child fires dragenter on it before dragleave on the parent, so
      // the page counts; the frame waits let Svelte flush the class to the DOM.
      const veil = await js(`(async () => {
        const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
        const dt = new DataTransfer();
        dt.items.add(new File(['x'], 'x.png', { type: 'image/png' }));
        const a = document.querySelector('.panel'), b = document.querySelector('.top');
        a.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
        b.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
        a.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true, dataTransfer: dt }));
        await frame();
        const midway = document.querySelector('.stage').classList.contains('is-drag');
        b.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true, dataTransfer: dt }));
        return { midway };
      })()`);
      assert(veil.midway, 'moving between elements dropped the drag state');
      await waitFor(`!document.querySelector('.stage').classList.contains('is-drag')`, 'the drag state to clear');
    });

    await check('pasting a PNG replaces the image', async () => {
      await js(`(async () => {
        const c = document.createElement('canvas'); c.width = c.height = 200;
        c.getContext('2d').fillRect(0, 0, 200, 200);
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const dt = new DataTransfer();
        dt.items.add(new File([blob], 'pasted.png', { type: 'image/png' }));
        window.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
      })()`);
      await waitFor(`document.querySelector('.source__name')?.textContent.trim() === 'pasted.png'`, 'pasted.png to load');
    });

    await check('Ctrl+S and Ctrl+O are taken by the page, not the browser', async () => {
      const prevented = await js(`(() => {
        const s = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
        window.dispatchEvent(s);
        const o = new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true, cancelable: true });
        window.dispatchEvent(o);
        return s.defaultPrevented && o.defaultPrevented;
      })()`);
      assert(prevented, 'a shortcut fell through to the browser');
      await waitFor(`!document.querySelector('button.cta')?.classList.contains('is-busy')`, 'the export to finish');
    });

    await check('Download packs a zip and says so', async () => {
      await waitFor(`!!document.querySelector('button.cta') && !document.querySelector('button.cta').disabled`, 'download to be ready');
      await js(`(() => {
        window.__zip = null;
        const real = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (o) => { if (o instanceof Blob && /zip/.test(o.type)) window.__zip = o; return real(o); };
        document.querySelector('button.cta').click();
      })()`);
      await waitFor(`document.querySelector('button.cta')?.textContent.trim() === 'Saved'`, 'the Saved state');
      const head = await js(`(async () => window.__zip ? [...new Uint8Array(await window.__zip.slice(0, 2).arrayBuffer())] : null)()`);
      assert(head && head[0] === 0x50 && head[1] === 0x4b, `the saved blob is not a zip (${JSON.stringify(head)})`);
    });

    await check('the theme button cycles light, dark and system, and remembers the choice', async () => {
      const states = [];
      for (let i = 0; i < 3; i++) {
        await js(`document.querySelector('.theme').click()`);
        await settle();
        states.push(await js(`[document.documentElement.dataset.theme ?? 'system', localStorage.getItem('icon-forge-theme')]`));
      }
      assert(
        JSON.stringify(states) === JSON.stringify([['light', 'light'], ['dark', 'dark'], ['system', 'system']]),
        `states were ${JSON.stringify(states)}`,
      );
    });

    await check('Remove returns the page to empty', async () => {
      await js(`[...document.querySelectorAll('.source__actions button')].find((b) => b.textContent.trim() === 'Remove').click()`);
      await waitFor(
        `document.querySelector('.stage').getAttribute('role') === 'button' && !document.querySelector('.ladder img') && !document.querySelector('button.cta') && !document.querySelector('.note')`,
        'the empty state',
      );
    });

    const errors = page.consoleLines.filter((l) => l.startsWith('[exception]') || l.startsWith('[error]'));
    await check('nothing threw or logged an error along the way', async () => {
      assert(errors.length === 0, errors.join('\n'));
    });
  } finally {
    page.close();
    server.close();
    rmSync(outDir, { recursive: true, force: true });
    rmSync(fixtures, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed, ${results.length} checks`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err.stack || String(err));
  process.exit(1);
});
