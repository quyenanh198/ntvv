// End-to-end: real server (mock Chat auth) + a browser playing the game. Run: node scripts/e2e.mjs [screenshotDir]
import { mkdtempSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { buildApp } = await import(`${pathToFileURL(ROOT)}server/src/app.js`);
const { openDb } = await import(`${pathToFileURL(ROOT)}dev/farm-tables.js`);
import { chromium, firefox, webkit } from 'playwright';
const engineName = process.env.NTVV_BROWSER || 'chromium';

const dataDir = mkdtempSync(join(tmpdir(), 'ntvv-e2e-'));
const db = openDb(dataDir);
const app = buildApp({ db, logger: false, config: { dataDir, fast: false, mockChatUser: { id: 1, username: 'e2e', display_name: 'E2E Farmer' } } });
await app.listen({ port: 8091, host: '127.0.0.1' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const out = process.argv[2] || join(tmpdir(), 'ntvv-e2e-shots');
mkdirSync(out, { recursive: true });
const log = [];
const browser = await ({ chromium, firefox, webkit })[engineName].launch(engineName === 'chromium' ? { channel: process.env.NTVV_CHANNEL || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } : {});
// 1) under the server's real CSP: the client must boot without violations
const cspPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
const cspErrs = [];
cspPage.on('console', (m) => { if (/Content Security Policy|violates/i.test(m.text())) cspErrs.push(m.text().slice(0, 140)); });
cspPage.on('pageerror', (e) => cspErrs.push('pageerror ' + e.message));
await cspPage.goto('http://127.0.0.1:8091/farm/');
// engines without WebGL 2 (headless Firefox on CI) cannot draw the game: the page must say so instead of hanging
if (!(await cspPage.evaluate(() => !!document.createElement('canvas').getContext('webgl2')))) {
  await cspPage.waitForSelector('#bootMsg:has-text("WebGL 2")', { timeout: 60000 });
  console.log('PASS no WebGL 2 on this engine: the page says what to do');
  await browser.close(); await app.close(); process.exit(0);
}
try { await cspPage.waitForSelector('#boot[hidden]', { state: 'attached', timeout: 30000 }); }
catch (e) { console.log('boot did not finish:', await cspPage.evaluate(() => document.querySelector('#bootTitle').textContent + ' / ' + document.querySelector('#bootMsg').textContent), JSON.stringify(cspErrs)); throw e; }
await cspPage.waitForTimeout(1500);
// CI WebKit has only software GL (about 0.4 fps). Its release check is the first state under the real CSP.
if (engineName === 'webkit') {
  const loaded = await cspPage.evaluate(() => document.querySelector('#boot').hidden && Number(document.querySelector('#lvl').textContent) >= 1);
  if (!loaded || cspErrs.length) throw new Error(`WebKit startup failed: ${JSON.stringify({ loaded, cspErrs })}`);
  console.log('PASS webkit: the scene boots and loads server state under the real CSP');
  await browser.close(); await app.close(); process.exit(0);
}
await cspPage.close();
// 2) scripted waits need eval, so the driven session bypasses CSP
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, bypassCSP: true });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
const reqs = [];
page.on('response', (r) => { const u = r.url(); if (r.status() >= 400) reqs.push(String(r.status()) + ' ' + u); if (u.includes('/farm/')) reqs.push(`${r.status()} ${u.replace('http://127.0.0.1:8091', '')}`); });
const step = (name, ok, extra = '') => { const line = `${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`; log.push(line); console.log(line); };

await page.goto('http://127.0.0.1:8091/farm/#debug');
await page.waitForFunction(() => window.__farm && window.__farm.store.me, null, { timeout: 30000 });
await wait(1500);
await page.screenshot({ path: `${out}/e2e-1-loaded.png` });
await page.evaluate(() => { const { POND } = __farm.map; __farm.look(POND.x, POND.z); });
await wait(400);
const pond = await page.evaluate(() => { const { POND } = __farm.map; return __farm.toScreen(POND.x, 0.05, POND.z); });
await page.mouse.click(pond.x, pond.y);
await page.waitForFunction(() => !document.querySelector('#prodSheet').hidden && document.querySelector('#prodTitle').textContent === 'Ao cá');
step('the pond opens the fish sheet', true);
await page.click('#prodClose');
db.prepare('INSERT INTO luxury (owner_id, item, at) VALUES (1, ?, ?)').run('vuonhoa', Date.now());
db.prepare('INSERT INTO luxury (owner_id, item, at) VALUES (1, ?, ?)').run('petcho', Date.now());
await page.evaluate(() => __farm.refresh());
step('owned decoration and pet appear in the scene', await page.evaluate(() => __farm.life.gallery().sort().join() === 'petcho,vuonhoa'));
step('seed picker opens and collapses without hiding selection', await page.evaluate(() => {
  const tray = document.querySelector('.tray'), toggle = document.querySelector('#seedToggle');
  const collapsed = tray.classList.contains('seeds-collapsed') && toggle.getAttribute('aria-expanded') === 'false';
  toggle.click();
  const expanded = !tray.classList.contains('seeds-collapsed') && toggle.getAttribute('aria-expanded') === 'true' && document.querySelectorAll('#seeds .seed').length > 1;
  toggle.click();
  return collapsed && expanded && tray.classList.contains('seeds-collapsed') && !!document.querySelector('#seeds .seed[aria-pressed="true"]');
}));
let st = await page.evaluate(() => ({ gold: __farm.store.me.gold, level: __farm.store.me.level, plots: __farm.plots.length, plotsCount: __farm.store.me.plotsCount, seed: __farm.G.seed, boot: document.querySelector('#boot').hidden }));
step('loads real state', st.plots === st.plotsCount && st.plots === 12 && st.boot, JSON.stringify(st));

const goldBefore = st.gold;
await page.evaluate(() => __farm.tapPlot(__farm.plots[0]));
await page.waitForFunction(() => __farm.store.me.plots[0].crop, null, { timeout: 45000 }).catch(async (e) => { console.log('plant did not land:', await page.evaluate(() => document.querySelector('#toast').textContent), JSON.stringify(errs.slice(-5)), await page.evaluate(() => JSON.stringify({ fps: __farm.perf.gap.slice(-20), farmer: __farm.farmer.state, queue: __farm.farmer.queue.length, task: !!__farm.farmer.task, busy: __farm.plots[0].busy, pending: __farm.plots[0].pending }))); throw e; });
st = await page.evaluate(() => ({ crop: __farm.store.me.plots[0].crop, gold: __farm.store.me.gold, state: __farm.plots[0].state }));
step('plant via server', st.crop === 'luami' && st.gold < goldBefore, JSON.stringify(st));
await page.screenshot({ path: `${out}/e2e-2-planted.png` });

await page.evaluate(() => __farm.tapPlot(__farm.plots[0]));
await page.waitForFunction(() => __farm.store.me.plots[0].watered, null, { timeout: 60000 });
step('water via server', true);

db.prepare('UPDATE plots SET ready_at = ?').run(Date.now() - 1000); await page.evaluate(() => __farm.refresh());
await page.waitForFunction(() => __farm.plots[0].state === 'ripe', null, { timeout: 60000 });
await wait(800);
await page.screenshot({ path: `${out}/e2e-3-ripe.png` });
const invBefore = await page.evaluate(() => __farm.store.me.inventory.luami || 0);
await page.evaluate(() => __farm.tapPlot(__farm.plots[0]));
await page.waitForFunction(() => !__farm.store.me.plots[0].crop, null, { timeout: 60000 });
const invAfter = await page.evaluate(() => __farm.store.me.inventory.luami || 0);
step('harvest via server', invAfter > invBefore, `inventory ${invBefore} -> ${invAfter}`);

await page.click('#bPlant');
await page.waitForFunction(() => __farm.store.me.plots.every((p) => p.crop), null, { timeout: 60000 });
step('plant-all fills every empty plot', true);
db.prepare('UPDATE plots SET ready_at = ?').run(Date.now() - 1000);
await page.evaluate(() => __farm.refresh());
await wait(600);
await page.screenshot({ path: `${out}/e2e-4-field.png` });
await page.click('#bHarvest');
await page.waitForFunction(() => __farm.store.me.plots.every((p) => !p.crop), null, { timeout: 60000 });
step('harvest-all empties the field', true);

const g0 = await page.evaluate(() => __farm.store.me.gold);
await page.click('#khoBtn'); await wait(300);
await page.screenshot({ path: `${out}/e2e-5-store.png` });
await page.click('#sellAll');
await page.waitForFunction(() => __farm.life.cart.state !== 'away', null, { timeout: 60000 });
const held = await page.evaluate(() => ({ shown: document.querySelector('#gold').textContent, server: __farm.store.me.gold, hold: __farm.G.holdGold }));
step('gold held while the buffalo cart is on the road', held.hold !== null && held.server > g0, JSON.stringify(held));
await page.waitForFunction(() => __farm.life.cart.state === 'away', null, { timeout: 120000 });
await wait(1200);
const done = await page.evaluate(() => ({ shown: document.querySelector('#gold').textContent, server: __farm.store.me.gold, hold: __farm.G.holdGold }));
step('gold released when the cart leaves', done.hold === null && Number(done.shown.replace(/\D/g, '')) === done.server, JSON.stringify(done));
await page.screenshot({ path: `${out}/e2e-6-sold.png` });

await page.goto('http://127.0.0.1:8091/farm/?again=1#debug', { waitUntil: 'load' }); // a normal second visit, not a forced reload
await page.waitForFunction(() => window.__farm && window.__farm.store.me, null, { timeout: 30000 });
const after = await page.evaluate(() => ({ gold: __farm.store.me.gold, plots: __farm.plots.length }));
step('reload restores the same farm', after.gold === done.server && after.plots === 12, JSON.stringify(after));

const nx = await page.evaluate(() => __farm.store.me.expandNext);
step('expansion offered', !!nx, JSON.stringify(nx));

// ---- P3: machines. The mill in the scene follows the server's job state ----
db.prepare('UPDATE farmers SET xp = 100000, gold = 1000000 WHERE user_id = 1').run();
db.prepare("INSERT INTO inventory (owner_id, item, qty) VALUES (1, 'luami', 10)").run();
await page.evaluate(() => __farm.refresh());
await page.waitForFunction(() => __farm.stations.byId('coixay').state === 'idle', null, { timeout: 60000 });
await page.click('#bMachines');
await page.waitForSelector('#prodRows .cta');
await page.screenshot({ path: `${out}/e2e-7-machines.png` });
await page.evaluate(() => [...document.querySelectorAll('#prodRows .cta')].find((b) => b.textContent === 'Chế 1 mẻ').click());
await page.waitForFunction(() => Object.keys(__farm.store.me.machines.coixay || {}).length > 0, null, { timeout: 60000 });
await page.waitForFunction(() => __farm.stations.byId('coixay').state === 'working', null, { timeout: 60000 });
step('machine job queued by the server; mill starts working', await page.evaluate(() => __farm.store.me.inventory.luami === 8));
db.prepare("UPDATE machine_jobs SET ready_at = ? WHERE kind = 'coixay'").run(Date.now() - 1000);
await page.evaluate(() => __farm.refresh());
await page.waitForFunction(() => __farm.stations.byId('coixay').state === 'done', null, { timeout: 60000 });
await page.screenshot({ path: `${out}/e2e-8-mill-done.png` });
await page.evaluate(() => [...document.querySelectorAll('#prodRows .cta')].find((b) => b.textContent === 'Lấy thành phẩm').click());
await page.waitForFunction(() => (__farm.store.me.inventory.botmi || 0) >= 1 && __farm.stations.byId('coixay').state === 'idle', null, { timeout: 60000 });
step('finished goods collected; mill returns to idle', true);
await page.click('#prodClose');

// ---- P3: barn. Buy, feed, collect all go through the server ----
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Chuồng trại") button');
await page.waitForSelector('#prodRows .cta');
await page.evaluate(() => [...document.querySelectorAll('#prodRows .row')].find((r) => r.textContent.includes('Gà') && r.querySelector('.cta:not(:disabled)')).querySelector('.cta').click());
await page.waitForFunction(() => (__farm.store.me.animals || []).some((a) => a.kind === 'ga'), null, { timeout: 60000 });
await page.waitForFunction(() => [...__farm.herd.animals.values()].some((a) => a.kind === 'ga' && a.status === 'hungry' && a.needs === 'thucan'));
step('hungry animal shows the feed art', true);
await page.evaluate(() => {
  const chicken = __farm.store.me.animals.find(a => a.kind === 'ga');
  __farm.herd.sync({ ...__farm.store.me, animals: [{ ...chicken, ready_at: Date.now() - 1000, ready: true }] });
});
await page.waitForFunction(() => [...__farm.herd.animals.values()].some((a) => a.kind === 'ga' && a.status === 'ready' && a.needs === 'trung'));
step('ready animal shows its product art', true);
await page.evaluate(() => { document.querySelector('#prodSheet').hidden = true; const a = [...__farm.herd.animals.values()].find((x) => x.kind === 'ga'); __farm.look(a.x, a.z, 0.6); });
await page.waitForTimeout(700);
await page.screenshot({ path: `${out}/e2e-animal-product-bubble.png` });
await page.evaluate(() => { document.querySelector('#prodSheet').hidden = false; __farm.look(2.5, 4.2, 1); });
await page.evaluate(() => __farm.herd.sync(__farm.store.me));
db.prepare("INSERT INTO inventory (owner_id, item, qty) VALUES (1, 'thucan', 20)").run();
await page.evaluate(() => __farm.refresh());
// the server auto-feeds hungry animals when feed is in the barn (autoTend); the UI must reflect that either way
await page.evaluate(() => [...document.querySelectorAll('#prodRows .cta')].find((b) => b.textContent === 'Cho ăn' && !b.disabled)?.click());
await page.waitForFunction(() => (__farm.store.me.animals || []).every((a) => a.ready_at != null), null, { timeout: 60000 });
db.prepare('UPDATE animals SET ready_at = ?').run(Date.now() - 1000);
await page.evaluate(() => __farm.refresh());
await page.screenshot({ path: `${out}/e2e-9-barn.png` });
// with feed in the barn the server also collects ripe products on its own
await page.waitForFunction(() => (__farm.store.me.inventory.trung || 0) >= 1, null, { timeout: 60000 });
step('barn: buy via the server; server feeds and collects with feed in stock', true);
// the herd in the scene follows what the server says: a hen, then a cow bought through the sheet
await page.waitForFunction(() => [...__farm.herd.animals.values()].some((a) => a.kind === 'ga'), null, { timeout: 60000 });
await page.evaluate(() => [...document.querySelectorAll('#prodRows .row')].find((r) => r.querySelector('b')?.textContent === 'Bò' && r.querySelector('.cta:not(:disabled)'))?.querySelector('.cta').click());
await page.waitForFunction(() => (__farm.store.me.animals || []).some((a) => a.kind === 'bo') && [...__farm.herd.animals.values()].some((a) => a.kind === 'bo'), null, { timeout: 60000 });
step('herd in the scene follows the server: hen and cow appear', true);
await page.click('#prodClose');
await page.evaluate(() => { const cow = [...__farm.herd.animals.values()].find((a) => a.kind === 'bo'); __farm.look(cow.x, cow.z, 0.6); });
await wait(1500);
await page.screenshot({ path: `${out}/e2e-p3-herd.png` });
await page.evaluate(() => __farm.look(2.5, 4.2, 1));

// ---- P3: orders. Delivery pays out only when the server accepts it ----
await page.evaluate(() => __farm.refresh());
const order = await page.evaluate(() => __farm.store.me.orders[0]);
step('server offers orders', !!order && Object.keys(order.items).length > 0, JSON.stringify(order?.items));
for (const [item, qty] of Object.entries(order.items)) db.prepare('INSERT INTO inventory (owner_id, item, qty) VALUES (1, ?, ?)').run(item, qty);
await page.evaluate(() => __farm.refresh());
const goldBeforeOrder = await page.evaluate(() => __farm.store.me.gold);
await page.click('#bOrders');
await page.waitForSelector('#prodRows .cta');
await page.screenshot({ path: `${out}/e2e-10-orders.png` });
await page.evaluate(() => [...document.querySelectorAll('#prodRows .cta')].find((b) => b.textContent === 'Giao hàng' && !b.disabled).click());
await page.waitForFunction((id) => !__farm.store.me.orders.some((o) => o.id === id), order.id, { timeout: 60000 });
const goldAfterOrder = await page.evaluate(() => __farm.store.me.gold);
step('order delivered; gold granted by the server', goldAfterOrder > goldBeforeOrder, `${goldBeforeOrder} -> ${goldAfterOrder}`);
await page.click('#prodClose');

// ---- P4: visit a neighbour, poach a ripe plot, water-help a growing one ----
const t0 = Date.now();
db.prepare('INSERT INTO farmers (user_id, name, gold, gems, plots_count, created_at, xp) VALUES (2, ?, 100, 0, 12, ?, 500)').run('Hàng Xóm', t0);
db.prepare("INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, watered) VALUES (2, 0, 'luami', ?, ?, 0)").run(t0 - 600000, t0 - 1000);
db.prepare("INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, watered) VALUES (2, 1, 'carot', ?, ?, 0)").run(t0 - 1000, t0 + 3600000);
const stockBefore = await page.evaluate(() => __farm.store.me.inventory.luami || 0);
const goldBeforeVisit = await page.evaluate(() => __farm.store.me.gold);
await page.evaluate(() => __farm.visitFarm(2));
await page.waitForFunction(() => document.body.classList.contains('visiting'), null, { timeout: 60000 });
await wait(500);
await page.screenshot({ path: `${out}/e2e-11-visit.png` });
step('visiting shows the neighbour\'s land', await page.evaluate(() => __farm.plots[0].state === 'ripe' && __farm.plots[1].state === 'growing' && document.querySelector('#visitName').textContent.includes('Hàng Xóm')));
step('visitor scene hides my decorations', await page.evaluate(() => __farm.life.gallery().length === 0));
await page.evaluate(() => __farm.tapPlot(__farm.plots[0]));
await page.waitForFunction((n) => (__farm.store.me.inventory.luami || 0) > n, stockBefore, { timeout: 60000 });
step('poach: the server grants the item', true);
await page.evaluate(() => __farm.tapPlot(__farm.plots[1]));
await page.waitForFunction((g) => __farm.store.me.gold > g, goldBeforeVisit, { timeout: 60000 });
step('water-help: the server pays the helper', true);
// bulk poach, gift and ask, all decided by the server
for (const i of [2, 3]) db.prepare("INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, watered) VALUES (2, ?, 'luami', ?, ?, 0)").run(i, t0 - 600000, t0 - 1000);
await page.evaluate(() => __farm.visitFarm(2));
await page.waitForFunction(() => [...document.querySelectorAll('#visitActs button')].some(b => b.textContent === 'Hái ké hết' && !b.disabled), null, { timeout: 60000 });
const stock2 = await page.evaluate(() => __farm.store.me.inventory.luami || 0);
await page.click('#visitActs button:has-text("Hái ké hết")');
await page.waitForFunction((n) => (__farm.store.me.inventory.luami || 0) >= n + 2, stock2, { timeout: 60000 });
step('poach-all: the server grants every ripe plot', true);
await page.click('#visitActs button:has-text("Tặng vàng")');
const goldPre = await page.evaluate(() => __farm.store.me.gold);
await page.click('#prodRows .amounts button >> nth=0');
await page.waitForFunction((g) => __farm.store.me.gold <= g - 100, goldPre, { timeout: 60000 });
step('gold gift: server moves the gold', db.prepare('SELECT gold FROM farmers WHERE user_id = 2').get().gold > 100);
await page.click('#prodClose');
await page.click('#visitActs button:has-text("Xin vàng")');
await page.click('#prodRows .amounts button >> nth=1');
await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('lời xin'), null, { timeout: 60000 });
step('gold ask: request stored by the server', db.prepare("SELECT COUNT(*) n FROM gold_requests WHERE from_id = 1 AND to_id = 2 AND status = 'open'").get().n === 1);
await page.click('#prodClose');
await page.evaluate(() => __farm.leaveVisit());
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Xin/Cho vàng") button');
await page.waitForFunction(() => document.querySelector('#prodRows').textContent.includes('Bạn xin Hàng Xóm'), null, { timeout: 60000 });
step('requests sheet lists my ask', true);
await page.click('#prodClose');
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Bảng kẻ trộm") button');
await page.waitForFunction(() => document.querySelector('#prodTitle').textContent === 'Bảng kẻ trộm' && !document.querySelector('#prodRows').textContent.includes('Đang tải'), null, { timeout: 60000 });
step('thief board opens from the server', true);
await page.click('#prodClose');
await page.evaluate(() => __farm.visitFarm(2));
await page.evaluate(() => __farm.leaveVisit());
step('back home restores my farm', await page.evaluate(() => !document.body.classList.contains('visiting') && __farm.plots[0].cropKey === null));
step('returning home restores my decoration and pet', await page.evaluate(() => __farm.life.gallery().length === 2));
await page.screenshot({ path: `${out}/e2e-12-home.png` });

