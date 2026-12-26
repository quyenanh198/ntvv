import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildApp } from '../server/src/app.js';
import { openDb } from '../dev/farm-tables.js';

const CLIENT = new URL('../public/game/', import.meta.url);
const modules = readdirSync(CLIENT).filter((file) => file.endsWith('.js'));
const source = (file) => readFileSync(new URL(file, CLIENT), 'utf8');

function harness() {
  const dataDir = mkdtempSync(join(tmpdir(), 'ntvv-page-'));
  const db = openDb(dataDir);
  const app = buildApp({ db, logger: false, config: { dataDir, release: 'test-rel', mockChatUser: { id: 3, username: 'v', display_name: 'V' } } });
  return { app, db };
}

test('/farm/ serves the game with the version in its asset URLs; old ?view= links still open it', async () => {
  const { app } = harness();
  for (const url of ['/farm/', '/farm/?view=2d', '/farm/?view=3d']) {
    const page = await app.inject({ method: 'GET', url });
    assert.equal(page.statusCode, 200, url);
    assert.match(page.body, /<canvas id="c"/, url);
    assert.match(page.body, /game\/main\.js\?v=test-rel/, 'boot version is injected into asset URLs');
    assert.doesNotMatch(page.body, /__BOOT__/);
    assert.equal(page.headers['cache-control'], 'no-store');
  }
});

test('every client module is served from the same origin, under a strict content policy', async () => {
  const { app } = harness();
  for (const file of [...modules, 'style.css']) {
    const res = await app.inject({ method: 'GET', url: `/farm/game/${file}` });
    assert.equal(res.statusCode, 200, file);
    assert.match(res.headers['content-type'], file.endsWith('.css') ? /css/ : /javascript/, file);
  }
  const csp = (await app.inject({ method: 'GET', url: '/farm/' })).headers['content-security-policy'];
  assert.match(csp, /default-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval|script-src[^;]*unsafe-inline/, 'the client needs no relaxed script policy');
});

test('modules import only each other: no library and no other site', () => {
  for (const file of modules) {
    for (const [, from] of source(file).matchAll(/^import .*? from '([^']+)'/gm)) assert.ok(modules.includes(from.replace('./', '')), `${file} imports ${from}`);
  }
});

test('the client never decides outcomes: it carries no economy rules of its own', () => {
  const main = source('main.js');
  assert.doesNotMatch(main, /G\.gold\s*[-+]?=|G\.xp\s*[-+]?=|G\.store\b/, 'no client-side gold/xp/inventory mutation');
  assert.doesNotMatch(main, /\.gold\s*\+=|\.xp\s*\+=/, 'no local currency arithmetic');
  for (const route of ['/plant', '/water', '/harvest', '/plant-all', '/water-all', '/harvest-all', '/sell', '/expand']) {
    assert.ok(main.includes(`'${route}'`), `main.js calls ${route}`);
  }
});

test('a new farmer gets a usable first state through the slim API', async () => {
  const { app } = harness();
  const [catalog, state] = await Promise.all([
    app.inject({ method: 'GET', url: '/farm/api/catalog' }),
    app.inject({ method: 'GET', url: '/farm/api/state?slim=1' }),
  ]);
  const cat = catalog.json(), me = state.json().me;
  assert.equal(me.plotsCount, 12);
  assert.equal(me.plots.length, 12);
  const first = Object.values(cat.crops).filter((c) => c.level <= me.level);
  assert.ok(first.length >= 2, 'at least two seeds are available at level 1');
  assert.ok(me.gold >= Math.min(...first.map((c) => c.seed)), 'can afford a seed');
  assert.ok(me.expandNext && me.expandNext.plots === 4);
});
