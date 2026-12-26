// The farm documents (server/src/farm/store.js) as tables again, for tests and scripts that set a scene with SQL:
// plots, inventory, animals, machine_jobs, collection_discoveries, plot_actions and market_sat. Temporary views, so
// nothing of this reaches the database file. SQLite has no upsert on views: a plain INSERT replaces.
// better-sqlite3 binds numbers as REAL, hence the CAST where one becomes a key.
import { openDb as openFarmDb } from '../server/src/db.js';

const EMPTY = '{"plots":{},"animals":[],"items":{},"jobs":{},"found":{},"thefts":[],"looks":[]}';
const field = (name, fallback) => (fallback === undefined ? `json_extract(e.value, '$.${name}')` : `COALESCE(json_extract(e.value, '$.${name}'), ${fallback})`);
const plot = `json_object('idx', CAST(NEW.idx AS INTEGER), 'crop', NEW.crop, 'planted_at', NEW.planted_at, 'ready_at', NEW.ready_at,
  'watered', COALESCE(NEW.watered, 0), 'poached', COALESCE(NEW.poached, 0), 'tree', COALESCE(NEW.tree, 0),
  'tree_at', NEW.tree_at, 'fruit_stock', COALESCE(NEW.fruit_stock, 0))`;
const job = `json_object('kind', NEW.kind, 'recipe', NEW.recipe, 'ready_at', NEW.ready_at,
  'queue_count', COALESCE(NEW.queue_count, 1), 'poached', COALESCE(NEW.poached, 0))`;
const animalAt = (id) => `(SELECT e.fullkey FROM farms f, json_each(f.doc, '$.animals') e WHERE f.owner_id = OLD.owner_id AND json_extract(e.value, '$.id') = ${id})`;

const change = (view, event, row, value) => `CREATE TEMP TRIGGER ${view}_${event} INSTEAD OF ${event} ON ${view} BEGIN
  ${event === 'INSERT' ? `INSERT INTO farms (owner_id, doc) SELECT NEW.owner_id, '${EMPTY}' WHERE NOT EXISTS (SELECT 1 FROM farms WHERE owner_id = NEW.owner_id);` : ''}
  UPDATE farms SET doc = ${value} WHERE owner_id = ${row}.owner_id; END;`;
const editable = (view, key, value) => [
  change(view, 'INSERT', 'NEW', `json_set(doc, ${key('NEW')}, ${value})`),
  change(view, 'UPDATE', 'NEW', `json_set(doc, ${key('NEW')}, ${value})`),
  change(view, 'DELETE', 'OLD', `json_remove(doc, ${key('OLD')})`),
].join('\n');

const VIEWS = `
CREATE TEMP VIEW plots AS SELECT f.owner_id, CAST(e.key AS INTEGER) idx, ${field('crop')} crop, ${field('planted_at')} planted_at,
  ${field('ready_at')} ready_at, ${field('watered', 0)} watered, ${field('poached', 0)} poached, ${field('tree', 0)} tree,
  ${field('tree_at')} tree_at, ${field('fruit_stock', 0)} fruit_stock FROM farms f, json_each(f.doc, '$.plots') e;
${editable('plots', (row) => `'$.plots."' || CAST(${row}.idx AS INTEGER) || '"'`, plot)}
CREATE TEMP VIEW inventory AS SELECT f.owner_id, e.key item, e.value qty FROM farms f, json_each(f.doc, '$.items') e;
${editable('inventory', (row) => `'$.items."' || ${row}.item || '"'`, 'NEW.qty')}
CREATE TEMP VIEW machine_jobs AS SELECT f.owner_id, ${field('kind')} kind, ${field('recipe')} recipe, ${field('ready_at')} ready_at,
  ${field('queue_count', 1)} queue_count, ${field('poached', 0)} poached FROM farms f, json_each(f.doc, '$.jobs') e;
${editable('machine_jobs', (row) => `'$.jobs."' || ${row}.kind || '/' || ${row}.recipe || '"'`, job)}
CREATE TEMP VIEW collection_discoveries AS SELECT f.owner_id, e.key item, e.value first_at FROM farms f, json_each(f.doc, '$.found') e;
${editable('collection_discoveries', (row) => `'$.found."' || ${row}.item || '"'`, 'NEW.first_at')}
CREATE TEMP VIEW animals AS SELECT ${field('id')} id, f.owner_id, ${field('kind')} kind, ${field('ready_at')} ready_at
  FROM farms f, json_each(f.doc, '$.animals') e;
${change('animals', 'INSERT', 'NEW', `json_insert(doc, '$.animals[#]', json_object('id',
  (SELECT COALESCE(MAX(json_extract(value, '$.id')), 0) + 1 FROM json_each(doc, '$.animals')), 'kind', NEW.kind, 'ready_at', NEW.ready_at))`)}
${change('animals', 'UPDATE', 'NEW', `json_set(doc, ${animalAt('OLD.id')} || '.ready_at', NEW.ready_at)`)}
${change('animals', 'DELETE', 'OLD', `json_remove(doc, ${animalAt('OLD.id')})`)}
CREATE TEMP VIEW plot_actions AS SELECT f.owner_id, CAST(e.key AS INTEGER) idx, CAST(h.key AS INTEGER) helper_id, a.key action, a.value at
  FROM farms f, json_each(f.doc, '$.plots') e, json_each(e.value, '$.acts') h, json_each(h.value) a;
CREATE TEMP VIEW market_sat AS SELECT e.key item, ${field('sat')} sat, ${field('at')} at
  FROM village v, json_each(v.value) e WHERE v.key = 'market';
CREATE TEMP TRIGGER market_sat_INSERT INSTEAD OF INSERT ON market_sat BEGIN
  INSERT INTO village (key, value) SELECT 'market', '{}' WHERE NOT EXISTS (SELECT 1 FROM village WHERE key = 'market');
  UPDATE village SET value = json_set(value, '$."' || NEW.item || '"', json_object('sat', NEW.sat, 'at', NEW.at)) WHERE key = 'market'; END;
CREATE TEMP TRIGGER market_sat_DELETE INSTEAD OF DELETE ON market_sat BEGIN
  UPDATE village SET value = json_remove(value, '$."' || OLD.item || '"') WHERE key = 'market'; END;
`;

export function farmTables(db) {
  db.exec(VIEWS);
  return db;
}
export const openDb = (dataDir) => farmTables(openFarmDb(dataDir));