// ---- dynamic layout: farm blocks and workshops never overlap; the player can rearrange ----
db.prepare('UPDATE farmers SET plots_count = 36 WHERE user_id = 1').run();
await page.evaluate(() => __farm.refresh());
await page.waitForFunction(() => __farm.plots.length === 36, null, { timeout: 60000 });
const clash = await page.evaluate(() => {
  const st = __farm.stations.list.filter((s) => s.placed && s.id !== 'coixay'), pl = __farm.plots.filter((p) => p.i >= 12);
  let min = 1e9;
  for (const s of st) for (const p of pl) min = Math.min(min, Math.hypot(s.x - p.x, s.z - p.z));
  const sep = st.flatMap((a, i) => st.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.z - b.z)));
  return { stations: st.length, blocks: pl.length / 12, minStationToPlot: +min.toFixed(1), minStationGap: +Math.min(...sep).toFixed(1) };
});
step('farm blocks and workshops share no lot', clash.minStationToPlot >= 3.2 && clash.minStationGap >= 5 && clash.blocks === 2, JSON.stringify(clash));
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Sắp xếp phố xưởng") button');
await page.waitForFunction(() => document.body.classList.contains('editing'), null, { timeout: 15000 });
const moved = await page.evaluate(() => {
  const l = __farm.layout, key = [...l.items.keys()].find((k) => k.startsWith('station:'));
  const from = { ...l.at(key) }; let free = null;
  for (let r = 0; r < 7 && !free; r += 1) for (let c = 0; c < 6 && !free; c += 1) if (__farm.map.isLand(c, r) && !l.occupantAt(c, r)) free = { c, r };
  __farm.editCell({ c: from.c, r: from.r }); __farm.editCell(free);
  return { key, free, now: { ...l.at(key) }, saved: !!localStorage.getItem('ntvv3d-layout-1') };
});
step('a workshop moved to a free lot and the choice is saved', moved.now.c === moved.free.c && moved.now.r === moved.free.r && moved.saved, JSON.stringify(moved));
await wait(1500);
await page.screenshot({ path: `${out}/e2e-p3-edit.png` });
await page.click('#editDone');
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => document.querySelector('#boot').hidden, null, { timeout: 60000 });
step('after a reload the layout is the one the player chose', await page.evaluate((m) => { const v = __farm.layout.at(m.key); return v && v.c === m.free.c && v.r === m.free.r; }, moved));

