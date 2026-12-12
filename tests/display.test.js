import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatBytes, zipNameFor, containersFor } from '../src/lib/display.ts';
import { THEME_KEY, parseTheme, nextTheme } from '../src/lib/theme.ts';
import { PRESETS } from '../src/presets.ts';
import { readFileSync } from 'node:fs';

const byId = (id) => PRESETS.find((p) => p.id === id);

test('formatBytes keeps bytes whole below a kilobyte', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1023), '1023 B');
});

test('formatBytes rounds kilobytes to whole numbers', () => {
  assert.equal(formatBytes(1024), '1 KB');
  assert.equal(formatBytes(1536), '2 KB');
  assert.equal(formatBytes(500 * 1024), '500 KB');
});

test('formatBytes gives megabytes one decimal', () => {
  assert.equal(formatBytes(1024 * 1024), '1.0 MB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
});

test('zipNameFor drops a .png extension in any case', () => {
  assert.equal(zipNameFor('logo.png'), 'logo.zip');
  assert.equal(zipNameFor('Logo.PNG'), 'Logo.zip');
});

test('zipNameFor keeps everything but a trailing .png', () => {
  assert.equal(zipNameFor('my.app.icon.png'), 'my.app.icon.zip');
  assert.equal(zipNameFor('png.png'), 'png.zip');
});

test('zipNameFor falls back to icons.zip with no usable name', () => {
  assert.equal(zipNameFor(null), 'icons.zip');
  assert.equal(zipNameFor(undefined), 'icons.zip');
  assert.equal(zipNameFor('.png'), 'icons.zip');
});

test('containersFor names nothing for presets without containers', () => {
  assert.deepEqual(containersFor([byId('browser-extension'), byId('vscode-extension')]), []);
});

test('containersFor names each container once, however many frames go in it', () => {
  assert.deepEqual(containersFor([byId('macos-iconset')]), ['AppIcon.icns']);
  const ico = containersFor([byId('windows-ico')]);
  assert.equal(ico.length, 1);
  assert.match(ico[0], /\.ico$/);
});

test('containersFor across every preset lists only .ico and .icns files, no duplicates', () => {
  const all = containersFor(PRESETS);
  assert.equal(new Set(all).size, all.length);
  for (const name of all) assert.match(name, /\.(ico|icns)$/);
});

test('parseTheme accepts only light and dark; anything else follows the system', () => {
  assert.equal(parseTheme('light'), 'light');
  assert.equal(parseTheme('dark'), 'dark');
  for (const v of ['system', null, undefined, '', 'Dark', 'blue']) assert.equal(parseTheme(v), 'system');
});

test('nextTheme steps system, light, dark and back to system', () => {
  assert.equal(nextTheme('system'), 'light');
  assert.equal(nextTheme('light'), 'dark');
  assert.equal(nextTheme('dark'), 'system');
});

test('index.html applies a saved theme with the same key and values as theme.ts', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`localStorage.getItem('${THEME_KEY}')`), 'index.html reads a different key');
  assert.ok(html.includes("t === 'light' || t === 'dark'"), 'index.html accepts different values');
});
