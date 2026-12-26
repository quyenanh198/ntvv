import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { openDb } from '../dev/farm-tables.js';

const legacySchema = `
  CREATE TABLE farmers (
    user_id INTEGER PRIMARY KEY, name TEXT NOT NULL, gold INTEGER NOT NULL,
    gems INTEGER NOT NULL, xp INTEGER NOT NULL DEFAULT 0, stars INTEGER NOT NULL DEFAULT 0,
    plots_count INTEGER NOT NULL, next_order_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, gift_gold INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO farmers (user_id, name, gold, gems, plots_count, created_at, gift_gold)
  VALUES (1, 'Existing farmer', 400, 7, 6, 1000, 25);
  CREATE TABLE machines (
    owner_id INTEGER NOT NULL, kind TEXT NOT NULL, recipe TEXT,
    ready_at INTEGER, PRIMARY KEY (owner_id, kind)
  );
  INSERT INTO machines (owner_id, kind, recipe, ready_at)
  VALUES (1, 'coixay', 'botmi', 2000);
`;

test('legacy schema upgrades atomically and preserves the running machine job', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ntvv-db-upgrade-'));
  try {
    const oldDb = new Database(join(dataDir, 'farm2.sqlite3'));
    oldDb.exec(legacySchema);
    oldDb.close();

    for (let run = 0; run < 2; run += 1) {
      const db = openDb(dataDir);
      try {
        assert.equal(db.prepare('PRAGMA integrity_check').pluck().get(), 'ok');
        assert.deepEqual(db.prepare('SELECT gold, gems, gift_gold, support_paid FROM farmers WHERE user_id = 1').get(),
          { gold: 400, gems: 7, gift_gold: 25, support_paid: 25 });
        assert.equal(db.prepare('SELECT mutation_version FROM farmers WHERE user_id = 1').get().mutation_version, 0);
        assert.deepEqual(db.prepare('SELECT funnel_enrolled_at, first_plant_at, first_harvest_at, first_sale_at, day2_return_at FROM farmers WHERE user_id = 1').get(),
          { funnel_enrolled_at: 0, first_plant_at: 0, first_harvest_at: 0, first_sale_at: 0, day2_return_at: 0 });
        assert.deepEqual(db.prepare('SELECT kind, recipe, ready_at, queue_count FROM machine_jobs').get(),
          { kind: 'coixay', recipe: 'botmi', ready_at: 2000, queue_count: 1 });
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM machine_jobs').get().n, 1);
      } finally {
        db.close();
      }
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('failed schema upgrade rolls back every table and column change', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ntvv-db-rollback-'));
  try {
    const oldDb = new Database(join(dataDir, 'farm2.sqlite3'));
    oldDb.exec(`${legacySchema}
      CREATE TRIGGER fail_migration BEFORE UPDATE ON farmers
      BEGIN SELECT RAISE(ABORT, 'forced migration failure'); END;
    `);
    oldDb.close();

    assert.throws(() => openDb(dataDir), /forced migration failure/);
    const db = new Database(join(dataDir, 'farm2.sqlite3'), { readonly: true });
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').pluck().get(), 'ok');
      assert.equal(db.prepare('SELECT gold FROM farmers WHERE user_id = 1').get().gold, 400);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'machine_jobs'").get().n, 0);
      assert.equal(db.prepare('PRAGMA table_info(farmers)').all().some((column) => column.name === 'energy'), false);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('backup rehearsal migrates a copy and leaves the source schema untouched', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ntvv-db-rehearsal-source-'));
  try {
    const oldDb = new Database(join(dataDir, 'farm2.sqlite3'));
    oldDb.exec(legacySchema);
    oldDb.close();

    const backupPath = join(dataDir, 'rollback.sqlite3');
    const result = spawnSync(process.execPath, ['scripts/rehearse-db.mjs', dataDir, backupPath], {
      cwd: new URL('..', import.meta.url), encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).preservedRows.farmers, 1);

    const source = new Database(join(dataDir, 'farm2.sqlite3'), { readonly: true });
    const backup = new Database(backupPath, { readonly: true });
    try {
      assert.equal(source.prepare('PRAGMA table_info(farmers)').all().some((column) => column.name === 'energy'), false);
      assert.equal(backup.prepare('PRAGMA integrity_check').pluck().get(), 'ok');
      assert.equal(backup.prepare('SELECT gold FROM farmers WHERE user_id = 1').get().gold, 400);
    } finally {
      source.close();
      backup.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('one row per plot, animal and item becomes one document per farm, and the old tables stay', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ntvv-db-farms-'));
  const now = Date.now();
  try {
    const oldDb = new Database(join(dataDir, 'farm2.sqlite3'));
    oldDb.exec(`${legacySchema}
      CREATE TABLE plots (owner_id INTEGER, idx INTEGER, crop TEXT, planted_at INTEGER, ready_at INTEGER, watered INTEGER DEFAULT 0,
        poached INTEGER DEFAULT 0, tree INTEGER DEFAULT 0, tree_at INTEGER, fruit_stock INTEGER DEFAULT 0, PRIMARY KEY (owner_id, idx));
      INSERT INTO plots VALUES (1, 0, 'luami', 1000, 2000, 1, 2, 0, NULL, 0), (1, 11, 'tao', 1000, 2000, 0, 0, 1, 900, 5);
      CREATE TABLE plot_actions (owner_id INTEGER, idx INTEGER, planted_at INTEGER, helper_id INTEGER, action TEXT, at INTEGER);
      INSERT INTO plot_actions VALUES (1, 0, 1000, 2, 'poach', 1500), (1, 0, 10, 2, 'water', 20), (1, 0, 10, 2, 'inspect', ${now - 1000});
      CREATE TABLE inventory (owner_id INTEGER, item TEXT, qty INTEGER);
      INSERT INTO inventory VALUES (1, 'luami', 7), (1, 'trung', 0);
      CREATE TABLE animals (id INTEGER PRIMARY KEY, owner_id INTEGER, kind TEXT, ready_at INTEGER);
      INSERT INTO animals VALUES (5, 1, 'ga', NULL), (6, 1, 'bo', 3000), (7, 1, 'tom', NULL);
      CREATE TABLE collection_discoveries (owner_id INTEGER, item TEXT, first_at INTEGER);
      INSERT INTO collection_discoveries VALUES (1, 'luami', 50);
      CREATE TABLE market_sat (item TEXT, sat REAL, at INTEGER);
      INSERT INTO market_sat VALUES ('luami', 12.5, 60);
    `);
    oldDb.close();
    for (let run = 0; run < 2; run += 1) {
      const db = openDb(dataDir);
      try {
        const farm = JSON.parse(db.prepare('SELECT doc FROM farms WHERE owner_id = 1').get().doc);
        assert.deepEqual(farm, {
          plots: {
            0: { idx: 0, crop: 'luami', planted_at: 1000, ready_at: 2000, watered: 1, poached: 2, acts: { 2: { poach: 1500 } } },
            11: { idx: 11, crop: 'tao', planted_at: 1000, ready_at: 2000, tree: 1, fruit_stock: 5, tree_at: 900 },
          },
          animals: [{ id: 5, kind: 'ga', ready_at: null }, { id: 6, kind: 'bo', ready_at: 3000 }],
          items: { luami: 7 },
          jobs: { 'coixay/botmi': { kind: 'coixay', recipe: 'botmi', ready_at: 2000, queue_count: 1, poached: 0 } },
          found: { luami: 50 },
          thefts: [],
          looks: [{ by: 2, at: now - 1000 }],
        });
        assert.equal(db.prepare('SELECT gold FROM farmers WHERE user_id = 1').get().gold, 1000, 'the shrimp is refunded once');
        assert.deepEqual(db.prepare('SELECT item, sat, at FROM market_sat').all(), [{ item: 'luami', sat: 12.5, at: 60 }]);
        assert.equal(db.prepare('SELECT COUNT(*) n FROM old_plots').get().n, 2);
      } finally {
        db.close();
      }
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
