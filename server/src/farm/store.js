// A farm is one row: its fields, animals, stock, running recipes, discoveries and thefts are one JSON document.
// Cloudflare counts rows, not bytes, so harvesting 400 plots costs what harvesting one does.
//
// The document, with counters and flags left out while they are 0:
//   plots   { idx: { idx, crop, planted_at, ready_at, watered, poached, tree, tree_at, fruit_stock, acts } }
//           acts { helperId: { water | poach | inspect: when } } belongs to the crop and goes with it
//   animals [{ id, kind, ready_at }]          ready_at null: hungry
//   items   { item: quantity }
//   jobs    { 'kind/recipe': { kind, recipe, ready_at, queue_count, poached } }
//   found   { crop: when first harvested }
//   thefts  [{ thief, item, qty, times, at }]  since the owner was last here
//   looks   [{ by, at }]                       inspections by visitors in the last day
const EMPTY = { plots: {}, animals: [], items: {}, jobs: {}, found: {}, thefts: [], looks: [] };

// Wraps the database. Inside `transaction`, farmOf(ownerId) is the farm's document: read once, changed in place and
// written back at the end if it differs. A transaction within another one joins it.
export function farmStore(db) {
  const readFarm = db.prepare('SELECT doc FROM farms WHERE owner_id = ?');
  const writeFarm = db.prepare('INSERT INTO farms (owner_id, doc) VALUES (?, ?) ON CONFLICT(owner_id) DO UPDATE SET doc = excluded.doc');
  let unit = null;

  function transaction(work) {
    return (...args) => {
      if (unit) return work(...args);
      unit = { farms: new Map(), totals: new Map() };
      try {
        return db.transaction(() => {
          const result = work(...args);
          for (const { value, finish } of unit.totals.values()) finish(value);
          for (const [ownerId, { doc, stored }] of unit.farms) {
            const text = JSON.stringify(doc);
            if (text !== stored) writeFarm.run(ownerId, text);
          }
          return result;
        })();
      } finally {
        unit = null;
      }
    };
  }

  function farmOf(ownerId) {
    if (!unit) throw new Error('farmOf needs a transaction: changes made outside one would be lost');
    let farm = unit.farms.get(ownerId);
    if (!farm) {
      const stored = readFarm.get(ownerId)?.doc ?? JSON.stringify(EMPTY);
      farm = { doc: JSON.parse(stored), stored };
      unit.farms.set(ownerId, farm);
    }
    return farm.doc;
  }

  // A value collected during the transaction and handed to `finish` once, before the farms are written.
  function total(key, start, finish) {
    if (!unit.totals.has(key)) unit.totals.set(key, { value: start, finish });
    return unit.totals.get(key).value;
  }

  return { db: { prepare: (sql) => db.prepare(sql), exec: (sql) => db.exec(sql), transaction }, farmOf, total };
}

export const plotsOf = (farm) => Object.values(farm.plots); // by idx: integer keys come in order
export const jobsOf = (farm) => Object.keys(farm.jobs).sort().map((key) => farm.jobs[key]);
export const jobKey = (kind, recipe) => `${kind}/${recipe}`;
export const actOn = (plot, helperId, action) => plot.acts?.[helperId]?.[action];
export function markAct(plot, helperId, action, at) {
  plot.acts ??= {};
  (plot.acts[helperId] ??= {})[action] = at;
}

// Builds the documents from the tables that held one row per plot, animal, item and so on until December 2026.
// Those tables stay, renamed, as the copy to go back to.
const REPLACED = ['plots', 'plot_actions', 'inventory', 'animals', 'machine_jobs', 'collection_discoveries', 'thefts', 'market_sat'];
const FORMER_FISH = { tom: 600, catra: 1000, ech: 1300, caloc: 2000 }; // animals before the pond: refunded

export function moveIntoFarms(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
  if (!REPLACED.some((name) => tables.has(name)) && !tables.has('machines')) return;
  const rows = (name) => (tables.has(name) ? db.prepare(`SELECT * FROM ${name}`).all() : []);
  const farms = new Map();
  const farm = (ownerId) => {
    if (!farms.has(ownerId)) farms.set(ownerId, structuredClone(EMPTY));
    return farms.get(ownerId);
  };
  const now = Date.now();
  for (const r of rows('plots')) {
    const plot = { idx: r.idx, crop: r.crop, planted_at: r.planted_at, ready_at: r.ready_at };
    for (const key of ['watered', 'poached', 'tree', 'fruit_stock']) if (r[key]) plot[key] = r[key];
    if (r.tree) plot.tree_at = r.tree_at ?? now; // planted before trees grew old: counts from now
    farm(r.owner_id).plots[r.idx] = plot;
  }
  for (const r of rows('plot_actions')) {
    const plot = farm(r.owner_id).plots[r.idx];
    if (plot?.planted_at === r.planted_at) markAct(plot, r.helper_id, r.action, r.at);
    if (r.action === 'inspect' && now - r.at < 86_400_000) farm(r.owner_id).looks.push({ by: r.helper_id, at: r.at });
  }
  for (const r of rows('inventory')) if (r.qty > 0) farm(r.owner_id).items[r.item] = r.qty;
  const refund = db.prepare('UPDATE farmers SET gold = gold + ? WHERE user_id = ?');
  for (const r of rows('animals')) {
    if (FORMER_FISH[r.kind]) refund.run(FORMER_FISH[r.kind], r.owner_id);
    else farm(r.owner_id).animals.push({ id: r.id, kind: r.kind, ready_at: r.ready_at });
  }
  for (const r of [...rows('machine_jobs'), ...rows('machines')]) {
    if (!r.recipe || r.ready_at == null) continue;
    farm(r.owner_id).jobs[jobKey(r.kind, r.recipe)] ??= {
      kind: r.kind, recipe: r.recipe, ready_at: r.ready_at, queue_count: r.queue_count || 1, poached: r.poached || 0,
    };
  }
  for (const r of rows('collection_discoveries')) farm(r.owner_id).found[r.item] = r.first_at;
  const seenAt = new Map(db.prepare('SELECT user_id, last_seen_at FROM farmers').all().map((f) => [f.user_id, f.last_seen_at]));
  for (const r of rows('thefts')) {
    if (r.at > (seenAt.get(r.owner_id) ?? 0)) farm(r.owner_id).thefts.push({ thief: r.thief_id, item: r.item, qty: r.qty, times: 1, at: r.at });
  }
  const put = db.prepare('INSERT INTO farms (owner_id, doc) VALUES (?, ?)');
  for (const [ownerId, doc] of farms) put.run(ownerId, JSON.stringify(doc));
  const market = Object.fromEntries(rows('market_sat').map((r) => [r.item, { sat: r.sat, at: r.at }]));
  db.prepare("INSERT OR REPLACE INTO village (key, value) VALUES ('market', ?)").run(JSON.stringify(market));
  for (const name of [...REPLACED, 'machines']) if (tables.has(name)) db.exec(`ALTER TABLE ${name} RENAME TO old_${name}`);
}