// ---- P3: the twelve workshops mirror the server's jobs ----
await page.waitForFunction(() => __farm.stations && __farm.stations.list.length === 12, null, { timeout: 60000 });
step('twelve workshops exist', true);
const recipe = await page.evaluate(() => { const r = Object.values(__farm.store.catalog.machines.lonuong.recipes)[0]; return { id: r.id, in: r.in }; });
for (const [item, n] of Object.entries(recipe.in)) db.prepare('INSERT INTO inventory (owner_id, item, qty) VALUES (1, ?, ?)').run(item, n * 3);
await page.evaluate(() => __farm.refresh());
await page.click('#bMachines');
await page.click('#prodTabs button:has-text("Lò nướng cá")');
await page.click('#prodRows .row button:has-text("Chế 1 mẻ") >> nth=0');
await page.waitForFunction(() => __farm.stations.byId('lonuong').state === 'working', null, { timeout: 60000 });
step('machine job running; its building works', true);
await page.click('#prodClose');
await page.evaluate(() => { __farm.look(27, 0, 0.9); });
await wait(1200);
await page.screenshot({ path: `${out}/e2e-p3-street.png` });
db.prepare("UPDATE machine_jobs SET ready_at = ? WHERE owner_id = 1 AND kind = 'lonuong'").run(Date.now() - 1000);
await page.evaluate(() => __farm.refresh());
await page.waitForFunction(() => __farm.stations.byId('lonuong').state === 'done', null, { timeout: 60000 });
step('finished job shows its product art on the building', await page.evaluate(() => __farm.stations.byId('lonuong').product === 'canuong'));
await page.evaluate(() => { const s = __farm.stations.byId('lonuong'); __farm.look(s.x, s.z, 1.05); });
await wait(700);
step('finished workshop label fits the view', await page.evaluate(() => {
  const tag = __farm.stations.byId('lonuong').tag, r = tag.getBoundingClientRect(), style = getComputedStyle(tag);
  return style.display !== 'none' && style.visibility !== 'hidden' && r.top >= 0 && r.bottom <= innerHeight - 210 && r.left >= 0 && r.right <= innerWidth;
}));
await page.screenshot({ path: `${out}/e2e-p3-done.png` });
await page.evaluate(() => __farm.look(2.5, 4.2));

