import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const client = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const [server, pages] = await Promise.all(
  ['core.js', 'pages.js'].map((name) => readFile(new URL(`../server/src/${name}`, import.meta.url), 'utf8')),
);

test('inspect reads the plot index before constructing its request', () => {
  const handler = client.slice(client.indexOf("document.getElementById('grid')"), client.indexOf('// ---------- vòng lặp'));
  assert.ok(handler.indexOf('const idx = Number(btn.dataset.idx)') < handler.indexOf("api('/inspect'"));
});

test('release identity is content-based instead of process-start time', () => {
  assert.match(pages, /createHash\('sha256'\)/);
  assert.doesNotMatch(pages, /BOOT_VERSION\s*=\s*Date\.now/);
});

test('normal renders patch the existing DOM instead of replacing the whole app', () => {
  const render = client.slice(client.indexOf('function render()'), client.indexOf('function canDeliver'));
  assert.match(render, /patchHtml\(app, nextHtml\)/);
  assert.doesNotMatch(render, /app\.innerHTML\s*=/);
});

test('machine collection uses the same upgraded cycle as queue creation', () => {
  assert.match(server, /machineTime\(me, scaleMs\(recipe\.ms, config\.fast\), machineId\)/);
});

// The server CSP (default-src 'self', no 'unsafe-inline') blocks every handler written into
// markup. Nothing tells the player: dialog buttons just do nothing and broken images stay.
test('no inline event handler attributes in rendered markup (the CSP blocks them)', () => {
  // Skip comment lines: comments may name the forbidden pattern.
  const code = client.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
  const inline = code.match(/\son(?:click|error|change|input|submit|keyup|keydown|focus|blur|load)\s*=\s*["']/g) || [];
  assert.deepEqual(inline, [], 'bind with addEventListener instead of on... attributes');
});

test('dialog backdrops close only on clicks that land on the backdrop itself', () => {
  const closeHandler = client.slice(client.indexOf("querySelectorAll('[data-close]')"), client.indexOf("querySelectorAll('[data-sheet]')"));
  assert.match(closeHandler, /e\.target !== el/);
  const awayHandler = client.slice(client.indexOf("querySelectorAll('[data-away-close]')"));
  assert.match(awayHandler.slice(0, 400), /e\.target !== el/);
});
