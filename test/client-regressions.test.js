import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { esc } from '../public/game/sheets.js';

const dir = new URL('../public/game/', import.meta.url);
const files = (await readdir(dir)).filter((name) => /\.(js|html)$/.test(name));
const client = Object.fromEntries(await Promise.all(files.map(async (name) => [name, await readFile(new URL(name, dir), 'utf8')])));
const [machines, pages] = await Promise.all(
  ['farm/machines.js', 'pages.js'].map((name) => readFile(new URL(`../server/src/${name}`, import.meta.url), 'utf8')),
);

test('release identity is content-based instead of process-start time', () => {
  assert.match(pages, /createHash\('sha256'\)/);
  assert.doesNotMatch(pages, /Date\.now/);
});

test('machine collection uses the same upgraded cycle as queue creation', () => {
  assert.match(machines, /machineTime\(me, scaleMs\(recipe\.ms, config\.fast\), machineId\)/);
});

// The server CSP (default-src 'self', no 'unsafe-inline') blocks every handler written into
// markup. Nothing tells the player: dialog buttons just do nothing and broken images stay.
test('no inline event handler attributes in rendered markup (the CSP blocks them)', () => {
  for (const [name, text] of Object.entries(client)) {
    // Skip comment lines: comments may name the forbidden pattern.
    const code = text.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
    const inline = code.match(/\son(?:click|error|change|input|submit|keyup|keydown|focus|blur|load)\s*=\s*["']/g) || [];
    assert.deepEqual(inline, [], `${name}: bind with addEventListener instead of on... attributes`);
  }
});

test('names typed by players are escaped before they become markup', () => {
  assert.equal(esc('<a b="c">&\''), '&#60;a b=&#34;c&#34;&#62;&#38;&#39;');
  assert.equal(esc(null), '');
});

test('dialog backdrops close only on clicks that land on the backdrop itself', () => {
  assert.match(client['main.js'], /prodSheet\.addEventListener\('click', e => \{ if \(e\.target === prodSheet\)/);
});
