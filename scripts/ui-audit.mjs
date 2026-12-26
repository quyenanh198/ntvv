// Looks at the game at phone, tablet and desktop widths: labels and sheets fit, animals walk, workshops follow their jobs.
// Run: node scripts/ui-audit.mjs [screenshotDir]
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { buildApp } from '../server/src/app.js';
import { openDb } from '../dev/farm-tables.js';
import { LUXURY } from '../server/src/game.js';

const out = process.argv[2] || 'artifacts/ui-audit';
mkdirSync(out, { recursive: true });
const db = openDb(mkdtempSync(join(tmpdir(), 'ntvv-ui-')));
const app = buildApp({ db, logger: false, config: { dataDir: tmpdir(), fast: false, mockChatUser: { id: 1, username: 'ui', display_name: 'UI Farmer' } } });
const address = await app.listen({ port: 0, host: '127.0.0.1' });
const browser = await chromium.launch({ channel: process.env.NTVV_CHANNEL || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

const settle = (page, id) => page.locator(id).evaluate((el) => el.getAnimations({ subtree: true }).forEach((a) => a.finish()));

async function gallery(page) {
  const ids = Object.values(LUXURY).filter((item) => item.kind === 'decor' || item.kind === 'pet').map((item) => item.id);
  for (const id of ids) db.prepare('INSERT INTO luxury (owner_id, item, at) VALUES (1, ?, ?)').run(id, Date.now());
  db.prepare('UPDATE farmers SET dog_until = ? WHERE user_id = 1').run(Date.now() + 3600000);
  await page.evaluate(() => __farm.refresh());
  assert.deepEqual((await page.evaluate(() => __farm.life.gallery())).sort(), [...ids].sort(), 'every decoration and pet stands in the scene');
  assert.equal(await page.evaluate(() => __farm.life.hasDog()), true, 'the hired dog is on guard');
  await page.evaluate(() => __farm.look(__farm.map.GALLERY.x, __farm.map.GALLERY.z, 1));
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/gallery-390.png` });
  db.prepare('DELETE FROM luxury WHERE owner_id = 1').run();
  db.prepare('UPDATE farmers SET dog_until = 0 WHERE user_id = 1').run();
}

async function animals(page) {
  await page.evaluate(() => {
    const kinds = Object.keys(__farm.store.catalog.animals);
    __farm.herd.sync({ ...__farm.store.me, animals: kinds.map((kind, i) => ({ id: 1000 + i, kind, ready_at: Date.now() + 3600000, ready: false })) });
    __farm.look(28, 14, 1);
  });
  await page.waitForFunction(() => __farm.herd.animals.size === 15 && [...__farm.herd.animals.values()].every((a) => a.pic.ready && a.grow === 1), null, { timeout: 30000 });
  await page.screenshot({ path: `${out}/animals-1280.png` });
  // What the scene is told to draw for each animal, walking and resting: legs swing, the body neither hops nor stretches.
  const steps = await page.evaluate(async () => {
    const { scene, herd } = __farm, { limb, stand } = scene, result = {};
    let turns = [], bodies = [];
    scene.limb = (...all) => { turns.push([all[0], all[6].turn]); limb(...all); };
    scene.stand = (pic, x, y, w, o) => { bodies.push([pic, o?.lift || 0, w]); stand(pic, x, y, w, o); };
    const watch = async (a) => {
      turns = []; bodies = [];
      for (let i = 0; i < 14; i += 1) await new Promise(requestAnimationFrame);
      const swing = turns.filter(([pic]) => pic === a.pic).map(([, turn]) => turn), own = bodies.filter(([pic]) => pic === a.pic);
      return { swing: Math.max(...swing) - Math.min(...swing), lift: Math.max(...own.map((b) => b[1])), sizes: new Set(own.map((b) => b[2])).size };
    };
    for (const a of herd.animals.values()) {
      if (!a.speed || !a.pic.legs) continue;
      const [x0, , x1] = a.area, right = a.x < (x0 + x1) / 2;
      __farm.look(a.x, a.z); Object.assign(a, { wait: 0, tx: right ? x1 : x0, tz: a.z });
      const walking = await watch(a);
      a.wait = 99; await watch(a); a.walk.stride = 0;
      result[a.kind] = { walking, resting: await watch(a) };
    }
    Object.assign(scene, { limb, stand });
    return result;
  });
  assert.equal(Object.keys(steps).length, 11, 'eleven kinds walk');
  for (const [kind, { walking, resting }] of Object.entries(steps)) {
    assert.ok(walking.swing > 0.15, `${kind}: legs swing while walking (${walking.swing})`);
    assert.ok(resting.swing < 0.01, `${kind}: legs rest while standing (${resting.swing})`);
    assert.equal(walking.lift, 0, `${kind}: the body does not hop`);
    assert.equal(walking.sizes, 1, `${kind}: the body does not stretch`);
  }
}

async function workshops(page) {
  await page.evaluate(() => {
    __farm.store.me.level = 100;
    for (const s of __farm.stations.list) { if (s.id !== 'coixay') __farm.layout.place(`station:${s.id}`); if (s.state === 'locked') s.state = 'idle'; }
  });
  await page.waitForFunction(() => __farm.stations.list.length === 12 && __farm.stations.list.every((s) => s.placed), null, { timeout: 30000 });
  for (const id of ['quanvat', 'coixay']) {
    await page.evaluate((name) => {
      const s = __farm.stations.byId(name), recipe = Object.values(__farm.store.catalog.machines[name].recipes)[0], at = Date.now() + 300000;
      __farm.store.me.machines[name] = { [recipe.id]: { recipe: recipe.id, ready: false, processing: true, readyAt: at, currentReadyAt: at, cycleMs: 600000, queue: 7 } };
      __farm.look(s.x, s.z, 0.65);
    }, id);
    await page.waitForFunction((name) => {
      const { state, tag } = __farm.stations.byId(name), done = Number(tag.dataset.progress);
      return state === 'working' && tag.textContent.includes('📦7') && done >= 40 && done <= 60;
    }, id, { timeout: 15000 });
    await page.evaluate((name) => { const job = Object.values(__farm.store.me.machines[name])[0]; job.ready = true; job.completed = 1; }, id);
    await page.waitForFunction((name) => {
      const { state, tag } = __farm.stations.byId(name), r = tag.getBoundingClientRect();
      return state === 'done' && tag.textContent.includes('Xong!') && r.top >= 0 && r.bottom < innerHeight - 210;
    }, id, { timeout: 15000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/workshop-${id}-1280.png` });
  }
}