// ---- P5: secondary systems, every outcome decided by the server ----
await page.click('#bMore');
await page.waitForSelector('#prodRows .row');
db.prepare('UPDATE farmers SET gems = gems + 50 WHERE user_id = 1').run(); db.prepare('DELETE FROM plots WHERE owner_id = 1 AND idx = 0').run(); await page.evaluate(() => __farm.refresh());
const MODES = ['stars', 'festival', 'skills', 'luxury', 'lottery', 'collections', 'energy', 'dog', 'fish', 'trees', 'speed'];
for (const mode of MODES) {
  await page.evaluate((m) => document.querySelector('#bMore').click() || 0, mode);
  const idx = MODES.indexOf(mode);
  await page.click(`#prodRows .row:nth-of-type(${idx + 2}) button`); // the first entry is the wanted ads
  await page.waitForFunction(() => document.querySelector('#prodRows').children.length > 1 && !document.querySelector('#prodRows').textContent.includes('Đang tải'), null, { timeout: 60000 });
  if (mode === 'skills') {
    const before = await page.evaluate(() => __farm.store.me.skills.points);
    await page.click('#prodRows .row button:not([disabled])');
    await page.waitForFunction((n) => __farm.store.me.skills.points < n, before, { timeout: 60000 });
    step('skill learned; points decided by the server', true);
    step('close control stays visible in a long sheet', await page.evaluate(() => {
      const sheet = document.querySelector('#prodSheet .sheet'); sheet.scrollTop = sheet.scrollHeight;
      const button = document.querySelector('#prodClose').getBoundingClientRect();
      const frame = sheet.getBoundingClientRect();
      return button.top >= frame.top && button.bottom <= frame.bottom && button.right <= frame.right;
    }));
  }
  if (mode === 'dog') {
    await page.click('#prodRows .row button:not([disabled])');
    await page.waitForFunction(() => __farm.store.me.dog.active, null, { timeout: 60000 });
    step('dog hired; server records it', true);
    step('the dog on guard appears in the scene', await page.evaluate(() => __farm.life.hasDog()));
  }
  if (mode === 'fish') {
    const before = await page.evaluate(() => __farm.store.me.energy.current);
    await page.click('#prodRows .row button:has-text("Câu")');
    await page.waitForFunction((n) => __farm.store.me.energy.current < n, before, { timeout: 60000 });
    step('fishing costs energy; the server decides the catch', true);
  }
  if (mode === 'trees') {
    await page.click('#prodRows .row button:has-text("Trồng"):not([disabled]) >> nth=0');
    await page.waitForFunction(() => __farm.store.me.plots.some((p) => p.tree), null, { timeout: 60000 });
    step('fruit tree planted by the server', true);
    db.prepare('UPDATE plots SET fruit_stock = 6 WHERE owner_id = 1 AND tree = 1').run();
    await page.evaluate(() => __farm.refresh());
    await page.waitForFunction(() => __farm.plots.some(p => p.isTree && p.stage === 'ripe' && p.tag.textContent.includes('×6')));
    db.prepare('UPDATE plots SET fruit_stock = 2 WHERE owner_id = 1 AND tree = 1').run();
    await page.evaluate(() => __farm.refresh());
    await page.waitForFunction(() => __farm.plots.some(p => p.isTree && p.stage === 'ripe' && p.tag.textContent.includes('×2')));
    step('the fruit count on the tree follows the server', true);
    // uprooting asks first
    const row = page.locator('#prodRows .row', { hasText: '· ô ' }).first(), trees = () => page.evaluate(() => __farm.store.me.plots.filter((p) => p.tree).length), before = await trees();
    await row.locator('button:has-text("Nhổ cây")').click();
    step('uprooting a tree warns before it does anything', (await row.textContent()).includes('không hoàn vàng') && await trees() === before);
    await row.locator('button:has-text("Nhổ hẳn")').click();
    await page.waitForFunction((n) => __farm.store.me.plots.filter((p) => p.tree).length < n, before, { timeout: 60000 });
    step('the server removes the tree', true);
    await page.locator('#prodRows .row button:has-text("Trồng"):not([disabled])').first().click();
    await page.waitForFunction(() => __farm.store.me.plots.some((p) => p.tree), null, { timeout: 60000 });
    db.prepare('UPDATE plots SET fruit_stock = 0 WHERE owner_id = 1 AND tree = 1').run();
    await page.evaluate(() => __farm.refresh());
    await page.waitForFunction(() => __farm.plots.some(p => p.isTree && p.fruits === 0 && p.state === 'growing'));
  }
  if (mode === 'speed') {
    const g = await page.evaluate(() => __farm.store.me.gems);
    await page.click('#prodRows .row button:has-text("Tăng tốc"):not([disabled]) >> nth=0');
    await page.waitForFunction((n) => __farm.store.me.gems < n, g, { timeout: 60000 });
    step('speed-up charged in gems by the server', true);
  }
  if (mode === 'lottery') {
    const before = await page.evaluate(() => __farm.store.me.gold);
    await page.click('#prodRows .amounts button >> nth=0');
    await page.waitForFunction((g) => __farm.store.me.gold < g, before, { timeout: 60000 });
    step('lottery ticket bought; server takes the gold', true);
  }
  if (mode === 'luxury') {
    await page.waitForFunction(async () => {
      const img = [...document.querySelectorAll('#prodRows .row img')].at(-1);
      if (!img) return false;
      img.scrollIntoView({ block: 'nearest' });
      try { await img.decode(); return img.isConnected && img.naturalWidth > 0; } catch { return false; }
    }, null, { timeout: 60000 });
    step('decoration and pet art decodes in the sheet', true);
  }
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/e2e-p5-${mode}.png` });
  step(`${mode} sheet renders from server state`, true);
  await page.click('#prodClose');
}
db.prepare('UPDATE farmers SET critter_next_at = ? WHERE user_id = 1').run(Date.now() + 1500);
await page.evaluate(() => __farm.refresh());
await page.waitForSelector('#critter:not([hidden])', { timeout: 60000 });
const gemsBefore = await page.evaluate(() => __farm.store.me.gems);
await page.evaluate(() => document.querySelector('#critter').click());
await page.waitForFunction((n) => __farm.store.me.gems > n, gemsBefore, { timeout: 60000 });
step('critter caught within the server window; gems granted by the server', true);

// ---- P4/P5: daily quests and the ranking come from the server ----
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Nhiệm vụ ngày") button');
await page.waitForSelector('#prodRows .row');
step('daily quests listed from the server', await page.evaluate(() => document.querySelectorAll('#prodRows .row').length >= 4));
await page.click('#prodClose');
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Bảng xếp hạng") button');
await page.waitForFunction(() => document.querySelector('#prodRows').textContent.includes('(bạn)'), null, { timeout: 60000 });
step('ranking lists the player', true);
await page.click('#prodClose');

// ---- wanted ads, upgrades, everything at once in the workshops, and the report after being away ----
db.prepare('UPDATE farmers SET gold = 90000000 WHERE user_id = 1').run();
db.prepare("INSERT INTO inventory (owner_id, item, qty) VALUES (1, 'luami', 40)").run();
db.prepare("INSERT INTO wants (owner_id, item, qty, filled, price, created_at) VALUES (2, 'luami', 5, 0, 1000, ?)").run(Date.now());
await page.evaluate(() => __farm.refresh());
step('a red dot shows that someone wants what I have', await page.evaluate(() => document.querySelector('#bMore').classList.contains('news')));
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Thu mua") button');
await page.click('#prodRows .row:has-text("Hàng Xóm") button:has-text("Bán 5")');
await page.waitForFunction(() => __farm.store.me.inventory.luami === 35, null, { timeout: 60000 });
step('wanted ad filled; the server moves goods and gold', db.prepare('SELECT COUNT(*) n FROM wants').get().n === 0);
await page.fill('#wantFind', 'trung'); await page.fill('#wantQty', '3');
await page.click('#prodRows button:has-text("Đăng tin")');
await page.waitForSelector('#prodRows button:has-text("Hủy, hoàn")');
step('my wanted ad is posted from an unaccented search', db.prepare('SELECT qty FROM wants WHERE owner_id = 1').get().qty === 3);
await page.click('#prodRows button:has-text("Hủy, hoàn")');
await page.waitForFunction(() => !document.querySelector('#prodRows').textContent.includes('Hủy, hoàn'), null, { timeout: 60000 });
step('cancelling takes it off the board', db.prepare('SELECT COUNT(*) n FROM wants').get().n === 0);
await page.click('#prodClose');
await page.click('#bMachines');
await page.click('#prodRows button:has-text("Nâng cấp máy")');
await page.waitForFunction(() => Object.values(__farm.store.me.machineLevels || {}).includes(1), null, { timeout: 60000 });
step('workshop upgraded by the server', true);
await page.click('#prodRows button:has-text("Chế hết mọi máy")');
await page.waitForFunction(() => Object.values(__farm.store.me.machines).some((jobs) => Object.keys(jobs).length), null, { timeout: 60000 });
db.prepare('UPDATE machine_jobs SET ready_at = ? WHERE owner_id = 1').run(Date.now() - 1000);
await page.evaluate(() => __farm.refresh());
await page.click('#prodRows button:has-text("Lấy hết thành phẩm")');
await page.waitForFunction(() => Object.values(__farm.store.me.machines).every((jobs) => Object.values(jobs).every((j) => !j.ready)), null, { timeout: 60000 });
step('all workshops filled and emptied with one tap each', true);
await page.click('#prodClose');
await page.click('#bMore'); await page.click('#prodRows .row:has-text("Chuồng trại") button');
const room = await page.evaluate(() => __farm.store.me.barns.ga.capacity);
await page.click('#prodRows .row:has-text("Gà") button:has-text("Mở chuồng")');
await page.waitForFunction((n) => __farm.store.me.barns.ga.capacity > n, room, { timeout: 60000 });
step('barn enlarged by the server', true);
await page.click('#prodClose');
db.prepare('UPDATE farmers SET away_report_json = ? WHERE user_id = 1').run(JSON.stringify({ since: Date.now() - 7200000, until: Date.now(), total: 4, items: [{ id: 'luami', qty: 4 }], thieves: [{ id: 2, name: '<img src=x>', qty: 4, times: 1 }] }));
await page.evaluate(() => __farm.refresh());
await page.waitForFunction(() => document.querySelector('#prodTitle').textContent === 'Trong lúc bạn vắng mặt' && !document.querySelector('#prodSheet').hidden, null, { timeout: 60000 });
step('the report after being away shows names as plain text', await page.evaluate(() => document.querySelector('#prodRows').textContent.includes('<img src=x>') && !document.querySelector('#prodRows img[src="x"]')));
await wait(500);
await page.screenshot({ path: `${out}/e2e-away.png` });
step('the report is shown once', db.prepare('SELECT away_report_json r FROM farmers WHERE user_id = 1').get().r === null);
await page.click('#prodClose');

const catalogCalls = reqs.filter((r) => r.includes('/api/catalog')).length;
const stateCalls = reqs.filter((r) => r.includes('/api/state')).length;
step('catalog requested once per page load', catalogCalls <= 3, `catalog ${catalogCalls}, state ${stateCalls}`);
log.push(`${cspErrs.length ? 'FAIL' : 'PASS'} no CSP violations or page errors under the real CSP ${cspErrs.join(' ; ')}`);
console.log(log.join('\n'));
console.log('js errors:', errs.length ? errs.slice(0, 6).join(' | ') : 'none');
await browser.close(); await app.close();

if (log.some((l) => l.startsWith("FAIL")) || errs.length) process.exitCode = 1;
