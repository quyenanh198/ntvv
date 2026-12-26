import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../server/src/app.js';
import { openDb } from '../dev/farm-tables.js';
import { ANIMALS } from '../server/src/game.js';

// Cloudflare counts every row read and written against a daily limit. A farm of 400 plots and 100 animals must cost
// what a small one does: its document is one row.
const PLOTS = 400;
const HERD = 100;

function largeFarms() {
  const db = openDb(':memory:');
  const count = { read: 0 };
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = prepare(sql);
    for (const method of ['get', 'all', 'run']) {
      const call = statement[method].bind(statement);
      statement[method] = (...args) => {
        const result = call(...args);
        if (method !== 'run') count.read += Array.isArray(result) ? result.length : 1;
        return result;
      };
    }
    return statement;
  };
  const app = buildApp({ db, logger: false, config: { mockChatUser: { id: 1, username: 'a', display_name: 'A' }, chatApiUrl: 'http://127.0.0.1:9', upstreamTimeoutMs: 20 } });
  const now = Date.now();
  for (const id of [1, 2]) {
    db.prepare('INSERT INTO farmers (user_id, name, gold, gems, xp, plots_count, created_at, last_seen_at) VALUES (?, ?, 100000000, 5, 3000000, ?, ?, ?)').run(id, `F${id}`, PLOTS, now, now);
    for (let i = 0; i < PLOTS; i += 1) db.prepare("INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at) VALUES (?, ?, 'carot', ?, ?)").run(id, i, now - 1000, now - 1);
    const kinds = Object.keys(ANIMALS);
    for (let i = 0; i < HERD; i += 1) db.prepare('INSERT INTO animals (owner_id, kind, ready_at) VALUES (?, ?, ?)').run(id, kinds[i % kinds.length], now + 1e8);
  }
  const written = db.prepare('SELECT total_changes()').pluck();
  const rows = async (options) => {
    count.read = 0;
    const before = written.get();
    const res = await app.inject(options);
    assert.equal(res.statusCode, 200, res.body);
    return { read: count.read, written: written.get() - before };
  };
  return { db, app, rows };
}

const within = (used, read, written, what) => {
  assert.ok(used.read <= read, `${what} read ${used.read} rows, allowed ${read}`);
  assert.ok(used.written <= written, `${what} wrote ${used.written} rows, allowed ${written}`);
};

test('looking at a farm reads a few dozen rows and writes none', async (t) => {
  const { app, rows } = largeFarms();
  t.after(() => app.close());
  await rows({ url: '/farm/api/state?slim=1' });
  within(await rows({ url: '/farm/api/state?slim=1' }), 60, 0, 'own farm');
  await rows({ url: '/farm/api/farm/2' });
  within(await rows({ url: '/farm/api/farm/2' }), 60, 0, 'visit');
  within(await rows({ url: '/farm/api/farm/2?presence=1' }), 15, 0, 'heartbeat of a visit');
});

test('a command for the whole farm writes a handful of rows', async (t) => {
  const { db, app, rows } = largeFarms();
  t.after(() => app.close());
  const post = (url, payload = {}) => rows({ method: 'POST', url: `/farm/api/${url}`, payload, headers: { 'idempotency-key': `budget-${url}-0123456789` } });
  await rows({ url: '/farm/api/state?slim=1' });
  db.prepare('UPDATE farmers SET dog_until = ?').run(Date.now() + 1e8);
  within(await post('poach-all', { ownerId: 2 }), 80, 14, 'poach-all');
  within(await post('harvest-help', { ownerId: 2, all: true }), 80, 14, 'harvest-help');
  within(await post('harvest-all'), 80, 14, 'harvest-all');
  assert.equal(db.prepare("SELECT qty FROM inventory WHERE owner_id = 1 AND item = 'carot'").get().qty >= PLOTS * 4, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plots').get().n, 0);
  within(await post('plant-all', { crop: 'carot' }), 80, 14, 'plant-all');
  within(await post('water-all'), 80, 14, 'water-all');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plots WHERE owner_id = 1 AND watered = 1').get().n, PLOTS);
  within(await post('plant-help', { ownerId: 2 }), 80, 14, 'plant-help');
  within(await post('water-help-all', { ownerId: 2 }), 80, 14, 'water-help-all');
});

test('a ready herd is collected into one inventory entry per product', async (t) => {
  const { db, app, rows } = largeFarms();
  t.after(() => app.close());
  await rows({ url: '/farm/api/state?slim=1' });
  db.prepare("INSERT INTO inventory (owner_id, item, qty) VALUES (1, 'thucan', 10000)").run();
  db.prepare('UPDATE animals SET ready_at = ? WHERE owner_id = 1').run(Date.now() - 1);
  within(await rows({ url: '/farm/api/state?slim=1' }), 80, 6, 'ready herd');
  const products = Object.keys(ANIMALS).map((kind) => ANIMALS[kind].product);
  const stored = db.prepare("SELECT item, qty FROM inventory WHERE owner_id = 1 AND item != 'thucan'").all().filter((r) => products.includes(r.item));
  assert.equal(stored.reduce((sum, r) => sum + r.qty, 0), HERD);
});

test('many trees dying at once are one line of village news', async (t) => {
  const { db, app, rows } = largeFarms();
  t.after(() => app.close());
  db.prepare("UPDATE plots SET crop = 'tao', tree = 1, tree_at = 1, ready_at = ?, fruit_stock = 0 WHERE owner_id = 1").run(Date.now() + 1e8);
  await rows({ url: '/farm/api/state?slim=1' });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plots WHERE owner_id = 1').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE text LIKE '🍂 400 cây %'").get().n, 1);
});