async function sheets(page, width) {
  await page.click('#bMore'); await page.waitForSelector('#prodSheet:not([hidden])'); await settle(page, '#prodSheet');
  await page.screenshot({ path: `${out}/menu-${width}.png` });
  assert.deepEqual(await page.evaluate(() => {
    const visible = (id) => { const r = document.querySelector(id).getBoundingClientRect(); return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth; };
    const sheet = document.querySelector('#prodSheet .sheet').getBoundingClientRect();
    return { overflow: document.documentElement.scrollWidth > innerWidth, seedToggle: visible('#seedToggle'), close: visible('#prodClose'), sheetFits: sheet.left >= 0 && sheet.right <= innerWidth };
  }), { overflow: false, seedToggle: true, close: true, sheetFits: true }, `${width}px layout`);
  await page.click('#prodRows .more-card:first-of-type button');
  assert.equal(await page.locator('#prodTitle').textContent(), 'Thu mua');
  await page.waitForSelector('#wantItem');
  await page.screenshot({ path: `${out}/wants-${width}.png` });
  assert.equal(await page.locator('#prodSheet .sheet').evaluate((el) => el.scrollWidth > el.clientWidth), false, `${width}px wanted ads overflow`);
  await page.click('#prodClose');
  await page.click('#bMachines'); await settle(page, '#prodSheet');
  await page.screenshot({ path: `${out}/machines-${width}.png` });
  assert.equal(await page.locator('#prodTitle').textContent(), 'Chế biến');
  if (width === 390) {
    await page.evaluate(() => { __farm.store.me.level = 100; __farm.openProd('machines', 'xuongcaocap'); });
    await settle(page, '#prodSheet');
    // it scrolls into view with the next frame, which can take long without a GPU
    await page.waitForFunction(() => {
      const row = document.querySelector('#prodTabs').getBoundingClientRect(), tab = document.querySelector('#prodTabs [aria-selected="true"]').getBoundingClientRect();
      return tab.left >= row.left && tab.right <= row.right && tab.height >= 44;
    }, null, { timeout: 15000 });
    await page.evaluate(() => { __farm.store.me.level = 1; });
  }
  await page.click('#prodClose');
  await page.click('#khoBtn'); await page.waitForSelector('#store:not([hidden])'); await settle(page, '#store');
  await page.screenshot({ path: `${out}/inventory-${width}.png` });
  assert.equal(await page.locator('#store .sheet').evaluate((el) => el.scrollWidth > el.clientWidth), false, `${width}px inventory overflow`);
  await page.click('#storeClose');
}

async function audit(width) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, deviceScaleFactor: 1 });
  // Keep made-up states on the page: the real refresh timer would replace them.
  await page.addInitScript(() => { const set = window.setInterval; window.setInterval = (fn, ms, ...args) => (ms === 20_000 ? 0 : set(fn, ms, ...args)); });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${address}/farm/#debug`);
  await page.waitForFunction(() => window.__farm?.store.me && document.querySelector('#boot').hidden, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/farm-${width}.png` });
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#tags .tag')].every((el) => {
    const style = getComputedStyle(el); if (style.visibility === 'hidden' || style.display === 'none') return true;
    const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight - 210;
  })), true, `${width}px world labels fit`);
  await page.evaluate(() => { __farm.G.holdGold = 123456789; return __farm.refresh(); });
  await page.waitForFunction(() => document.querySelector('#gold').textContent.startsWith('123'), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => document.querySelector('#muteBtn').getBoundingClientRect().right <= innerWidth), true, `${width}px header fits a rich player`);
  await page.evaluate(() => { __farm.G.holdGold = null; return __farm.refresh(); });
  await sheets(page, width);
  if (width === 390) {
    await page.evaluate(() => { __farm.store.visitors = [{ id: 2, name: 'Farmer 2' }]; __farm.syncGuest(); __farm.look(1, 26, 0.9); });
    await page.waitForFunction(() => { const { guest } = __farm.life; return guest.z < 33 && guest.tag.textContent === 'Farmer 2' && guest.pic.ready; }, null, { timeout: 30000 });
    await page.screenshot({ path: `${out}/visitor-390.png` });
    await gallery(page);
  }
  if (width === 1280) { await animals(page); await workshops(page); }
  assert.deepEqual(errors, [], `${width}px browser errors`);
  console.log(`PASS ${width}px`);
  await page.close();
}

try { for (const width of [320, 390, 768, 1280]) await audit(width); } finally { await browser.close(); await app.close(); }
