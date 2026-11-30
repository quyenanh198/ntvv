import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import compressPlugin from '@fastify/compress';
import staticPlugin from '@fastify/static';

import {
  CROPS,
  CANSA,
  GEM_PACKS,
  LUXURY,
  MACHINE_UPGRADE_GOLD,
  LOTTERY,
  TAX_PER_PLOT,
  LAND_TAX_UNLOCK_LEVEL,
  MARKET_SAT,
  GOODS,
  itemInfo,
  CHICKEN,
  ANIMALS,
  MACHINES,
  TREES,
  SKILLS,
  SKILL_NODES,
  SKILL_MAX_RANK,
  skillCost,
  ANIMAL_PRODUCTS,
  MACHINE_PRODUCTS,
  CRITTER,
  critterKindFor,
  FEED_ITEM,
  BARN_UPGRADE_GOLD,
  MILL,
  START_PLOTS,
  EXPANSIONS,
  MAX_PLOTS,
  START_GOLD,
  welcomeGift,
  START_GEMS,
  speedupCost,
  levelInfo,
  levelFor,
  ORDER_SLOTS,
  ORDER_UNLOCK_LEVEL,
  ORDER_REFRESH_MS,
  ORDER_BOARD_REFRESH_MS,
  MACHINE_QUEUE_MAX,
  WANT_MARKUP,
  WANT_MAX_QTY,
  WANT_MAX_OPEN,
  DOG,
  generateOrder,
  DAILY_QUESTS,
  DAILY_CHEST,
  STAR_MILESTONES,
  POACH_EXP,
  POACH_YIELD,
  POACH_AGAIN_MS,
  POACH_LOOT_COOLDOWN_MS,
  PLANT_HELP_EXP,
  HARVEST_YIELD,
  WATER_HELPER_GOLD,
  WATER_HELP_COOLDOWN_MS,
  WATER_HELP_BOOST_MS,
  WATER_HELPER_EXP,
  WATER_FRESH_EXP,
  FESTIVAL,
  festivalCycle,
  GOLD_MULT,
  ENERGY,
  FISHING,
  FISH_FARM,
  FISH_STOCK_BY_LEVEL,
  rollFish,
  COOP_LEVELS,
  COOP_UPGRADE_GOLD,
  POND_LEVELS,
  POND_UPGRADE_GOLD,
  scaleMs,
  todayVN,
  yesterdayVN,
  thiefDayKey,
  THIEF_REWARDS,
  thiefEconomyMult,
  machineQueueProgress,
} from './game.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '../../public');
const THREE_DIR = resolve(__dirname, '../../node_modules/three/build');
const THREE_VERSION = JSON.parse(readFileSync(resolve(__dirname, '../../node_modules/three/package.json'), 'utf8')).version;

const ME_CACHE_TTL_MS = 30_000;
const ME_CACHE_MAX = 300;
const FUNNEL_DAY_MS = 86_400_000;
const canonicalBody = (value) => {
  if (Array.isArray(value)) return value.map(canonicalBody);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalBody(value[key])]));
  }
  return value;
};
const COLLECTIONS = [
  { id: 'first_harvests', name: 'Vụ mùa đầu tiên', items: ['luami', 'carot', 'ngo'], gold: 400, gems: 0 },
  { id: 'village_flavors', name: 'Hương vị làng quê', items: ['rauthom', 'toi', 'sa', 'cachua', 'ot'], gold: 2000, gems: 2 },
];
const positiveId = (value) => Number.isSafeInteger(value) && value > 0;
const plotIndex = (value) => Number.isSafeInteger(value) && value >= 0 && value < MAX_PLOTS;
const catalogKey = (value) => typeof value === 'string' && value.length > 0;
const optional = (validate) => (value) => value === undefined || validate(value);
const MUTATION_TARGET_FIELDS = new Map(Object.entries({
  plant: { idx: plotIndex, crop: catalogKey },
  'plant-all': { crop: catalogKey },
  harvest: { idx: plotIndex },
  water: { idx: plotIndex, ownerId: optional(positiveId) },
  poach: { ownerId: positiveId, idx: plotIndex },
  'poach-all': { ownerId: positiveId },
  inspect: { ownerId: positiveId, idx: plotIndex },
  'harvest-help': { ownerId: positiveId, idx: optional(plotIndex), all: optional((value) => typeof value === 'boolean') },
  'water-help-all': { ownerId: positiveId },
  sell: { item: catalogKey },
  buy: { item: catalogKey },
  'want-create': { item: catalogKey },
  'want-cancel': { id: positiveId },
  'want-fill': { id: positiveId },
  'buy-animal': { kind: catalogKey },
  feed: { kind: optional(catalogKey) },
  collect: { kind: optional(catalogKey) },
  'machine-run': { machine: catalogKey, recipe: catalogKey },
  'machine-collect': { machine: catalogKey, recipe: optional(catalogKey) },
  mill: { recipe: catalogKey },
  'order-deliver': { id: positiveId },
  'order-discard': { id: positiveId },
  'collection-claim': { id: catalogKey },
  'dog-hire': { hours: value => DOG.hoursOptions.includes(value) },
  'gold-give': { toId: positiveId },
  'gold-ask': { toId: positiveId },
  'gold-request-act': { id: positiveId, action: (value) => ['cancel', 'decline', 'pay'].includes(value) },
  'machine-upgrade': { machine: catalogKey },
  'luxury-buy': { item: catalogKey },
  'luxury-equip': { item: optional((value) => typeof value === 'string'), kind: optional(catalogKey) },
  speedup: { target: (value) => ['plot', 'machine', 'mill'].includes(value), idx: optional(plotIndex), kind: optional(catalogKey), recipe: optional(catalogKey), expectedVersion: optional((value) => Number.isSafeInteger(value) && value >= 0) },
  'skill-learn': { id: catalogKey },
  'poach-animal': { ownerId: positiveId },
  'poach-machine': { ownerId: positiveId },
  'plant-help': { ownerId: positiveId },
  'plant-tree': { idx: plotIndex, tree: catalogKey },
  'remove-tree': { idx: plotIndex, expectedVersion: optional((value) => Number.isSafeInteger(value) && value >= 0) },
  'upgrade-barn': { kind: catalogKey },
  'fish-stock': { species: catalogKey },
  'fish-harvest': { id: optional(positiveId) },
  'fest-claim': { id: positiveId },
}));

export function buildApp({ config, db, logger = true }) {
  const app = Fastify({ logger, trustProxy: true });
  const clockNow = () => config.now?.() ?? Date.now();
  const visits = new Map(); // shortcut: guest presence expires after missed heartbeats; add explicit leave if stale avatars become disruptive.
  const VISIT_TTL_MS = 45_000;
  const activeVisitors = (ownerId) => {
    const guests = visits.get(ownerId);
    if (!guests) return [];
    const now = clockNow();
    for (const [id, guest] of guests) if (now - guest.at > VISIT_TTL_MS) guests.delete(id);
    if (!guests.size) visits.delete(ownerId);
    return [...guests.values()].sort((a, b) => b.at - a.at).slice(0, 3).map(({ id, name }) => ({ id, name }));
  };
  const startedAt = Date.now();
  const bootStartedNs = config.bootStartedNs ?? process.hrtime.bigint();
  const apiMetrics = {
    startupReadyMs: null,
    requests: 0,
    errors4xx: 0,
    errors5xx: 0,
    replayedMutations: 0,
    latencyMs: { le100: 0, le500: 0, le1000: 0, le5000: 0, over5000: 0 },
  };
  app.addHook('onReady', async () => {
    apiMetrics.startupReadyMs = Number(process.hrtime.bigint() - bootStartedNs) / 1e6;
  });
  app.addHook('onRequest', async (request) => {
    request.metricStartedAt = process.hrtime.bigint();
  });
  app.addHook('onResponse', async (request, reply) => {
    if (!request.raw.url?.startsWith('/farm/api/')) return;
    const elapsedMs = Number(process.hrtime.bigint() - request.metricStartedAt) / 1e6;
    const bucket = elapsedMs <= 100 ? 'le100' : elapsedMs <= 500 ? 'le500'
      : elapsedMs <= 1000 ? 'le1000' : elapsedMs <= 5000 ? 'le5000' : 'over5000';
    apiMetrics.requests += 1;
    apiMetrics.latencyMs[bucket] += 1;
    if (reply.statusCode >= 500) apiMetrics.errors5xx += 1;
    else if (reply.statusCode >= 400) apiMetrics.errors4xx += 1;
  });
  // Catalog: luật và nội dung chơi, không đổi trong suốt một lần chạy server.
  // Client tải một lần (GET /farm/api/catalog, có ETag) rồi giữ ở bộ nhớ.
  const catalogConfig = {
    crops: Object.fromEntries(Object.entries(CROPS).map(([k, c]) => [k, { ...c, sell: c.sell * GOLD_MULT, growMs: scaleMs(c.growMs, config.fast) }])),
    harvestYield: HARVEST_YIELD,
    goods: Object.fromEntries(Object.entries(GOODS).map(([k, x]) => [k, { ...x, sell: x.sell * GOLD_MULT }])),
    chicken: { ...CHICKEN, produceMs: scaleMs(CHICKEN.produceMs, config.fast) },
    animals: Object.fromEntries(Object.entries(ANIMALS).map(([k, a]) => [k, { ...a, produceMs: scaleMs(a.produceMs, config.fast) }])),
    barnUpgradeGold: BARN_UPGRADE_GOLD,
    mill: {
      ...MILL,
      recipes: Object.fromEntries(
        Object.entries(MILL.recipes).map(([k, r]) => [k, { ...r, ms: scaleMs(r.ms, config.fast) }]),
      ),
    },
    machines: Object.fromEntries(Object.entries(MACHINES).map(([mk, m2]) => [mk, {
      ...m2,
      recipes: Object.fromEntries(Object.entries(m2.recipes).map(([rk, r]) => [rk, { ...r, ms: scaleMs(r.ms, config.fast) }])),
    }])),
    orderUnlockLevel: ORDER_UNLOCK_LEVEL,
    fishFarm: Object.fromEntries(Object.entries(FISH_FARM).map(([k, sp]) => [k, { ...sp, growMs: scaleMs(sp.growMs, config.fast) }])),
    fishStockByLevel: FISH_STOCK_BY_LEVEL,
    fishing: {
      ...FISHING,
      loot: FISHING.loot.map((l) => ({ ...l, pct: Math.round((l.weight / FISHING.loot.reduce((a, x) => a + x.weight, 0)) * 100) })),
    },
    energy: ENERGY,
    machineQueueMax: MACHINE_QUEUE_MAX,
    dog: DOG,
    skillTree: SKILLS,
    trees: Object.fromEntries(Object.entries(TREES).map(([k, t]) => [k, { ...t, sell: t.sell * GOLD_MULT, growMs: scaleMs(t.growMs, config.fast), cycleMs: scaleMs(t.cycleMs, config.fast), lifeMs: scaleMs(t.lifeMs, config.fast) }])),
    starMilestones: STAR_MILESTONES.map((m2) => ({ ...m2, gold: (m2.gold || 0) * GOLD_MULT })),
      luxury: LUXURY,
    machineUpgradeGold: MACHINE_UPGRADE_GOLD,
    speedupStepMs: 5 * 60 * 1000, // one gem per started step of remaining time; the server charges, the client only shows an estimate
    lottery: LOTTERY,
    taxPerPlot: TAX_PER_PLOT,
    cansa: CANSA,
    gemPacks: GEM_PACKS,
    marketSat: MARKET_SAT,
    fast: config.fast,
  };
  const catalogJson = JSON.stringify(catalogConfig);
  const catalog = {
    config: catalogConfig,
    json: catalogJson,
    version: createHash('sha256').update(catalogJson).digest('hex').slice(0, 16),
  };
  app.get('/farm/api/catalog', async (request, reply) => {
    const etag = `"${catalog.version}"`;
    reply.header('etag', etag).header('cache-control', 'private, max-age=86400');
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.type('application/json').send(catalog.json);
  });
  const meCache = new Map();
  const familyCache = new Map(); // danh sách thành viên từ Chat, 60 giây mỗi phiên
  const FAMILY_TTL_MS = 60_000;
  const rateBuckets = new Map();
  const upstreamTimeoutMs = config.upstreamTimeoutMs || 5_000;
  const mutationRecord = db.prepare('SELECT route, body_hash, outcome_json FROM mutation_results WHERE owner_id = ? AND request_key = ?');
  const insertMutationRecord = db.prepare('INSERT INTO mutation_results (owner_id, request_key, route, body_hash, outcome_json, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  db.prepare('DELETE FROM mutation_results WHERE created_at < ?').run(Date.now() - 7 * 24 * 60 * 60_000);

  function runJournaledMutation(request, route, work) {
    const key = request.headers['idempotency-key'];
    if (key !== undefined && (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,100}$/.test(key))) {
      return { error: 'bad_idempotency_key' };
    }
    const body = request.body ?? {};
    const legacyBodyHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const bodyHash = `v2:${createHash('sha256').update(JSON.stringify(canonicalBody(body))).digest('hex')}`;
    return db.transaction(() => {
      if (key) {
        const prior = mutationRecord.get(request.farmer.user_id, key);
        if (prior) {
          if (prior.route !== route || (prior.body_hash !== bodyHash && prior.body_hash !== legacyBodyHash)) {
            return { error: 'idempotency_conflict' };
          }
          apiMetrics.replayedMutations += 1;
          return { outcome: JSON.parse(prior.outcome_json), replay: true };
        }
      }
      const outcome = work();
      if (outcome?.error) return outcome;
      db.prepare('UPDATE farmers SET mutation_version = mutation_version + 1 WHERE user_id = ?').run(request.farmer.user_id);
      if (key) insertMutationRecord.run(request.farmer.user_id, key, route, bodyHash, JSON.stringify(outcome), Date.now());
      return { outcome, replay: false };
    })();
  }

  function chatFetch(path, options = {}) {
    return fetch(`${config.chatApiUrl}${path}`, {
      ...options,
      signal: options.signal || AbortSignal.timeout(upstreamTimeoutMs),
    });
  }

  function withinRateLimit(userId, method, now = Date.now()) {
    const key = `${userId}:${method === 'GET' ? 'read' : 'write'}`;
    const limit = method === 'GET' ? 180 : 90;
    let bucket = rateBuckets.get(key);
    if (!bucket || now - bucket.since >= 60_000) bucket = { since: now, count: 0 };
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (rateBuckets.size > 1_000) {
      for (const [k, b] of rateBuckets) if (now - b.since >= 60_000) rateBuckets.delete(k);
    }
    return bucket.count <= limit;
  }

  // ---- Xác thực: Chat là auth oracle --------------------------------------
  async function chatUserFor(request) {
    if (config.mockChatUser) return typeof config.mockChatUser === 'function' ? config.mockChatUser(request) : config.mockChatUser;
    const cookie = request.headers.cookie;
    if (!cookie) return null;
    const cacheKey = createHash('sha256').update(cookie).digest('base64url');
    const hit = meCache.get(cacheKey);
    if (hit && hit.until > Date.now()) {
      meCache.delete(cacheKey); meCache.set(cacheKey, hit); // LRU: dùng gần nhất xếp cuối
      return hit.user;
    }
    let res;
    try {
      res = await chatFetch('/api/me', { headers: { cookie } });
    } catch (err) {
      request.log.warn({ err }, 'chat /api/me unreachable');
      return null;
    }
    if (!res.ok) return null;
    const user = await res.json();
    meCache.delete(cacheKey);
    if (meCache.size >= ME_CACHE_MAX) meCache.delete(meCache.keys().next().value); // bỏ mục lâu không dùng nhất
    meCache.set(cacheKey, { user, until: Date.now() + ME_CACHE_TTL_MS });
    return user;
  }

  const upsertFarmer = db.prepare(`
    INSERT INTO farmers (user_id, name, gold, gems, plots_count, created_at, funnel_enrolled_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET name = excluded.name
  `);
  const getFarmer = db.prepare('SELECT * FROM farmers WHERE user_id = ?');
  // ---- Thuế đất: mỗi ngày (mốc 9h sáng LA) nợ TAX_PER_PLOT × số ô. Có vàng là
  // tự trả; còn nợ thì chưa gieo trồng được. Vàng thuế bị đốt (sunk_gold).
  function collectTax(userId) {
    const f = getFarmer.get(userId);
    if (!f) return;
    const day = thiefDayKey();
    if (levelFor(f.xp) < LAND_TAX_UNLOCK_LEVEL) {
      // Nông dân mới không bị khóa gieo trồng vì khoản thuế lớn hơn vốn ban đầu.
      // Cũng xóa nợ thuế cũ cho tài khoản còn dưới ngưỡng; không truy thu khi lên cấp.
      if (f.tax_day !== day || f.tax_owed) {
        db.prepare('UPDATE farmers SET tax_day = ?, tax_owed = 0 WHERE user_id = ?').run(day, userId);
      }
      return;
    }
    let owed = f.tax_owed || 0;
    if (f.tax_day !== day) {
      owed += (f.plots_count || 0) * TAX_PER_PLOT;
      db.prepare('UPDATE farmers SET tax_day = ?, tax_owed = ? WHERE user_id = ?').run(day, owed, userId);
    }
    if (owed > 0 && f.gold >= owed) {
      db.prepare('UPDATE farmers SET gold = gold - ?, sunk_gold = sunk_gold + ?, tax_owed = 0 WHERE user_id = ?').run(owed, owed, userId);
    }
  }

  async function requireFarmer(request, reply) {
    const user = await chatUserFor(request);
    if (!user) return reply.code(401).send({ error: 'not_logged_in' });
    if (!withinRateLimit(user.id, request.method)) {
      return reply.code(429).header('retry-after', '60').send({ error: 'rate_limited' });
    }
    const existed = !!getFarmer.get(user.id);
    const firstSeenAt = clockNow();
    const displayName = user.display_name || user.username;
    if (!existed) upsertFarmer.run(user.id, displayName, START_GOLD, START_GEMS, START_PLOTS, firstSeenAt, firstSeenAt);
    else if (getFarmer.get(user.id).name !== displayName) db.prepare('UPDATE farmers SET name = ? WHERE user_id = ?').run(displayName, user.id);
    const legacy = db.prepare('SELECT xp FROM legacy_levels WHERE user_id = ?').get(user.id);
    if (legacy) db.prepare('UPDATE farmers SET xp = ? WHERE user_id = ? AND xp < ?').run(legacy.xp, user.id, legacy.xp);
    {
      // Hỗ trợ theo trần làng (cấp cao nhất − 20): mức được hưởng tính lại mỗi lần
      // vào, trần lên thì trả thêm phần chênh; đã nhận rồi không thu lại.
      const f0 = getFarmer.get(user.id);
      const maxLevel = levelFor(db.prepare('SELECT COALESCE(MAX(xp), 0) x FROM farmers').get().x);
      const entitled = welcomeGift(levelFor(f0.xp), maxLevel);
      const diff = entitled - (f0.support_paid || 0);
      if (diff > 0) {
        db.prepare('UPDATE farmers SET gold = gold + ?, gift_gold = gift_gold + ?, support_paid = ? WHERE user_id = ?').run(diff, diff, entitled, user.id);
        logEvent(existed
          ? `🎁 ${f0.name} nhận thêm ${diff.toLocaleString('vi')} vàng hỗ trợ (trần làng lên Lv ${Math.max(0, maxLevel - 20)})`
          : `🎁 ${f0.name} gia nhập làng, nhận ${diff.toLocaleString('vi')} vàng hỗ trợ tân binh`);
      }
    }
    collectTax(user.id);
    settleDebts(user.id);
    touchSeen(user.id);
    request.farmer = getFarmer.get(user.id);
    request.chatUser = user;
  }

  async function requireSameOriginMutation(request, reply) {
    if (request.method !== 'POST') return;
    if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return reply.code(415).send({ error: 'unsupported_media_type' });
    }
    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return reply.code(403).send({ error: 'cross_origin_request' });
    }
    const origin = request.headers.origin;
    if (!origin) return;
    try {
      const expected = new URL(`${request.protocol}://${request.headers.host}`).origin;
      if (new URL(origin).origin === expected) return;
    } catch {
      // Invalid Origin and Host values fail closed.
    }
    return reply.code(403).send({ error: 'cross_origin_request' });
  }

  async function requireMutationTargets(request, reply) {
    if (request.method !== 'POST') return;
    const body = request.body;
    if (body === null || (body !== undefined && (typeof body !== 'object' || Array.isArray(body)))) {
      return reply.code(400).send({ error: 'bad_request' });
    }
    const route = request.routeOptions.url.split('/').pop();
    if (['gold-give', 'gold-ask'].includes(route)
      && (!Number.isSafeInteger(body?.amount) || body.amount < 1 || body.amount > 1_000_000_000)) {
      return reply.code(400).send({ error: 'bad_amount' });
    }
    const fields = MUTATION_TARGET_FIELDS.get(route);
    if (fields && Object.entries(fields).some(([field, validate]) => !validate(body?.[field]))) {
      return reply.code(400).send({ error: 'bad_request' });
    }
    if ((route === 'harvest-help' && body?.all !== true && !plotIndex(body?.idx))
      || (route === 'speedup' && body?.target === 'plot' && !plotIndex(body?.idx))
      || (route === 'speedup' && body?.target === 'machine' && !catalogKey(body?.kind))) {
      return reply.code(400).send({ error: 'bad_request' });
    }
  }

  // ---- Push qua Chat ------------------------------------------------------
  function pushTo(userIds, title, body) {
    if (!config.internalSecret) return;
    chatFetch('/internal/farm/notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-farm-secret': config.internalSecret },
      body: JSON.stringify({ userIds, title, body, url: '/farm/' }),
    }).catch((err) => app.log.warn({ err }, 'farm push notify failed'));
  }

  // ---- Bản tin làng -------------------------------------------------------
  const insertEvent = db.prepare('INSERT INTO events (at, text) VALUES (?, ?)');
  function logEvent(text) {
    const { lastInsertRowid } = insertEvent.run(Date.now(), text);
    if (Number(lastInsertRowid) % 50 === 0) {
      db.prepare('DELETE FROM events WHERE id <= ?').run(Number(lastInsertRowid) - 500);
    }
  }

  // ---- Kho ----------------------------------------------------------------
  const invRow = db.prepare('SELECT qty FROM inventory WHERE owner_id = ? AND item = ?');
  const invUpsert = db.prepare(`
    INSERT INTO inventory (owner_id, item, qty) VALUES (?, ?, ?)
    ON CONFLICT(owner_id, item) DO UPDATE SET qty = qty + excluded.qty
  `);
  function invAdd(userId, item, qty) {
    invUpsert.run(userId, item, qty);
  }
  function invQty(userId, item) {
    return invRow.get(userId, item)?.qty ?? 0;
  }
  function invTake(userId, item, qty) {
    if (invQty(userId, item) < qty) return false;
    db.prepare('UPDATE inventory SET qty = qty - ? WHERE owner_id = ? AND item = ?').run(qty, userId, item);
    db.prepare('DELETE FROM inventory WHERE owner_id = ? AND item = ? AND qty <= 0').run(userId, item);
    return true;
  }
  function invAll(userId) {
    const out = {};
    for (const r of db.prepare('SELECT item, qty FROM inventory WHERE owner_id = ? AND qty > 0').all(userId)) {
      out[r.item] = r.qty;
    }
    return out;
  }

  // ---- EXP / vàng / sao ---------------------------------------------------
  function grant(userId, { gold = 0, gems = 0, xp = 0, stars = 0 }) {
    db.prepare('UPDATE farmers SET gold = gold + ?, gems = gems + ?, xp = xp + ?, stars = stars + ? WHERE user_id = ?')
      .run(gold, gems, xp, stars, userId);
  }

  // Thuỷ sản từng là vật nuôi (bản trước): chuyển sang hệ ao nuôi tiêu hao —
  // hoàn tiền giống cho ai đã mua rồi xoá. Idempotent (không còn dòng thì thôi).
  for (const [kind, price] of Object.entries({ tom: 600, catra: 1000, ech: 1300, caloc: 2000 })) {
    const rows = db.prepare('SELECT owner_id, COUNT(*) c FROM animals WHERE kind = ? GROUP BY owner_id').all(kind);
    if (!rows.length) continue;
    db.transaction(() => {
      for (const r of rows) grant(r.owner_id, { gold: price * r.c });
      db.prepare('DELETE FROM animals WHERE kind = ?').run(kind);
    })();
  }

  // ---- Nhiệm vụ ngày ------------------------------------------------------
  const dailyRow = db.prepare('SELECT * FROM daily WHERE owner_id = ? AND day = ?');
  function getDaily(userId) {
    const day = todayVN();
    let row = dailyRow.get(userId, day);
    if (!row) {
      db.prepare('INSERT OR IGNORE INTO daily (owner_id, day) VALUES (?, ?)').run(userId, day);
      row = dailyRow.get(userId, day);
    }
    return { ...row, counters: JSON.parse(row.counters_json || '{}') };
  }
  // Nợ tiền phạt: bị chó tóm mà không đủ vàng thì phần thiếu (+100 phạt) thành nợ
  // chủ vườn, mỗi 10 phút +5% lãi kép; hễ con nợ có vàng là tự trừ trả (theo nợ cũ trước).
  // Lãi đơn: mỗi 10 phút cộng 5% của gốc (gốc chốt lại sau mỗi lần trả một phần).
  const debtNow = (row, now = Date.now()) => Math.round(row.amount * (1 + DOG.debtInterest * Math.floor((now - row.at) / scaleMs(DOG.debtStepMs, config.fast))));
  function settleDebts(userId, now = Date.now()) {
    const rows = db.prepare('SELECT * FROM debts WHERE debtor_id = ? ORDER BY at, id').all(userId);
    if (!rows.length) return;
    const debtor = getFarmer.get(userId);
    let gold = Math.max(0, debtor?.gold || 0);
    for (const row of rows) {
      if (gold <= 0) break;
      const due = debtNow(row, now);
      const pay = Math.min(gold, due);
      if (pay <= 0) continue;
      db.transaction(() => {
        grant(userId, { gold: -pay });
        grant(row.creditor_id, { gold: pay });
        if (pay >= due) db.prepare('DELETE FROM debts WHERE id = ?').run(row.id);
        else db.prepare('UPDATE debts SET amount = ?, at = ? WHERE id = ?').run(due - pay, now, row.id);
      })();
      gold -= pay;
      const creditor = getFarmer.get(row.creditor_id);
      if (pay >= due || pay >= 100) logEvent(`💸 ${debtor.name} trả ${pay.toLocaleString('vi')} vàng nợ tiền phạt cho ${creditor?.name || '?'}${pay >= due ? ' (hết nợ)' : ` (còn nợ ${(due - pay).toLocaleString('vi')})`}`);
    }
  }
  const debtView = (userId, now = Date.now()) => ({
    owe: db.prepare('SELECT * FROM debts WHERE debtor_id = ?').all(userId).reduce((a, r) => a + debtNow(r, now), 0),
    owedToMe: db.prepare('SELECT * FROM debts WHERE creditor_id = ?').all(userId).reduce((a, r) => a + debtNow(r, now), 0),
    interest: DOG.debtInterest,
  });

  // Sổ mất trộm: ghi từng lần bị chôm (ruộng/chuồng/máy) để tổng kết lúc chủ quay lại.
  const recordTheft = (ownerId, thiefId, item, qty) => db.prepare('INSERT INTO thefts (owner_id, thief_id, item, qty, at) VALUES (?, ?, ?, ?, ?)').run(ownerId, thiefId, item, qty, Date.now());
  const SEEN_WRITE_GAP_MS = 60_000; // chỉ ghi last_seen_at khi đã cũ hơn 1 phút
  const AWAY_GAP_MS = 10 * 60 * 1000; // vắng quá 10 phút = phiên mới
  function buildAwayReport(userId, since, until) {
    const items = db.prepare('SELECT item, SUM(qty) q FROM thefts WHERE owner_id = ? AND at > ? AND at <= ? GROUP BY item ORDER BY q DESC').all(userId, since, until);
    if (!items.length) return null;
    const thieves = db.prepare('SELECT t.thief_id id, f.name, SUM(t.qty) q, COUNT(*) n FROM thefts t JOIN farmers f ON f.user_id = t.thief_id WHERE t.owner_id = ? AND t.at > ? AND t.at <= ? GROUP BY t.thief_id ORDER BY q DESC').all(userId, since, until);
    return { since, until, total: items.reduce((a, r) => a + r.q, 0), items: items.map((r) => ({ id: r.item, qty: r.q })), thieves: thieves.map((r) => ({ id: r.id, name: r.name, qty: r.q, times: r.n })) };
  }
  // Mỗi request cập nhật last_seen_at; nếu vắng lâu thì chốt "sổ mất trộm" của
  // khoảng vắng để client hiện một lần (xoá khi bấm Đã biết).
  function touchSeen(userId, now = clockNow()) {
    const f = db.prepare('SELECT last_seen_at, funnel_enrolled_at, day2_return_at FROM farmers WHERE user_id = ?').get(userId);
    if (f?.funnel_enrolled_at && !f.day2_return_at && now - f.funnel_enrolled_at >= FUNNEL_DAY_MS && now - f.funnel_enrolled_at < 2 * FUNNEL_DAY_MS) {
      db.prepare('UPDATE farmers SET day2_return_at = ? WHERE user_id = ? AND day2_return_at = 0').run(now, userId);
    }
    if (f && f.last_seen_at && now - f.last_seen_at > AWAY_GAP_MS) {
      const report = buildAwayReport(userId, f.last_seen_at, now);
      if (report) db.prepare('UPDATE farmers SET away_report_json = ? WHERE user_id = ?').run(JSON.stringify(report), userId);
    }
    if (!f?.last_seen_at || now - f.last_seen_at >= SEEN_WRITE_GAP_MS) {
      db.prepare('UPDATE farmers SET last_seen_at = ? WHERE user_id = ?').run(now, userId);
    }
  }

  function bumpPoached(userId, by) {
    const d = getDaily(userId);
    db.prepare('UPDATE daily SET poached = poached + ? WHERE owner_id = ? AND day = ?').run(by, userId, d.day);
    // Bảng trộm tính theo ngày Los Angeles (chốt 9h sáng), tách khỏi ngày nhiệm vụ.
    db.prepare(`INSERT INTO theft_days (owner_id, day, count) VALUES (?, ?, ?)
      ON CONFLICT(owner_id, day) DO UPDATE SET count = count + excluded.count`).run(userId, thiefDayKey(), by);
  }

  // ---- Bảng vàng trộm: chốt sổ hôm qua (lười, lần đầu có người ghé mỗi ngày)
  const MEDALS = ['🥇', '🥈', '🥉'];
  let thiefSettledDay = null;
  function thiefRows(day, limit) {
    return db.prepare(`SELECT t.owner_id AS id, f.name, t.count AS count FROM theft_days t
      JOIN farmers f ON f.user_id = t.owner_id WHERE t.day = ? AND t.count > 0
      ORDER BY t.count DESC, f.xp DESC LIMIT ?`).all(day, limit).map((r, i) => ({ ...r, rank: i + 1 }));
  }
  // Xổ số làng: quay cùng lúc chốt bảng trộm. Hũ = 1 triệu + 500k mỗi vé bán ra,
  // 1 người trúng (tỉ lệ theo số vé); không ai mua thì không quay.
  function settleLottery(day) {
    if (db.prepare('SELECT 1 FROM lottery_draws WHERE day = ?').get(day)) return;
    const rows = db.prepare('SELECT t.owner_id, t.qty, f.name FROM lottery_tickets t JOIN farmers f ON f.user_id = t.owner_id WHERE t.day = ?').all(day);
    const total = rows.reduce((a, r) => a + r.qty, 0);
    if (!total) return;
    const pot = LOTTERY.base + LOTTERY.perTicket * total;
    // 3 người may mắn (không trùng), tỉ lệ theo số vé; phần giải không có người thì dồn về giải 1.
    const pool = rows.map((r) => ({ ...r }));
    const winners = [];
    for (let rank = 0; rank < LOTTERY.shares.length && pool.length; rank += 1) {
      const sum = pool.reduce((a, r) => a + r.qty, 0);
      let pick = Math.floor(Math.random() * sum);
      let i = 0;
      for (; i < pool.length; i += 1) { if (pick < pool[i].qty) break; pick -= pool[i].qty; }
      const w = pool.splice(Math.min(i, pool.length - 1), 1)[0];
      winners.push({ id: w.owner_id, name: w.name, qty: w.qty, rank: rank + 1, share: LOTTERY.shares[rank] });
    }
    const unassigned = LOTTERY.shares.slice(winners.length).reduce((a, x) => a + x, 0);
    winners[0].share += unassigned;
    for (const w of winners) w.gold = Math.round(pot * w.share);
    db.transaction(() => {
      for (const w of winners) grant(w.id, { gold: w.gold });
      db.prepare('INSERT INTO lottery_draws (day, pot, winner_id, winner_name, tickets, at, winners_json) VALUES (?, ?, ?, ?, ?, ?, ?)').run(day, pot, winners[0].id, winners[0].name, total, Date.now(), JSON.stringify(winners));
    })();
    const medals = ['🥇', '🥈', '🥉'];
    logEvent(`🎟️ Xổ số làng ${day.replace(/^la-/, '')} (hũ ${pot.toLocaleString('vi')} vàng, ${total} vé): ${winners.map((w) => `${medals[w.rank - 1]} ${w.name} +${w.gold.toLocaleString('vi')}`).join(' · ')}`);
    for (const w of winners) pushTo([w.id], 'Ăn trộm dzui dzẻ 😋', `🎟️ ${medals[w.rank - 1]} Bạn trúng giải ${w.rank} xổ số làng: +${w.gold.toLocaleString('vi')} vàng (${w.qty}/${total} vé)!`);
  }

  function settleThiefBoard() {
    const day = thiefDayKey(Date.now() - 24 * 60 * 60 * 1000);
    settleLottery(day);
    if (thiefSettledDay === day) return;
    if (db.prepare('SELECT 1 FROM thief_awards WHERE day = ?').get(day)) { thiefSettledDay = day; return; }
    const econ = thiefEconomyMult(villageGold());
    const winners = thiefRows(day, 3).map((w) => ({ ...w, gems: THIEF_REWARDS[w.rank - 1].gems, gold: THIEF_REWARDS[w.rank - 1].gold * GOLD_MULT * econ, econ }));
    db.transaction(() => {
      for (const w of winners) grant(w.id, { gems: w.gems, gold: w.gold });
      db.prepare('INSERT INTO thief_awards (day, winners_json, at) VALUES (?, ?, ?)').run(day, JSON.stringify(winners), Date.now());
    })();
    thiefSettledDay = day;
    if (!winners.length) return;
    logEvent(`🥷 Bảng vàng trộm ${day.replace(/^la-/, '')}${econ > 1 ? ` (thưởng ×${econ})` : ''}: ${winners.map((w) => `${MEDALS[w.rank - 1]} ${w.name} (${w.count} món · ${w.gold.toLocaleString('vi')} vàng)`).join(' · ')}`);
    for (const w of winners) {
      pushTo([w.id], 'Ăn trộm dzui dzẻ 😋', `${MEDALS[w.rank - 1]} Hạng ${w.rank} bảng trộm hôm qua (${w.count} món) — nhận ${w.gems} kim cương + ${w.gold.toLocaleString('vi')} vàng!`);
    }
  }

  function bumpQuest(userId, questId, by = 1) {
    db.transaction(() => {
      const d = getDaily(userId);
      const before = d.counters[questId] || 0;
      d.counters[questId] = before + by;
      db.prepare('UPDATE daily SET counters_json = ? WHERE owner_id = ? AND day = ?')
        .run(JSON.stringify(d.counters), userId, d.day);
      const quest = DAILY_QUESTS.find((entry) => entry.id === questId);
      if (d.chest_claimed && quest && before < quest.target && d.counters[questId] >= quest.target) {
        grant(userId, { gold: quest.gold * GOLD_MULT, xp: quest.exp, stars: quest.stars || 0 });
      }
    })();
  }

  // ---- Chuồng trại: cột cấp theo loại ------------------------------------
  const BARN_COL = { ga: 'coop_level', bo: 'cow_level', cuu: 'sheep_level', vit: 'duck_level', ong: 'bee_level', de: 'goat_level', heo: 'pig_level' };
  // 7 loại đầu có cột riêng; loại thêm sau nằm trong barn_levels_json.
  function barnLevel(f, kind) {
    if (BARN_COL[kind]) return f[BARN_COL[kind]] || 1;
    return JSON.parse(f.barn_levels_json || '{}')[kind] || 1;
  }
  function bumpBarnLevel(f, kind) {
    if (BARN_COL[kind]) {
      db.prepare(`UPDATE farmers SET ${BARN_COL[kind]} = ${BARN_COL[kind]} + 1 WHERE user_id = ?`).run(f.user_id);
      return;
    }
    const levels = JSON.parse(f.barn_levels_json || '{}');
    levels[kind] = (levels[kind] || 1) + 1;
    db.prepare('UPDATE farmers SET barn_levels_json = ? WHERE user_id = ?').run(JSON.stringify(levels), f.user_id);
  }
  function barnView(f, kind) {
    const a = ANIMALS[kind];
    const lv = barnLevel(f, kind);
    const count = db.prepare('SELECT COUNT(*) c FROM animals WHERE owner_id = ? AND kind = ?').get(f.user_id, kind).c;
    return {
      kind,
      level: lv,
      capacity: a.capacities[lv - 1],
      count,
      next: lv < a.capacities.length
        ? { level: lv + 1, capacity: a.capacities[lv], gold: BARN_UPGRADE_GOLD[lv - 1] }
        : null,
    };
  }

  // ---- Kỹ năng (mục 9.5) --------------------------------------------------
  // skills_json: { id: bậc }. Bản cũ lưu mảng id (= bậc 1), đọc được cả hai.
  const skillsOf = (f) => {
    const raw = JSON.parse(f.skills_json || '{}');
    return Array.isArray(raw) ? Object.fromEntries(raw.map((id) => [id, 1])) : raw;
  };
  const skillRank = (f, id) => skillsOf(f)[id] || 0;
  const hasSkill = (f, id) => skillRank(f, id) > 0;
  function skillPointsLeft(f) {
    const spent = Object.entries(skillsOf(f)).reduce((acc, [id, r]) => {
      const node = SKILL_NODES[id];
      if (!node) return acc;
      let sum = 0;
      for (let k = 1; k <= r; k += 1) sum += skillCost(node, k);
      return acc + sum;
    }, 0);
    return Math.max(0, levelFor(f.xp) - SKILLS.unlockLevel) - spent;
  }
  const cropTime = (f, ms) => Math.round(ms * (1 - 0.05 * skillRank(f, 'bantayxanh')));
  const animalTime = (f, ms) => Math.round(ms * (1 - 0.05 * skillRank(f, 'nguoibannho')));
  const machineTime = (f, ms, machineId) => Math.round(ms * (1 - 0.05 * skillRank(f, 'lamnhanh')) * (1 - 0.1 * (machineId ? machineLevel(f, machineId) : 0)));

  // ---- Năng lượng (hồi lười: tính khi đọc/tiêu) ---------------------------
  function energyStep() {
    return scaleMs(ENERGY.regenMs, config.fast);
  }
  function currentEnergy(f, now = Date.now()) {
    const regen = Math.max(0, Math.floor((now - f.energy_at) / energyStep()));
    // Ai đang vượt trần (mua gói) giữ nguyên mức đó; hồi tự nhiên chỉ đầy tới max.
    const cap = Math.max(ENERGY.max, f.energy);
    return Math.min(cap, f.energy + regen);
  }
  // Ghi lại mức năng lượng mới, giữ phần hồi lẻ đang tích.
  function setEnergy(userId, f, value, now = Date.now()) {
    const rem = value >= ENERGY.max ? 0 : (now - f.energy_at) % energyStep();
    db.prepare('UPDATE farmers SET energy = ?, energy_at = ? WHERE user_id = ?').run(value, now - rem, userId);
  }
  function energyView(f, now = Date.now()) {
    const cur = currentEnergy(f, now);
    return {
      current: cur,
      max: ENERGY.max,
      regenMs: energyStep(),
      nextRegenMs: cur >= ENERGY.max ? null : energyStep() - ((now - f.energy_at) % energyStep()),
      buyGems: ENERGY.buyGems,
      buyAmount: ENERGY.buyAmount,
    };
  }

  // ---- Lễ Hội Thu Hoạch ---------------------------------------------------
  const festRow = db.prepare('SELECT * FROM festival WHERE owner_id = ? AND cycle = ?');
  function getFest(userId) {
    const { cycle, daysLeft } = festivalCycle();
    let row = festRow.get(userId, cycle);
    if (!row) {
      db.prepare('INSERT OR IGNORE INTO festival (owner_id, cycle) VALUES (?, ?)').run(userId, cycle);
      row = festRow.get(userId, cycle);
    }
    return { ...row, daysLeft, counters: JSON.parse(row.counters_json || '{}'), claims: JSON.parse(row.claims_json || '[]') };
  }
  function bumpFest(userId, type, by = 1) {
    const f = getFest(userId);
    f.counters[type] = (f.counters[type] || 0) + by;
    db.prepare('UPDATE festival SET counters_json = ? WHERE owner_id = ? AND cycle = ?')
      .run(JSON.stringify(f.counters), userId, f.cycle);
  }

  // ---- Đơn hàng -----------------------------------------------------------
  function ensureOrders(farmer) {
    if (levelFor(farmer.xp) < ORDER_UNLOCK_LEVEL) return;
    const now = Date.now();
    const slots = ORDER_SLOTS + Math.ceil(skillRank(farmer, 'khachquen') / 2);
    // Cả bảng đơn thay mới mỗi ORDER_BOARD_REFRESH_MS: xoá đơn cũ, đặt hạn kế.
    const row = db.prepare('SELECT orders_refresh_at FROM farmers WHERE user_id = ?').get(farmer.user_id);
    if (now >= (row?.orders_refresh_at || 0)) {
      db.prepare('DELETE FROM orders WHERE owner_id = ?').run(farmer.user_id);
      db.prepare('UPDATE farmers SET orders_refresh_at = ?, next_order_at = 0 WHERE user_id = ?')
        .run(now + scaleMs(ORDER_BOARD_REFRESH_MS, config.fast), farmer.user_id);
      farmer.next_order_at = 0;
    }
    const have = db.prepare('SELECT slot FROM orders WHERE owner_id = ?').all(farmer.user_id).map((r) => r.slot);
    if (have.length >= slots) return;
    if (now < farmer.next_order_at && have.length > 0) return;
    const rng = Math.random;
    const level = levelFor(farmer.xp);
    for (let slot = 0; slot < slots; slot += 1) {
      if (have.includes(slot)) continue;
      const o = generateOrder(level, rng, { quick: slot === 0 });
      db.prepare('INSERT INTO orders (owner_id, slot, items_json, gold, exp, stars) VALUES (?, ?, ?, ?, ?, ?)')
        .run(farmer.user_id, slot, JSON.stringify(o.items), o.gold, o.exp, o.stars);
    }
    db.prepare('UPDATE farmers SET next_order_at = ? WHERE user_id = ?').run(now, farmer.user_id);
  }

  // ---- View ---------------------------------------------------------------
  // Cây ăn quả: quả cộng dồn theo vụ — mỗi vụ qua đi cộng `yield` quả lên cây
  // (tới lúc tàn thì thôi). Ghi lại DB khi có vụ mới. Trả trạng thái hiện tại.
  function treeSettle(owner, plot, now = Date.now()) {
    const tree = TREES[plot.crop];
    if (!plot.tree || !tree) return null;
    const cycle = Math.max(1000, cropTime(owner, scaleMs(tree.cycleMs, config.fast)));
    const endsAt = (plot.tree_at || plot.planted_at) + scaleMs(tree.lifeMs, config.fast);
    let stock = plot.fruit_stock || 0;
    let readyAt = plot.ready_at;
    let cycles = 0;
    while (readyAt <= now && readyAt <= endsAt && cycles < 2000) { stock += tree.yield; readyAt += cycle; cycles += 1; }
    if (cycles) {
      db.prepare('UPDATE plots SET fruit_stock = ?, ready_at = ? WHERE owner_id = ? AND idx = ?').run(stock, readyAt, owner.user_id, plot.idx);
      plot.fruit_stock = stock;
      plot.ready_at = readyAt;
    }
    const dead = now >= endsAt;
    if (dead && stock <= 0) {
      // Cây tàn mà không còn quả: dọn luôn, khỏi treo "Hái quả ×0" mãi.
      db.prepare('DELETE FROM plots WHERE owner_id = ? AND idx = ?').run(owner.user_id, plot.idx);
      logEvent(`🍂 Cây ${tree.name} nhà ${owner.name} đã tàn`);
      return { stock: 0, readyAt, endsAt, dead, gone: true };
    }
    return { stock, readyAt, endsAt, dead };
  }

  function plotViews(ownerId, plotsCount) {
    const rows = db.prepare('SELECT * FROM plots WHERE owner_id = ?').all(ownerId);
    const byIdx = new Map(rows.map((r) => [r.idx, r]));
    const owner = getFarmer.get(ownerId);
    const now = Date.now();
    const out = [];
    for (let i = 0; i < plotsCount; i += 1) {
      const r = byIdx.get(i);
      if (!r) {
        out.push({ idx: i, crop: null });
        continue;
      }
      const st = r.tree ? treeSettle(owner, r, now) : null;
      if (st && st.gone) {
        out.push({ idx: i, crop: null });
        continue;
      }
      out.push({
        idx: i,
        crop: r.crop,
        plantedAt: r.planted_at,
        // Cây tàn còn quả: không có vụ kế, chỉ còn hái nốt.
        readyAt: st && st.dead ? null : r.ready_at,
        ready: st ? st.stock > 0 : now >= r.ready_at,
        watered: !!r.watered,
        poached: !!r.poached,
        poachedN: r.poached || 0,
        tree: !!r.tree,
        fruits: st ? st.stock : undefined,
        treeEndsAt: st ? st.endsAt : null,
      });
    }
    return out;
  }

  function farmerView(f) {
    const f0 = f;
    const li = levelInfo(f.xp);
    const expandNext = f.plots_count < MAX_PLOTS
      ? { ...EXPANSIONS[(f.plots_count - START_PLOTS) / 4], plots: 4 }
      : null;
    const d = getDaily(f.user_id);
    const questsDone = DAILY_QUESTS.filter((q) => (d.counters[q.id] || 0) >= q.target).length;
    const mill = db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND kind = ? ORDER BY ready_at LIMIT 1').get(f.user_id, 'coixay');
    return {
      id: f.user_id,
      name: f.name,
      gold: f.gold,
      soldGold: f.sold_gold || 0,
      gems: f.gems,
      xp: f.xp,
      mutationVersion: f.mutation_version,
      level: li.level,
      levelInto: li.into,
      levelNeed: li.need,
      stars: f.stars,
      plotsCount: f.plots_count,
      expandNext,
      plots: plotViews(f.user_id, f.plots_count),
      inventory: invAll(f.user_id),
      collections: (() => {
        const found = new Set(db.prepare('SELECT item FROM collection_discoveries WHERE owner_id = ?').all(f.user_id).map((r) => r.item));
        const claimed = new Set(db.prepare('SELECT collection_id FROM collection_claims WHERE owner_id = ?').all(f.user_id).map((r) => r.collection_id));
        return COLLECTIONS.map((collection) => ({ ...collection, gold: collection.gold * GOLD_MULT, items: collection.items.map((id) => ({ id, found: found.has(id) })), claimed: claimed.has(collection.id) }));
      })(),
      animals: db.prepare('SELECT id, kind, ready_at FROM animals WHERE owner_id = ?').all(f.user_id)
        .map((a) => ({ ...a, ready: a.ready_at != null && Date.now() >= a.ready_at })),
      mill: mill && mill.recipe
        ? { recipe: mill.recipe, readyAt: mill.ready_at, ready: Date.now() >= mill.ready_at }
        : null,
      // machines: { kind: { recipe: job } } — mỗi món trong máy chạy độc lập.
      machines: (() => {
        const out = {};
        const now = Date.now();
        for (const row of db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ?').all(f.user_id)) {
          if (!out[row.kind]) out[row.kind] = {};
          const recipe = MACHINES[row.kind]?.recipes[row.recipe];
          const total = row.queue_count || 1;
          const cycle = recipe ? machineTime(f, scaleMs(recipe.ms, config.fast), row.kind) : 1;
          const progress = machineQueueProgress({ readyAt: row.ready_at, total, cycle, now });
          out[row.kind][row.recipe] = {
            recipe: row.recipe,
            readyAt: row.ready_at,
            currentReadyAt: progress.currentReadyAt,
            cycleMs: cycle,
            ready: progress.completed > 0,
            ...progress,
            queue: total,
            poached: !!row.poached,
          };
        }
        return out;
      })(),
      skills: {
        unlocked: li.level >= SKILLS.unlockLevel,
        points: skillPointsLeft(f0),
        learned: skillsOf(f0),
        maxRank: SKILL_MAX_RANK,
        nextRespecAt: (f0.last_respec_at || 0) + SKILLS.respecCooldownMs,
      },
      critter: (() => {
        const now = Date.now();
        const gapMin = scaleMs(CRITTER.minGapMs, config.fast);
        const gapMax = scaleMs(CRITTER.maxGapMs, config.fast);
        let at = f.critter_next_at;
        if (!at || now > at + CRITTER.windowMs + CRITTER.graceMs) {
          at = now + gapMin + Math.floor(Math.random() * (gapMax - gapMin));
          db.prepare('UPDATE farmers SET critter_next_at = ? WHERE user_id = ?').run(at, f.user_id);
        }
        return { at, windowMs: CRITTER.windowMs, kind: critterKindFor(at) };
      })(),
      ordersRefreshAt: f.orders_refresh_at || 0,
      orders: db.prepare('SELECT id, slot, items_json, gold, exp, stars FROM orders WHERE owner_id = ? ORDER BY slot').all(f.user_id)
        .map((o) => ({ id: o.id, slot: o.slot, items: JSON.parse(o.items_json), gold: o.gold, exp: o.exp, stars: o.stars })),
      daily: {
        quests: DAILY_QUESTS.map((q) => ({ ...q, gold: q.gold * GOLD_MULT, progress: Math.min(q.target, d.counters[q.id] || 0) })),
        done: questsDone,
        required: DAILY_CHEST.questsRequired,
        chestClaimed: !!d.chest_claimed,
      },
      energy: energyView(f0),
      coop: barnView(f0, 'ga'),
      barns: Object.fromEntries(Object.keys(ANIMALS).map((k) => [k, barnView(f0, k)])),
      dog: { until: f.dog_until || 0, active: (f.dog_until || 0) > Date.now() },
      fishFarm: (() => {
        const now = Date.now();
        const batches = db.prepare('SELECT * FROM fish_batches WHERE owner_id = ? ORDER BY ready_at').all(f.user_id)
          .map((b) => ({ id: b.id, species: b.species, qty: b.qty, plantedAt: b.planted_at, readyAt: b.ready_at, ready: now >= b.ready_at }));
        const capacity = FISH_STOCK_BY_LEVEL[Math.min(f.pond_level, FISH_STOCK_BY_LEVEL.length) - 1];
        return { capacity, used: batches.reduce((x, b) => x + b.qty, 0), batches };
      })(),
      pond: {
        level: f.pond_level,
        fishPerCast: POND_LEVELS[f.pond_level - 1],
        next: f.pond_level < POND_LEVELS.length
          ? { level: f.pond_level + 1, fishPerCast: POND_LEVELS[f.pond_level], gold: POND_UPGRADE_GOLD[f.pond_level - 1] }
          : null,
      },
      festival: (() => {
        const f = getFest(f0.user_id);
        return {
          name: FESTIVAL.name,
          emoji: FESTIVAL.emoji,
          daysLeft: f.daysLeft,
          milestones: FESTIVAL.milestones.map((ms) => ({
            ...ms,
            gold: (ms.gold || 0) * GOLD_MULT,
            progress: Math.min(ms.target, f.counters[ms.type] || 0),
            claimed: f.claims.includes(ms.id),
          })),
        };
      })(),
      starNext: STAR_MILESTONES.find(
        (m) => !db.prepare('SELECT 1 FROM star_claims WHERE owner_id = ? AND milestone = ?').get(f.user_id, m.stars),
      ) || null,
    };
  }

  const getPlot = db.prepare('SELECT * FROM plots WHERE owner_id = ? AND idx = ?');
  const hasAction = db.prepare(
    'SELECT 1 FROM plot_actions WHERE owner_id = ? AND idx = ? AND planted_at = ? AND helper_id = ? AND action = ?',
  );
  // OR IGNORE: hàng lịch sử từ vụ/bản cũ có thể đã tồn tại (poach giờ chặn
  // bằng plots.poached, không bằng khóa này) — trùng thì bỏ qua, đừng 500.
  const markAction = db.prepare(
    'INSERT OR IGNORE INTO plot_actions (owner_id, idx, planted_at, helper_id, action, at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const lastAction = db.prepare(
    'SELECT at FROM plot_actions WHERE owner_id = ? AND idx = ? AND planted_at = ? AND helper_id = ? AND action = ?',
  );
  const touchAction = db.prepare(`INSERT INTO plot_actions (owner_id, idx, planted_at, helper_id, action, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_id, idx, planted_at, helper_id, action) DO UPDATE SET at = excluded.at`);
  // Kinh tế làng = tổng vàng cả làng đã thu từ bán hàng (không tính vàng tặng, trộm, thưởng).
  const villageGold = () => db.prepare('SELECT COALESCE(SUM(sold_gold), 0) g FROM farmers').get().g;
  const addSold = db.prepare('UPDATE farmers SET sold_gold = sold_gold + ? WHERE user_id = ?');
  const seafoodItems = new Set([...FISHING.loot.map((entry) => entry.id), ...Object.values(FISH_FARM).map((entry) => entry.product)]);
  const saleCategory = (item) => CROPS[item] ? 'field_crop'
    : TREES[item] ? 'tree_fruit'
      : ANIMAL_PRODUCTS.has(item) ? 'animal_product'
        : MACHINE_PRODUCTS.has(item) ? 'processed_good'
          : seafoodItems.has(item) ? 'seafood' : 'other';
  const addEconomySale = db.prepare(`INSERT INTO economy_sales (day, channel, category, transactions, units, gold)
    VALUES (?, ?, ?, 1, ?, ?)
    ON CONFLICT(day, channel, category) DO UPDATE SET
      transactions = transactions + 1, units = units + excluded.units, gold = gold + excluded.gold`);
  const recordEconomySale = (channel, category, units, gold) =>
    addEconomySale.run(new Date().toISOString().slice(0, 10), channel, category, units, gold);
  const markFirstPlant = db.prepare('UPDATE farmers SET first_plant_at = ? WHERE user_id = ? AND funnel_enrolled_at > 0 AND first_plant_at = 0');
  const markFirstHarvest = db.prepare('UPDATE farmers SET first_harvest_at = ? WHERE user_id = ? AND funnel_enrolled_at > 0 AND first_harvest_at = 0');
  const markFirstSale = db.prepare('UPDATE farmers SET first_sale_at = ? WHERE user_id = ? AND funnel_enrolled_at > 0 AND first_sale_at = 0');

  // ---- Bể hút vàng: thuế, xa xỉ phẩm, nâng cấp nhà máy, giá bão hoà -------
  const taxView = (f) => ({
    perPlot: TAX_PER_PLOT,
    today: levelFor(f.xp) < LAND_TAX_UNLOCK_LEVEL ? 0 : (f.plots_count || 0) * TAX_PER_PLOT,
    owed: f.tax_owed || 0,
    unlockLevel: LAND_TAX_UNLOCK_LEVEL,
  });
  // Giá trị kho theo giá bán hệ thống hiện tại (chưa tính bão hoà) → tài sản ước tính = vàng + kho.
  function inventoryValue(userId) {
    let total = 0;
    for (const [id, qty] of Object.entries(invAll(userId))) total += (itemInfo(id)?.sell || 0) * GOLD_MULT * qty;
    return Math.round(total);
  }
  function saleQuote(farmer, item, now = Date.now()) {
    let skillMult = 1;
    if (ANIMAL_PRODUCTS.has(item)) skillMult = 1 + 0.08 * skillRank(farmer, 'spcaocap');
    if (MACHINE_PRODUCTS.has(item)) skillMult = 1 + 0.05 * skillRank(farmer, 'donggoidep');
    const marketMult = priceMult(item, now);
    return { unitGold: (itemInfo(item)?.sell || 0) * GOLD_MULT * skillMult * marketMult,
      bonusPercent: Math.round((skillMult - 1) * 100), marketMult };
  }
  function luxuryView(f) {
    if (!f) return { owned: [], title: null, frame: null, decor: [] };
    const owned = db.prepare('SELECT item FROM luxury WHERE owner_id = ?').all(f.user_id).map((r) => r.item).filter((id) => LUXURY[id]);
    return {
      owned,
      title: f.title_id && LUXURY[f.title_id] ? f.title_id : null,
      frame: f.frame_id && LUXURY[f.frame_id] ? f.frame_id : null,
      decor: owned.filter((id) => LUXURY[id].kind === 'decor'),
      pets: owned.filter((id) => LUXURY[id].kind === 'pet'),
    };
  }
  const machineLevels = (f) => { try { return JSON.parse(f.machine_levels_json || '{}'); } catch { return {}; } };
  const machineLevel = (f, id) => machineLevels(f)[id] || 0;
  // Giá bão hoà: mỗi mặt hàng có "độ ngấy" = giá trị đã bán gần đây (giảm nửa mỗi
  // MARKET_SAT.halfMs). Giá hệ thống = giá gốc × max(floor, 1 − ngấy / cap).
  // Đơn hàng và thu mua bạn bè không bị ảnh hưởng.
  function saturation(item, now = Date.now()) {
    const r = db.prepare('SELECT sat, at FROM market_sat WHERE item = ?').get(item);
    if (!r) return 0;
    return r.sat * Math.pow(0.5, (now - r.at) / MARKET_SAT.halfMs);
  }
  const priceMult = (item, now = Date.now()) => Math.max(MARKET_SAT.floor, 1 - saturation(item, now) / MARKET_SAT.cap);
  function bumpSaturation(item, value, now = Date.now()) {
    db.prepare('INSERT INTO market_sat (item, sat, at) VALUES (?, ?, ?) ON CONFLICT(item) DO UPDATE SET sat = excluded.sat, at = excluded.at')
      .run(item, saturation(item, now) + value, now);
  }
  function saturationView() {
    const now = Date.now();
    const out = {};
    const half = scaleMs(MARKET_SAT.halfMs, config.fast);
    for (const r of db.prepare('SELECT item FROM market_sat').all()) {
      const m = priceMult(r.item, now);
      if (m < 0.995) {
        // Số giờ để giá hồi về ≥ 95% (ngấy giảm nửa mỗi halfMs).
        const sat = saturation(r.item, now);
        const hours = Math.max(0.1, (half * Math.log2(Math.max(1, sat / (0.05 * MARKET_SAT.cap)))) / 3600000);
        out[r.item] = { mult: Math.round(m * 100) / 100, hours: Math.round(hours * 10) / 10 };
      }
    }
    return out;
  }

  // Chuồng tự vận hành (yêu cầu nhà mình): tới giờ là sản phẩm TỰ vào kho,
  // con vật tự ăn tiếp (chu kỳ nối từ mốc cũ nên offline lâu vẫn tích đủ);
  // chỉ dừng khi hết thức ăn. Chạy mỗi lần chính chủ hành động/đọc state.
  function autoTend(userId) {
    const rows = db.prepare('SELECT * FROM animals WHERE owner_id = ?').all(userId);
    if (rows.length === 0) return;
    const f = getFarmer.get(userId);
    const now = Date.now();
    const eatFeed = (a) => {
      if (Math.random() < 0.05 * skillRank(f, 'mangantot')) return true; // không tốn
      if (invQty(userId, FEED_ITEM) < a.feedQty) return false;
      invTake(userId, FEED_ITEM, a.feedQty);
      return true;
    };
    const expMult = 1 + 0.1 * skillRank(f, 'chamsoc');
    db.transaction(() => {
      for (const row of rows) {
        const a = ANIMALS[row.kind];
        if (!a) continue;
        const cycle = animalTime(f, scaleMs(a.produceMs, config.fast));
        let readyAt = row.ready_at;
        let guard = 0;
        while (readyAt != null && readyAt <= now && guard < 24) {
          invAdd(userId, a.product, 1);
          grant(userId, { xp: Math.round(a.expCollect * expMult) });
          if (eatFeed(a)) {
            bumpQuest(userId, 'feed');
            readyAt += cycle;
          } else {
            readyAt = null;
          }
          guard += 1;
        }
        if (readyAt == null && eatFeed(a)) {
          bumpQuest(userId, 'feed');
          readyAt = now + cycle;
        }
        if (readyAt !== row.ready_at) {
          db.prepare('UPDATE animals SET ready_at = ? WHERE id = ?').run(readyAt, row.id);
        }
      }
    })();
  }

  function fresh(userId) {
    autoTend(userId);
    const f = getFarmer.get(userId);
    let awayReport = null;
    try { awayReport = f.away_report_json ? JSON.parse(f.away_report_json) : null; } catch { awayReport = null; }
    const goldRequests = { incoming: db.prepare("SELECT COUNT(*) n FROM gold_requests WHERE to_id = ? AND status = 'open'").get(userId).n };
    const inventoryValueNow = inventoryValue(userId);
    const quoteAt = Date.now();
    const salePrices = Object.fromEntries(Object.keys(invAll(userId)).map((item) => [item, saleQuote(f, item, quoteAt)]));
    return { ...farmerView(f), tax: taxView(f), luxury: luxuryView(f), machineLevels: machineLevels(f), market: saturationView(), salePrices, awayReport, debts: debtView(userId), goldRequests, inventoryValue: inventoryValueNow, netWorth: (f.gold || 0) + inventoryValueNow };
  }

  // ---- API ----------------------------------------------------------------
  app.register(
    async (api) => {
      api.addHook('preHandler', requireSameOriginMutation);
      api.addHook('preHandler', requireMutationTargets);
      api.addHook('preHandler', requireFarmer);

      api.get('/state', async (request) => {
        ensureOrders(request.farmer);
        settleThiefBoard();
        let others = [];
        const famKey = createHash('sha256').update(request.headers.cookie || String(request.chatUser.id)).digest('base64url');
        const famHit = familyCache.get(famKey);
        if (famHit && famHit.until > Date.now()) others = famHit.others;
        else {
          try {
            const res = await chatFetch('/api/users', { headers: { cookie: request.headers.cookie } });
            if (res.ok) {
              others = await res.json();
              if (familyCache.size >= ME_CACHE_MAX) familyCache.delete(familyCache.keys().next().value);
              familyCache.set(famKey, { others, until: Date.now() + FAMILY_TTL_MS });
            }
          } catch (err) {
            request.log.warn({ err }, 'chat /api/users unreachable');
          }
        }
        const family = [
          { id: request.chatUser.id, name: request.farmer.name, avatar_at: request.chatUser.avatar_at, me: true },
          ...others.map((u) => ({ id: u.id, name: u.display_name || u.username, avatar_at: u.avatar_at, me: false })),
        ].map((u) => {
          const f = getFarmer.get(u.id);
          return { ...u, level: f ? levelFor(f.xp) : null, title: (f && LUXURY[f.title_id]?.name) || null, frame: (f && LUXURY[f.frame_id] && f.frame_id) || null };
        });
        return {
          me: fresh(request.farmer.user_id),
          visitors: activeVisitors(request.farmer.user_id),
          family,
          ...(request.query.slim ? {} : { config: catalog.config }),
          catalogVersion: catalog.version,
          events: db.prepare('SELECT at, text FROM events ORDER BY id DESC LIMIT 80').all(),
          // Phiên bản server lúc boot: client so với ?v= của app.js đang chạy,
          // lệch là tự tải lại (tránh tab mở sẵn chạy client cũ với server mới).
          boot: BOOT_VERSION,
          // Tin thu mua của người khác mà mình có hàng để bán → chấm đỏ nút Thu mua.
          wants: (() => {
            const rows = db.prepare('SELECT item, qty, filled FROM wants WHERE owner_id != ?').all(request.farmer.user_id);
            return { open: rows.length, canFill: rows.filter((w) => invQty(request.farmer.user_id, w.item) > 0).length };
          })(),
        };
      });

      api.get('/thief-board', async (request) => {
        settleThiefBoard();
        const yday = thiefDayKey(Date.now() - 24 * 60 * 60 * 1000);
        const row = db.prepare('SELECT winners_json FROM thief_awards WHERE day = ?').get(yday);
        const mine = db.prepare('SELECT count FROM theft_days WHERE owner_id = ? AND day = ?').get(request.farmer.user_id, thiefDayKey());
        return {
          today: thiefRows(thiefDayKey(), 10),
          myCount: mine ? mine.count : 0,
          yesterday: { day: yday.replace(/^la-/, ''), winners: row ? JSON.parse(row.winners_json) : [] },
          rewards: THIEF_REWARDS.map((r) => ({ gems: r.gems, gold: r.gold * GOLD_MULT * thiefEconomyMult(villageGold()) })),
          economy: { villageGold: villageGold(), mult: thiefEconomyMult(villageGold()) },
        };
      });

      api.get('/leaderboard', async () => {
        return db.prepare('SELECT user_id AS id, name, gold, xp, stars, title_id, frame_id FROM farmers ORDER BY xp DESC, stars DESC LIMIT 20')
          .all()
          .map((f, i) => ({ ...f, level: levelFor(f.xp), rank: i + 1, title: LUXURY[f.title_id]?.name || null, frame: (LUXURY[f.frame_id] && f.frame_id) || null, netWorth: (f.gold || 0) + inventoryValue(f.id) }));
      });

      // ---- Trồng trọt ----
      api.post('/plant', async (request, reply) => {
        const { idx, crop: cropId } = request.body ?? {};
        const crop = Object.hasOwn(CROPS, cropId) ? CROPS[cropId] : null;
        const me = request.farmer;
        if (!crop || !Number.isInteger(idx) || idx < 0 || idx >= me.plots_count) {
          return reply.code(400).send({ error: 'bad_request' });
        }
        const plant = runJournaledMutation(request, 'plant', () => {
          const me = getFarmer.get(request.farmer.user_id);
          if (me.tax_owed > 0) return { error: 'tax_due' };
          if (levelFor(me.xp) < crop.level) return { error: 'level_too_low' };
          if (me.gold < crop.seed) return { error: 'not_enough_gold' };
          if (getPlot.get(me.user_id, idx)) return { error: 'plot_busy' };
          const now = Date.now();
          grant(me.user_id, { gold: -crop.seed, xp: crop.expSow });
          const fresh0 = Math.random() < 0.05 * skillRank(me, 'datmaumo') ? 1 : 0;
          db.prepare('INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, watered) VALUES (?, ?, ?, ?, ?, ?)')
            .run(me.user_id, idx, crop.id, now, now + cropTime(me, scaleMs(crop.growMs, config.fast)), fresh0);
          markFirstPlant.run(now, me.user_id);
          bumpQuest(me.user_id, 'sow');
          return {};
        });
        if (plant.error) return reply.code(plant.error === 'idempotency_conflict' ? 409 : 400).send({ error: plant.error });
        return { me: fresh(me.user_id) };
      });

      api.post('/plant-all', async (request, reply) => {
        const { crop: cropId } = request.body ?? {};
        const crop = Object.hasOwn(CROPS, cropId) ? CROPS[cropId] : null;
        const tree = Object.hasOwn(TREES, cropId) ? TREES[cropId] : null;
        const me = request.farmer;
        if (!crop && !tree) return reply.code(400).send({ error: 'bad_request' });
        const plant = runJournaledMutation(request, 'plant-all', () => {
          const me = getFarmer.get(request.farmer.user_id);
          if (me.tax_owed > 0) return { error: 'tax_due' };
          if (levelFor(me.xp) < (crop || tree).level) return { error: 'level_too_low' };
          const occupied = new Set(db.prepare('SELECT idx FROM plots WHERE owner_id = ?').all(me.user_id).map((r) => r.idx));
          const empty = [];
          for (let i = 0; i < me.plots_count; i += 1) if (!occupied.has(i)) empty.push(i);
          if (tree) {
          // Cây ăn quả trồng kín ô trống: mỗi cây giá price, chiếm ô lâu dài.
            const n = Math.min(empty.length, Math.floor(me.gold / tree.price));
            if (n === 0) return { error: empty.length === 0 ? 'no_empty_plot' : 'not_enough_gold' };
            const now = Date.now();
            const readyAt = now + cropTime(me, scaleMs(tree.growMs, config.fast));
            grant(me.user_id, { gold: -tree.price * n });
            const ins = db.prepare('INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, tree, tree_at) VALUES (?, ?, ?, ?, ?, 1, ?)');
            for (const i of empty.slice(0, n)) ins.run(me.user_id, i, tree.id, now, readyAt, now);
            return { planted: n };
          }
          const count = Math.min(empty.length, Math.floor(me.gold / crop.seed));
          if (count === 0) return { error: empty.length === 0 ? 'no_empty_plot' : 'not_enough_gold' };
          const now = Date.now();
          const readyAt = now + cropTime(me, scaleMs(crop.growMs, config.fast));
          grant(me.user_id, { gold: -crop.seed * count, xp: crop.expSow * count });
          const ins = db.prepare('INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, watered) VALUES (?, ?, ?, ?, ?, ?)');
          for (const i of empty.slice(0, count)) ins.run(me.user_id, i, crop.id, now, readyAt, Math.random() < 0.05 * skillRank(me, 'datmaumo') ? 1 : 0);
          markFirstPlant.run(now, me.user_id);
          bumpQuest(me.user_id, 'sow', count);
          return { planted: count };
        });
        if (plant.error) return reply.code(plant.error === 'idempotency_conflict' ? 409 : 400).send({ error: plant.error });
        if (!plant.replay) logEvent(tree
          ? `${tree.emoji} ${me.name} trồng ${plant.outcome.planted} cây ${tree.name}`
          : `${crop.emoji} ${me.name} gieo ${crop.name} kín ${plant.outcome.planted} ô`);
        return { me: fresh(me.user_id), ...plant.outcome };
      });

      function harvestPlot(me, plot) {
        markFirstHarvest.run(Date.now(), me.user_id);
        if (plot.tree) {
          const tree = TREES[plot.crop];
          const now = Date.now();
          const st = treeSettle(me, plot, now);
          // Quả cộng dồn; hái ké 3 lần mới trừ 1 quả.
          const loss = Math.floor((plot.poached || 0) / 3);
          const got = Math.max(st.stock > 0 ? 1 : 0, st.stock + Math.ceil(skillRank(me, 'muaboithu') / 2) - loss);
          grant(me.user_id, { xp: tree.exp + (plot.watered ? WATER_FRESH_EXP : 0) });
          if (got > 0) invAdd(me.user_id, tree.id, got);
          if (st.dead) {
            // Hết tuổi thọ: vụ cuối xong là cây tàn, trả lại ô trống.
            db.prepare('DELETE FROM plots WHERE owner_id = ? AND idx = ?').run(me.user_id, plot.idx);
            logEvent(`🍂 Cây ${tree.name} nhà ${me.name} đã tàn sau vụ cuối`);
          } else {
            db.prepare('UPDATE plots SET fruit_stock = 0, poached = 0, watered = 0, planted_at = ? WHERE owner_id = ? AND idx = ?').run(now, me.user_id, plot.idx);
          }
          bumpQuest(me.user_id, 'harvest');
          bumpFest(me.user_id, 'harvest');
          return tree;
        }
        const crop = CROPS[plot.crop];
        const xp = crop.expHarvest + (plot.watered ? WATER_FRESH_EXP : 0);
        const refund = Math.random() < 0.05 * skillRank(me, 'hatgiongtk') ? crop.seed : 0;
        grant(me.user_id, { xp, gold: refund });
        if (crop.risky) grant(me.user_id, { gold: CANSA.reward }); // cần sa: thu vàng thẳng, không ra hàng
        else {
          invAdd(me.user_id, crop.id, Math.max(1, HARVEST_YIELD - (plot.poached || 0)));
          db.prepare('INSERT OR IGNORE INTO collection_discoveries (owner_id, item, first_at) VALUES (?, ?, ?)').run(me.user_id, crop.id, Date.now());
        }
        db.prepare('DELETE FROM plots WHERE owner_id = ? AND idx = ?').run(me.user_id, plot.idx);
        bumpQuest(me.user_id, 'harvest');
        bumpFest(me.user_id, 'harvest');
        return crop;
      }

      api.post('/harvest', async (request, reply) => {
        const { idx } = request.body ?? {};
        const me = request.farmer;
        const harvest = runJournaledMutation(request, 'harvest', () => {
          const plot = getPlot.get(me.user_id, idx);
          if (!plot) return { error: 'no_plot' };
          const ripe = plot.tree ? treeSettle(me, plot).stock > 0 : Date.now() >= plot.ready_at;
          if (!ripe) return { error: 'not_ready' };
          const before = getFarmer.get(me.user_id);
          const beforeQty = invQty(me.user_id, plot.crop);
          const item = harvestPlot(me, plot).id;
          const after = getFarmer.get(me.user_id);
          return { item, reward: { item, quantity: invQty(me.user_id, item) - beforeQty,
            xp: after.xp - before.xp, gold: after.gold - before.gold } };
        });
        if (harvest.error) return reply.code(harvest.error === 'idempotency_conflict' ? 409 : 400).send({ error: harvest.error });
        return { me: fresh(me.user_id), ...harvest.outcome };
      });

      api.post('/harvest-all', async (request, reply) => {
        const me = request.farmer;
        const harvest = runJournaledMutation(request, 'harvest-all', () => {
          const now = Date.now();
          for (const p of db.prepare('SELECT * FROM plots WHERE owner_id = ? AND tree = 1').all(me.user_id)) treeSettle(me, p, now);
          const ready = db.prepare('SELECT * FROM plots WHERE owner_id = ? AND ((tree = 0 AND ready_at <= ?) OR (tree = 1 AND fruit_stock > 0))').all(me.user_id, now);
          if (ready.length === 0) return { error: 'nothing_ready' };
          const before = getFarmer.get(me.user_id);
          const beforeItems = new Map(ready.map((plot) => [plot.crop, invQty(me.user_id, plot.crop)]));
          for (const p of ready) harvestPlot(me, p);
          const after = getFarmer.get(me.user_id);
          const items = Object.fromEntries([...beforeItems].map(([item, quantity]) => [item, invQty(me.user_id, item) - quantity]).filter(([, quantity]) => quantity > 0));
          return { harvested: ready.length, reward: { items, xp: after.xp - before.xp, gold: after.gold - before.gold } };
        });
        if (harvest.error) return reply.code(harvest.error === 'idempotency_conflict' ? 409 : 400).send({ error: harvest.error });
        if (!harvest.replay) logEvent(`🧺 ${me.name} thu hoạch ${harvest.outcome.harvested} ô một lượt`);
        return { me: fresh(me.user_id), ...harvest.outcome };
      });

      // Tưới: ruộng mình hoặc ruộng người khác (mỗi vụ 1 lần/ô/người).
      api.post('/water', async (request, reply) => {
        const { ownerId: rawOwner, idx } = request.body ?? {};
        const me = request.farmer;
        const ownerId = rawOwner ?? me.user_id;
        const water = runJournaledMutation(request, 'water', () => {
          const owner = getFarmer.get(ownerId);
          const plot = owner && getPlot.get(ownerId, idx);
          if (!plot) return { error: 'no_plot' };
          const now = Date.now();
          if (now >= plot.ready_at) return { error: 'already_ready' };
          if (ownerId === me.user_id) {
            if (plot.watered) return { error: 'already_watered' };
            db.prepare('UPDATE plots SET watered = 1 WHERE owner_id = ? AND idx = ?').run(ownerId, idx);
            markAction.run(ownerId, idx, plot.planted_at, me.user_id, 'water', now);
            return { helped: false };
          }
          const last = lastAction.get(ownerId, idx, plot.planted_at, me.user_id, 'water');
          if (last && now - last.at < scaleMs(WATER_HELP_COOLDOWN_MS, config.fast)) return { error: 'water_cooldown' };
          const boost = scaleMs(WATER_HELP_BOOST_MS, config.fast);
          db.prepare('UPDATE plots SET watered = 1, ready_at = MAX(?, ready_at - ?) WHERE owner_id = ? AND idx = ?').run(now, boost, ownerId, idx);
          touchAction.run(ownerId, idx, plot.planted_at, me.user_id, 'water', now);
          grant(me.user_id, { gold: WATER_HELPER_GOLD * GOLD_MULT, xp: WATER_HELPER_EXP });
          return { helped: true, ownerName: owner.name, gained: WATER_HELPER_GOLD * GOLD_MULT,
            xp: WATER_HELPER_EXP, boostMs: Math.min(boost, plot.ready_at - now) };
        });
        if (water.error) return reply.code(water.error === 'idempotency_conflict' ? 409 : 400).send({ error: water.error });
        if (!water.outcome.helped) return { me: fresh(me.user_id) };
        if (!water.replay) logEvent(`💧 ${me.name} tưới giúp ruộng của ${water.outcome.ownerName} — cây chín sớm ${Math.ceil(water.outcome.boostMs / 1000)} giây`);
        return { ...visitPayload(request, ownerId), gained: water.outcome.gained, xp: water.outcome.xp, boostMs: water.outcome.boostMs };
      });

      // Hái ké: ô chín nhà người khác, chủ KHÔNG mất gì, khách +1 sản phẩm.
      api.post('/poach', async (request, reply) => {
        const { ownerId, idx } = request.body ?? {};
        const me = request.farmer;
        const theft = runJournaledMutation(request, 'poach', () => {
          if (ownerId === me.user_id) return { error: 'own_farm' };
          const owner = getFarmer.get(ownerId);
          const plot = owner && getPlot.get(ownerId, idx);
          if (!plot) return { error: 'no_plot' };
          let allowed;
          if (plot.tree) {
            const st = treeSettle(owner, plot);
            if (st.stock <= 0) return { error: 'not_ready' };
            allowed = st.stock;
          } else {
            if (Date.now() < plot.ready_at) return { error: 'not_ready' };
            if (lastAction.get(ownerId, plot.idx, plot.planted_at, me.user_id, 'poach')) return { error: 'already_poached' };
            allowed = Infinity;
          }
          if ((plot.poached || 0) >= allowed) return { error: 'already_poached' };
          const caught = dogCatch(owner, getFarmer.get(me.user_id), { quiet: true });
          if (caught) return { caught, ownerName: owner.name };
          const crop = poachPlot(me, owner, plot);
          return { cropId: crop.id, ownerName: owner.name };
        });
        if (theft.error) return reply.code(theft.error === 'idempotency_conflict' ? 409 : 400).send({ error: theft.error });
        if (theft.outcome.caught) {
          if (!theft.replay) notifyDogCatch(ownerId, theft.outcome.ownerName, me, theft.outcome.caught);
          const c = theft.outcome.caught;
          return reply.code(400).send({ error: 'caught_by_dog', fine: c.paid, streak: c.nth, message: c.message });
        }
        if (!theft.replay) {
          const crop = itemInfo(theft.outcome.cropId);
          logEvent(`😋 ${me.name} hái ké ${POACH_YIELD} ${crop.name} ${crop.emoji} nhà ${theft.outcome.ownerName}`);
          pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `😋 ${me.name} vừa hái ké ${POACH_YIELD} ${crop.name} ${crop.emoji} nhà bạn!`);
        }
        return visitPayload(request, ownerId);
      });

      // Trộm hết: mọi ô chín còn lượt; MỖI Ô là một lần trộm riêng — chó xét
      // 20% từng ô, bị tóm ô nào nộp phạt ô đó (chuỗi phạt tăng/reset theo từng ô).
      api.post('/poach-all', async (request, reply) => {
        const { ownerId } = request.body ?? {};
        const me = request.farmer;
        const theft = runJournaledMutation(request, 'poach-all', () => {
          if (ownerId === me.user_id) return { error: 'own_farm' };
          const owner = getFarmer.get(ownerId);
          if (!owner) return { error: 'no_farm' };
          const now = Date.now();
          for (const p of db.prepare('SELECT * FROM plots WHERE owner_id = ? AND tree = 1').all(ownerId)) treeSettle(owner, p, now);
          const targets = db.prepare('SELECT * FROM plots WHERE owner_id = ? AND ((tree = 0 AND ready_at <= ?) OR (tree = 1 AND fruit_stock > 0)) ORDER BY idx').all(ownerId, now)
            .filter((p) => (p.tree ? (p.poached || 0) < (p.fruit_stock || 0) : !lastAction.get(ownerId, p.idx, p.planted_at, me.user_id, 'poach')));
          if (!targets.length) return { error: 'nothing_to_poach' };
          const got = {};
          let times = 0;
          let fines = 0;
          let attempts = 0;
          for (const plot of targets) {
            const left = plot.tree ? Math.max(1, (plot.fruit_stock || 0) - (plot.poached || 0)) : 1;
            for (let k = 0; k < left && attempts < 2000; k += 1) {
              attempts += 1;
              const thief = getFarmer.get(me.user_id);
              const c = dogCatch(owner, thief, { quiet: true });
              if (c) { times += 1; fines += c.paid; continue; }
              const crop = poachPlot(me, owner, plot);
              got[crop.id] = (got[crop.id] || 0) + POACH_YIELD;
            }
          }
          return { got, times, fines, attempts, targetCount: targets.length, ownerName: owner.name };
        });
        if (theft.error) return reply.code(theft.error === 'idempotency_conflict' ? 409 : 400).send({ error: theft.error });
        const { got, times, fines, attempts, targetCount, ownerName } = theft.outcome;
        const n = Object.values(got).reduce((x, y) => x + y, 0);
        if (!theft.replay && (n || times)) {
          const desc = Object.entries(got).map(([id, q]) => `${q} ${itemInfo(id).name} ${itemInfo(id).emoji}`).join(', ');
          const dogNote = times ? ` — chó tóm ${times} lần, nộp phạt ${fines.toLocaleString('vi')} vàng` : '';
          logEvent(`😋 ${me.name} hái ké một lượt ${targetCount} ô${attempts > targetCount ? ` (${attempts} lượt)` : ''} nhà ${ownerName}: ${desc || 'trắng tay'}${dogNote}`);
          pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `😋 ${me.name} vừa hái ké ${desc || 'hụt'} nhà bạn${times ? ` — chó nhà bạn tóm được ${times} lần, thu ${fines.toLocaleString('vi')} vàng` : ''}!`);
        }
        return {
          ...visitPayload(request, ownerId),
          poached: n,
          items: got,
          caught: times ? { times, fine: fines, message: `🐕 Chó nhà ${ownerName} tóm được bạn ${times}/${attempts} lần — nộp phạt ${fines.toLocaleString('vi')} vàng` } : null,
        };
      });

      // Thu hoạch giúp: nông sản vào kho CHỦ vườn (như chủ tự thu), khách nhận công.
      function ripePlotsOf(owner, now) {
        for (const p of db.prepare('SELECT * FROM plots WHERE owner_id = ? AND tree = 1').all(owner.user_id)) treeSettle(owner, p, now);
        return db.prepare('SELECT * FROM plots WHERE owner_id = ? AND ((tree = 0 AND ready_at <= ?) OR (tree = 1 AND fruit_stock > 0)) ORDER BY idx').all(owner.user_id, now);
      }

      // Cần sa nguỵ trang thành một cây khác, chọn ngẫu nhiên nhưng cố định theo ô + lứa
      // (không đổi mỗi lần xem) trong số cây chủ vườn đã mở khoá.
      function disguiseFor(owner, idx, plantedAt) {
        const lv = levelFor(owner.xp);
        const pool = Object.values(CROPS).filter((c) => !c.risky && c.level <= lv).map((c) => c.id);
        let h = (owner.user_id * 2654435761 + idx * 40503 + Math.floor((plantedAt || 0) / 1000)) >>> 0;
        h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h ^= h >>> 15;
        return pool[h % pool.length] || 'rauthom';
      }
      // Khám xét ruộng người khác: miễn phí, 5 lượt/nhà/ngày; trúng cần sa thì nhổ sạch ô đó, người khám lĩnh thưởng.
      api.post('/inspect', async (request, reply) => {
        const { ownerId, idx } = request.body ?? {};
        const me = request.farmer;
        const inspection = runJournaledMutation(request, 'inspect', () => {
          if (ownerId === me.user_id) return { error: 'own_farm' };
          const owner = getFarmer.get(ownerId);
          if (!owner) return { error: 'no_farm' };
          const plot = getPlot.get(ownerId, idx);
          if (!plot || !plot.crop || plot.tree) return { error: 'no_plot' };
          const now = Date.now();
          if (lastAction.get(ownerId, plot.idx, plot.planted_at, me.user_id, 'inspect')) return { error: 'already_inspected' };
          const used = db.prepare("SELECT COUNT(*) n FROM plot_actions WHERE owner_id = ? AND helper_id = ? AND action = 'inspect' AND at > ?").get(ownerId, me.user_id, now - 24 * 60 * 60 * 1000).n;
          if (used >= CANSA.inspectPerDay) return { error: 'inspect_limit' };
          if (CANSA.inspectFee > 0 && getFarmer.get(me.user_id).gold < CANSA.inspectFee) return { error: 'not_enough_gold' };
          const found = !!CROPS[plot.crop]?.risky;
          if (CANSA.inspectFee > 0) {
            grant(me.user_id, { gold: -CANSA.inspectFee });
            db.prepare('UPDATE farmers SET sunk_gold = sunk_gold + ? WHERE user_id = ?').run(CANSA.inspectFee, me.user_id);
          }
          markAction.run(ownerId, plot.idx, plot.planted_at, me.user_id, 'inspect', now);
          if (found) {
            db.prepare('DELETE FROM plots WHERE owner_id = ? AND idx = ?').run(ownerId, plot.idx);
            grant(me.user_id, { gold: CANSA.bounty });
          }
          return { found, bounty: found ? CANSA.bounty : 0, fee: CANSA.inspectFee, left: CANSA.inspectPerDay - used - 1, ownerName: owner.name, plotIdx: plot.idx };
        });
        if (inspection.error) return reply.code(inspection.error === 'idempotency_conflict' ? 409 : 400).send({ error: inspection.error });
        const { found, bounty, fee, left, ownerName, plotIdx } = inspection.outcome;
        if (found && !inspection.replay) {
          logEvent(`🚨 ${me.name} phát hiện cần sa ở ruộng nhà ${ownerName} — nhổ sạch, lĩnh thưởng ${CANSA.bounty.toLocaleString('vi')} vàng`);
          pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `🚨 ${me.name} phát hiện cần sa ô ${plotIdx + 1} nhà bạn — mất trắng!`);
        }
        return { ...visitPayload(request, ownerId), found, bounty, fee, left };
      });
      api.post('/harvest-help', async (request, reply) => {
        const { ownerId, idx, all } = request.body ?? {};
        const me = request.farmer;
        const harvest = runJournaledMutation(request, 'harvest-help', () => {
          if (ownerId === me.user_id) return { error: 'own_farm' };
          const owner = getFarmer.get(ownerId);
          if (!owner) return { error: 'no_farm' };
          const now = Date.now();
          let plots = ripePlotsOf(owner, now);
          if (!all) plots = plots.filter((p) => p.idx === idx);
          if (!plots.length) return { error: 'nothing_ready' };
          const got = {};
          let riskyN = 0;
          let riskyGold = 0;
          for (const p of plots) {
            if (CROPS[p.crop]?.risky) {
              // Cây đặc biệt: chủ nhận vàng thẳng; người giúp không thấy tên thật.
              harvestPlot(owner, p);
              riskyN += 1;
              riskyGold += CANSA.reward;
              continue;
            }
            const before = invQty(owner.user_id, p.crop);
            harvestPlot(owner, p);
            got[p.crop] = (got[p.crop] || 0) + (invQty(owner.user_id, p.crop) - before);
          }
          const gained = WATER_HELPER_GOLD * GOLD_MULT * plots.length;
          grant(me.user_id, { gold: gained, xp: WATER_HELPER_EXP * plots.length });
          return { harvested: plots.length, items: got, gained, riskyN, riskyGold, ownerName: owner.name };
        });
        if (harvest.error) return reply.code(harvest.error === 'idempotency_conflict' ? 409 : 400).send({ error: harvest.error });
        const { harvested, items, gained, riskyN, riskyGold, ownerName } = harvest.outcome;
        const descParts = Object.entries(items).map(([id, q]) => `${q} ${itemInfo(id)?.name || id}`);
        if (riskyN) descParts.push(`${riskyN} ô cây đặc biệt`);
        const desc = descParts.join(', ');
        if (!harvest.replay) {
          logEvent(`🧺 ${me.name} thu hoạch giúp ${harvested} ô nhà ${ownerName}: ${desc}`);
          pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `🧺 ${me.name} vừa thu hoạch giúp ${harvested} ô — ${descParts.length ? desc : ''}${riskyGold ? ` (+${riskyGold.toLocaleString('vi')} vàng cây đặc biệt)` : ''} đã vào kho bạn!`);
        }
        return { ...visitPayload(request, ownerId), harvested, items, gained };
      });

      // Tưới giúp hết: mọi ô đang lớn mà lượt 15 phút đã mở.
      api.post('/water-help-all', async (request, reply) => {
        const { ownerId } = request.body ?? {};
        const me = request.farmer;
        const water = runJournaledMutation(request, 'water-help-all', () => {
          if (ownerId === me.user_id) return { error: 'own_farm' };
          const owner = getFarmer.get(ownerId);
          if (!owner) return { error: 'no_farm' };
          const now = Date.now();
          const cooldown = scaleMs(WATER_HELP_COOLDOWN_MS, config.fast);
          const boost = scaleMs(WATER_HELP_BOOST_MS, config.fast);
          const plots = db.prepare('SELECT * FROM plots WHERE owner_id = ? AND ready_at > ? ORDER BY idx').all(ownerId, now)
            .filter((p) => { const last = lastAction.get(ownerId, p.idx, p.planted_at, me.user_id, 'water'); return !last || now - last.at >= cooldown; });
          if (!plots.length) return { error: 'water_cooldown' };
          const upd = db.prepare('UPDATE plots SET watered = 1, ready_at = MAX(?, ready_at - ?) WHERE owner_id = ? AND idx = ?');
          for (const p of plots) {
            upd.run(now, boost, ownerId, p.idx);
            touchAction.run(ownerId, p.idx, p.planted_at, me.user_id, 'water', now);
          }
          const gained = WATER_HELPER_GOLD * GOLD_MULT * plots.length;
          grant(me.user_id, { gold: gained, xp: WATER_HELPER_EXP * plots.length });
          return { watered: plots.length, gained, ownerName: owner.name };
        });
        if (water.error) return reply.code(water.error === 'idempotency_conflict' ? 409 : 400).send({ error: water.error });
        if (!water.replay) logEvent(`💧 ${me.name} tưới giúp ${water.outcome.watered} ô nhà ${water.outcome.ownerName} — cây chín sớm 10 phút`);
        return { ...visitPayload(request, ownerId), watered: water.outcome.watered, gained: water.outcome.gained };
      });

      // ---- Kho & cửa hàng ----
      api.post('/sell', async (request, reply) => {
        const { item, qty } = request.body ?? {};
        const info = itemInfo(item);
        const me = request.farmer;
        // Nút "Hết" có thể bán toàn bộ kho; số lượng vẫn phải là số nguyên dương.
        if (!info || !info.sell || !Number.isSafeInteger(qty) || qty < 1) {
          return reply.code(400).send({ error: 'bad_request' });
        }
        const n = qty;
        const sale = runJournaledMutation(request, 'sell', () => {
          const me = getFarmer.get(request.farmer.user_id);
          if (!invTake(me.user_id, item, n)) return { error: 'not_enough_items' };
          const quote = saleQuote(me, item);
          const pm = quote.marketMult;
          const gained = Math.round(quote.unitGold * n);
          grant(me.user_id, { gold: gained });
          addSold.run(gained, me.user_id);
          recordEconomySale('direct', saleCategory(item), n, gained);
          markFirstSale.run(Date.now(), me.user_id);
          bumpSaturation(item, info.sell * n * GOLD_MULT);
          bumpQuest(me.user_id, 'sell', n);
          return { gained, pm };
        });
        if (sale.error) return reply.code(sale.error === 'idempotency_conflict' ? 409 : 400).send({ error: sale.error });
        const { gained, pm } = sale.outcome;
        return { me: fresh(me.user_id), gained, priceMult: Math.round(pm * 100) / 100 };
      });

      // ---- Thu mua từ bạn bè: đăng tin cần hàng, vàng ký quỹ lúc đăng ----
      const wantPrice = (item) => Math.round(itemInfo(item).sell * GOLD_MULT * WANT_MARKUP);
      function wantsView(meId) {
        const rows = db.prepare('SELECT w.*, f.name AS owner_name FROM wants w JOIN farmers f ON f.user_id = w.owner_id ORDER BY w.created_at DESC').all();
        const view = (w) => ({ id: w.id, ownerId: w.owner_id, ownerName: w.owner_name, item: w.item, qty: w.qty, filled: w.filled, price: w.price, createdAt: w.created_at });
        return { mine: rows.filter((w) => w.owner_id === meId).map(view), others: rows.filter((w) => w.owner_id !== meId).map(view) };
      }
      api.get('/wants', async (request) => wantsView(request.farmer.user_id));

      api.post('/want-create', async (request, reply) => {
        const { item, qty } = request.body ?? {};
        const me = request.farmer;
        const info = itemInfo(item);
        if (!info || !info.sell || !Number.isSafeInteger(qty) || qty < 1 || qty > WANT_MAX_QTY) {
          return reply.code(400).send({ error: 'bad_request' });
        }
        const n = qty;
        const price = wantPrice(item);
        const created = runJournaledMutation(request, 'want-create', () => {
          const open = db.prepare('SELECT COUNT(*) c FROM wants WHERE owner_id = ?').get(me.user_id).c;
          if (open >= WANT_MAX_OPEN) return { error: 'too_many_wants' };
          if (getFarmer.get(me.user_id).gold < price * n) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -price * n });
          const row = db.prepare('INSERT INTO wants (owner_id, item, qty, filled, price, created_at) VALUES (?, ?, ?, 0, ?, ?)').run(me.user_id, item, n, price, Date.now());
          return { wantId: Number(row.lastInsertRowid) };
        });
        if (created.error) return reply.code(created.error === 'idempotency_conflict' ? 409 : 400).send({ error: created.error });
        if (!created.replay) {
          logEvent(`🤝 ${me.name} cần mua ${n} ${info.name} ${info.emoji} — trả ${price.toLocaleString('vi')} vàng/cái`);
          const others = db.prepare('SELECT user_id FROM farmers WHERE user_id != ?').all(me.user_id).map((r) => r.user_id);
          pushTo(others, 'Ăn trộm dzui dzẻ 😋', `🤝 ${me.name} cần mua ${n} ${info.name} ${info.emoji} — trả ${price.toLocaleString('vi')} vàng/cái (130% giá chợ). Có hàng thì vào Thu mua bán ngay!`);
        }
        return { me: fresh(me.user_id), wants: wantsView(me.user_id) };
      });

      api.post('/want-cancel', async (request, reply) => {
        const me = request.farmer;
        const id = request.body?.id;
        if (!Number.isSafeInteger(id) || id < 1) return reply.code(400).send({ error: 'bad_request' });
        const cancelled = runJournaledMutation(request, 'want-cancel', () => {
          const w = db.prepare('SELECT * FROM wants WHERE id = ? AND owner_id = ?').get(id, me.user_id);
          if (!w) return { error: 'no_want' };
          const refund = (w.qty - w.filled) * w.price;
          grant(me.user_id, { gold: refund });
          db.prepare('DELETE FROM wants WHERE id = ?').run(w.id);
          return { refund };
        });
        if (cancelled.error) return reply.code(cancelled.error === 'idempotency_conflict' ? 409 : 400).send({ error: cancelled.error });
        return { me: fresh(me.user_id), wants: wantsView(me.user_id), refund: cancelled.outcome.refund };
      });

      api.post('/want-fill', async (request, reply) => {
        const { id, qty } = request.body ?? {};
        const me = request.farmer;
        if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(qty) || qty < 1) {
          return reply.code(400).send({ error: 'bad_request' });
        }
        const fill = runJournaledMutation(request, 'want-fill', () => {
          const w = db.prepare('SELECT * FROM wants WHERE id = ?').get(id);
          if (!w) return { error: 'no_want' };
          if (w.owner_id === me.user_id) return { error: 'own_want' };
          const remaining = w.qty - w.filled;
          const n = Math.min(remaining, qty);
          if (!invTake(me.user_id, w.item, n)) return { error: 'not_enough_items' };
          invAdd(w.owner_id, w.item, n);
          grant(me.user_id, { gold: w.price * n });
          addSold.run(w.price * n, me.user_id);
          if (w.filled + n >= w.qty) db.prepare('DELETE FROM wants WHERE id = ?').run(w.id);
          else db.prepare('UPDATE wants SET filled = filled + ? WHERE id = ?').run(n, w.id);
          bumpQuest(me.user_id, 'sell', n);
          return { gained: w.price * n, sold: n, ownerId: w.owner_id, item: w.item, completed: w.filled + n >= w.qty };
        });
        if (fill.error) return reply.code(fill.error === 'idempotency_conflict' ? 409 : 400).send({ error: fill.error });
        const { gained, sold, ownerId, item, completed } = fill.outcome;
        if (!fill.replay) {
          const info = itemInfo(item);
          const owner = getFarmer.get(ownerId);
          logEvent(`🤝 ${me.name} bán ${sold} ${info.name} ${info.emoji} cho ${owner?.name || '?'} — ${gained.toLocaleString('vi')} vàng`);
          pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `🤝 ${me.name} vừa bán cho bạn ${sold} ${info.name} ${info.emoji}${completed ? ' — đủ hàng rồi!' : ''}`);
        }
        return { me: fresh(me.user_id), wants: wantsView(me.user_id), gained, sold };
      });

      api.post('/buy', async (request, reply) => {
        const { item, qty } = request.body ?? {};
        const info = GOODS[item];
        const me = request.farmer;
        if (!info || !info.buy || !Number.isSafeInteger(qty) || qty < 1 || qty > 999) {
          return reply.code(400).send({ error: 'bad_request' });
        }
        const n = qty;
        const purchase = runJournaledMutation(request, 'buy', () => {
          if (getFarmer.get(me.user_id).gold < info.buy * n) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -info.buy * n });
          invAdd(me.user_id, item, n);
          return { bought: n };
        });
        if (purchase.error) return reply.code(purchase.error === 'idempotency_conflict' ? 409 : 400).send({ error: purchase.error });
        return { me: fresh(me.user_id) };
      });

      // ---- Chuồng gà ----
      // want: số con muốn mua, hoặc 'max' = mua đầy chuồng (tới hết vàng).
      async function buyAnimal(request, reply, kind, want = 1, route = 'buy-animal') {
        const a = Object.hasOwn(ANIMALS, kind) ? ANIMALS[kind] : null;
        const me = request.farmer;
        if (!a || (want !== 'max' && (!Number.isSafeInteger(want) || want < 1))) return reply.code(400).send({ error: 'bad_request' });
        const purchase = runJournaledMutation(request, route, () => {
          const me = getFarmer.get(request.farmer.user_id);
          if (levelFor(me.xp) < a.level) return { error: 'level_too_low' };
          const count = db.prepare('SELECT COUNT(*) c FROM animals WHERE owner_id = ? AND kind = ?').get(me.user_id, kind).c;
          const space = a.capacities[barnLevel(me, kind) - 1] - count;
          if (space <= 0) return { error: 'coop_full' };
          if (me.gold < a.price) return { error: 'not_enough_gold' };
          const asked = want === 'max' ? space : want;
          const n = Math.min(asked, space, Math.floor(me.gold / a.price));
          grant(me.user_id, { gold: -a.price * n });
          const ins = db.prepare('INSERT INTO animals (owner_id, kind) VALUES (?, ?)');
          for (let i = 0; i < n; i += 1) ins.run(me.user_id, kind);
          return { bought: n };
        });
        if (purchase.error) return reply.code(purchase.error === 'idempotency_conflict' ? 409 : 400).send({ error: purchase.error });
        if (!purchase.replay) logEvent(purchase.outcome.bought > 1 ? `${a.emoji} ${me.name} đón ${purchase.outcome.bought} chú ${a.name} mới về chuồng` : `${a.emoji} ${me.name} đón một chú ${a.name} mới về chuồng`);
        return { me: fresh(me.user_id), ...purchase.outcome };
      }
      api.post('/buy-animal', async (request, reply) => buyAnimal(request, reply, request.body?.kind, request.body?.count ?? 1));
      api.post('/buy-chicken', async (request, reply) => buyAnimal(request, reply, 'ga', 1, 'buy-chicken'));

      api.post('/feed', async (request, reply) => {
        const me = request.farmer;
        const requestedKind = request.body?.kind;
        if (requestedKind !== undefined && (typeof requestedKind !== 'string' || !Object.hasOwn(ANIMALS, requestedKind))) {
          return reply.code(400).send({ error: 'bad_request' });
        }
        const kind = requestedKind ?? 'ga';
        const a = ANIMALS[kind];
        const feed = runJournaledMutation(request, 'feed', () => {
          const me = getFarmer.get(request.farmer.user_id);
          const hungry = db.prepare('SELECT * FROM animals WHERE owner_id = ? AND kind = ? AND ready_at IS NULL').all(me.user_id, kind);
          if (hungry.length === 0) return { error: 'no_hungry_animal' };
          const canFeed = Math.min(hungry.length, Math.floor(invQty(me.user_id, FEED_ITEM) / a.feedQty));
          if (canFeed === 0) return { error: 'not_enough_feed' };
          const readyAt = Date.now() + animalTime(me, scaleMs(a.produceMs, config.fast));
          invTake(me.user_id, FEED_ITEM, canFeed * a.feedQty);
          const upd = db.prepare('UPDATE animals SET ready_at = ? WHERE id = ?');
          for (const row of hungry.slice(0, canFeed)) upd.run(readyAt, row.id);
          bumpQuest(me.user_id, 'feed', canFeed);
          return { fed: canFeed };
        });
        if (feed.error) return reply.code(feed.error === 'idempotency_conflict' ? 409 : 400).send({ error: feed.error });
        return { me: fresh(me.user_id), ...feed.outcome };
      });

      api.post('/collect', async (request, reply) => {
        const me = request.farmer;
        const requestedKind = request.body?.kind;
        if (requestedKind !== undefined && (typeof requestedKind !== 'string' || !Object.hasOwn(ANIMALS, requestedKind))) {
          return reply.code(400).send({ error: 'bad_request' });
        }
        const kind = requestedKind ?? 'ga';
        const a = ANIMALS[kind];
        const collect = runJournaledMutation(request, 'collect', () => {
          const ready = db.prepare('SELECT * FROM animals WHERE owner_id = ? AND kind = ? AND ready_at IS NOT NULL AND ready_at <= ?')
            .all(me.user_id, kind, Date.now());
          if (ready.length === 0) return { error: 'nothing_ready' };
          for (const row of ready) {
            invAdd(me.user_id, a.product, 1);
            grant(me.user_id, { xp: a.expCollect });
            db.prepare('UPDATE animals SET ready_at = NULL WHERE id = ?').run(row.id);
          }
          return { collected: ready.length, product: a.product };
        });
        if (collect.error) return reply.code(collect.error === 'idempotency_conflict' ? 409 : 400).send({ error: collect.error });
        return { me: fresh(me.user_id), ...collect.outcome };
      });

      // ---- Cối xay ----
      // Xếp `count` mẻ công thức vào máy (mỗi món một job riêng, chạy song song).
      // Trả { n, total } hoặc { error }. Không tự trả lời HTTP.
      function queueRecipe(me, machineId, recipeId, count = 1) {
        const machine = Object.hasOwn(MACHINES, machineId) ? MACHINES[machineId] : null;
        const recipe = machine && Object.hasOwn(machine.recipes, recipeId) ? machine.recipes[recipeId] : null;
        if (!machine || !recipe) return { error: 'bad_request' };
        if (levelFor(me.xp) < machine.level) return { error: 'level_too_low' };
        const cur = db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND kind = ? AND recipe = ?').get(me.user_id, machineId, recipeId);
        const queued = cur ? (cur.queue_count || 1) : 0;
        // Số mẻ xếp được: theo yêu cầu, chỗ trống trong hàng đợi và nguyên liệu trong kho.
        let n = Math.max(0, Math.min(MACHINE_QUEUE_MAX - queued, Math.floor(Number(count) || 1)));
        for (const [item, qty] of Object.entries(recipe.in)) {
          n = Math.min(n, Math.floor(invQty(me.user_id, item) / qty));
        }
        if (n < 1) return { error: queued >= MACHINE_QUEUE_MAX ? 'queue_full' : 'not_enough_items' };
        db.transaction(() => {
          for (const [item, qty] of Object.entries(recipe.in)) invTake(me.user_id, item, qty * n);
          if (queued) {
            db.prepare('UPDATE machine_jobs SET queue_count = queue_count + ? WHERE owner_id = ? AND kind = ? AND recipe = ?').run(n, me.user_id, machineId, recipeId);
          } else {
            db.prepare('INSERT INTO machine_jobs (owner_id, kind, recipe, ready_at, queue_count, poached) VALUES (?, ?, ?, ?, ?, 0)')
              .run(me.user_id, machineId, recipeId, Date.now() + machineTime(me, scaleMs(recipe.ms, config.fast), machineId), n);
          }
        })();
        return { n, total: queued + n };
      }
      async function machineRun(request, reply, machineId, recipeId, count = 1, route = 'machine-run') {
        if (!Number.isSafeInteger(count) || count < 1 || count > MACHINE_QUEUE_MAX) return reply.code(400).send({ error: 'bad_request' });
        const run = runJournaledMutation(request, route, () => queueRecipe(getFarmer.get(request.farmer.user_id), machineId, recipeId, count));
        if (run.error) return reply.code(run.error === 'idempotency_conflict' ? 409 : 400).send({ error: run.error });
        return { me: fresh(request.farmer.user_id), queued: run.outcome.n, total: run.outcome.total };
      }

      // Chế biến hết: duyệt mọi máy đã mở, mọi công thức, xếp tối đa theo kho
      // (kho dùng chung nên công thức đứng trước được ưu tiên nguyên liệu).
      api.post('/machine-run-all', async (request, reply) => {
        const me = request.farmer;
        const run = runJournaledMutation(request, 'machine-run-all', () => {
          const me = getFarmer.get(request.farmer.user_id);
          const jobs = [];
          let total = 0;
          for (const machine of Object.values(MACHINES)) {
            if (levelFor(me.xp) < machine.level) continue;
            for (const recipe of Object.values(machine.recipes)) {
              if (recipe.id === FEED_ITEM) continue; // thức ăn gia súc: tự chọn tay
              const r = queueRecipe(me, machine.id, recipe.id, MACHINE_QUEUE_MAX);
              if (!r.error) { jobs.push({ machine: machine.id, recipe: recipe.id, n: r.n }); total += r.n; }
            }
          }
          if (!total) return { error: 'not_enough_items' };
          return { queued: total, jobs };
        });
        if (run.error) return reply.code(run.error === 'idempotency_conflict' ? 409 : 400).send({ error: run.error });
        if (!run.replay) logEvent(`🏭 ${me.name} xếp một lượt ${run.outcome.queued} mẻ vào ${new Set(run.outcome.jobs.map((j) => j.machine)).size} máy`);
        return { me: fresh(me.user_id), ...run.outcome };
      });

      // Lấy một món (recipeId) hoặc mọi món đã chín của máy (recipeId bỏ trống).
      // Thu các job đã chín (danh sách dòng machine_jobs) — cộng dồn vào got/collected.
      function collectJobs(me, jobs, now, got, counter) {
        db.transaction(() => {
          for (const cur of jobs) {
            const machine = MACHINES[cur.kind];
            const machineId = cur.kind;
            const recipe = machine?.recipes[cur.recipe];
            if (!recipe) { db.prepare('DELETE FROM machine_jobs WHERE owner_id = ? AND kind = ? AND recipe = ?').run(me.user_id, machineId, cur.recipe); continue; }
            const cycle = machineTime(me, scaleMs(recipe.ms, config.fast), machineId);
            const total = cur.queue_count || 1;
            const done = Math.min(total, 1 + Math.floor((now - cur.ready_at) / cycle));
            for (const [item, qty] of Object.entries(recipe.out)) {
              const q = Math.max(0, qty * done - (cur.poached ? 1 : 0));
              invAdd(me.user_id, item, q);
              got[item] = (got[item] || 0) + q;
            }
            grant(me.user_id, { xp: recipe.exp * done });
            if (done >= total) {
              db.prepare('DELETE FROM machine_jobs WHERE owner_id = ? AND kind = ? AND recipe = ?').run(me.user_id, machineId, cur.recipe);
            } else {
              db.prepare('UPDATE machine_jobs SET ready_at = ?, queue_count = ?, poached = 0 WHERE owner_id = ? AND kind = ? AND recipe = ?')
                .run(cur.ready_at + done * cycle, total - done, me.user_id, machineId, cur.recipe);
            }
            counter.n += done;
          }
          if (counter.n) { bumpQuest(me.user_id, 'process', counter.n); bumpFest(me.user_id, 'process', counter.n); }
        })();
      }
      async function machineCollect(request, reply, machineId, recipeId, route = 'machine-collect') {
        const machine = Object.hasOwn(MACHINES, machineId) ? MACHINES[machineId] : null;
        const me = request.farmer;
        if (!machine) return reply.code(400).send({ error: 'bad_request' });
        const collect = runJournaledMutation(request, route, () => {
          const me = getFarmer.get(request.farmer.user_id);
          const now = Date.now();
          const jobs = recipeId
            ? db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND kind = ? AND recipe = ?').all(me.user_id, machineId, recipeId)
            : db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND kind = ? AND ready_at <= ?').all(me.user_id, machineId, now);
          if (!jobs.length) return { error: recipeId ? 'mill_empty' : 'not_ready' };
          if (recipeId && now < jobs[0].ready_at) return { error: 'not_ready' };
          const got = {}; const counter = { n: 0 };
          collectJobs(me, jobs, now, got, counter);
          return { product: Object.keys(got)[0], items: got, collected: counter.n };
        });
        if (collect.error) return reply.code(collect.error === 'idempotency_conflict' ? 409 : 400).send({ error: collect.error });
        return { me: fresh(me.user_id), ...collect.outcome };
      }
      // Thu hết: mọi job đã chín ở mọi máy.
      api.post('/machine-collect-all', async (request, reply) => {
        const me = request.farmer;
        const collect = runJournaledMutation(request, 'machine-collect-all', () => {
          const me = getFarmer.get(request.farmer.user_id);
          const now = Date.now();
          const jobs = db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND ready_at <= ?').all(me.user_id, now);
          if (!jobs.length) return { error: 'not_ready' };
          const got = {}; const counter = { n: 0 };
          collectJobs(me, jobs, now, got, counter);
          return { product: Object.keys(got)[0], items: got, collected: counter.n };
        });
        if (collect.error) return reply.code(collect.error === 'idempotency_conflict' ? 409 : 400).send({ error: collect.error });
        return { me: fresh(me.user_id), ...collect.outcome };
      });

      api.post('/machine-run', async (request, reply) => machineRun(request, reply, request.body?.machine, request.body?.recipe, request.body?.count));
      api.post('/machine-collect', async (request, reply) => machineCollect(request, reply, request.body?.machine, request.body?.recipe));
      api.post('/mill', async (request, reply) => machineRun(request, reply, 'coixay', request.body?.recipe, 1, 'mill'));
      api.post('/mill-collect', async (request, reply) => machineCollect(request, reply, 'coixay', undefined, 'mill-collect'));

      // ---- Con vật may mắn: bấm trúng ăn kim cương ----
      api.post('/critter-catch', async (request, reply) => {
        const me = request.farmer;
        const catchResult = runJournaledMutation(request, 'critter-catch', () => {
          const current = getFarmer.get(me.user_id);
          const now = Date.now();
          const at = current.critter_next_at;
          if (!at || now < at || now > at + CRITTER.windowMs + CRITTER.graceMs) return { error: 'critter_gone' };
          const gems = CRITTER.gemMin + Math.floor(Math.random() * (CRITTER.gemMax - CRITTER.gemMin + 1));
          const gapMin = scaleMs(CRITTER.minGapMs, config.fast);
          const gapMax = scaleMs(CRITTER.maxGapMs, config.fast);
          const next = now + gapMin + Math.floor(Math.random() * (gapMax - gapMin));
          grant(me.user_id, { gems });
          db.prepare('UPDATE farmers SET critter_next_at = ? WHERE user_id = ?').run(next, me.user_id);
          return { gems, kind: critterKindFor(at) };
        });
        if (catchResult.error) return reply.code(catchResult.error === 'idempotency_conflict' ? 409 : 400).send({ error: catchResult.error });
        if (!catchResult.replay) logEvent(`✨ ${me.name} tóm được ${catchResult.outcome.kind} may mắn — +${catchResult.outcome.gems} kim cương!`);
        return { me: fresh(me.user_id), ...catchResult.outcome };
      });

      // ---- Đơn hàng ----
      api.post('/order-deliver', async (request, reply) => {
        const { id } = request.body ?? {};
        const me = request.farmer;
        const delivery = runJournaledMutation(request, 'order-deliver', () => {
          const order = db.prepare('SELECT * FROM orders WHERE id = ? AND owner_id = ?').get(id, me.user_id);
          if (!order) return { error: 'no_order' };
          const items = JSON.parse(order.items_json);
          for (const [item, qty] of Object.entries(items)) {
            if (invQty(me.user_id, item) < qty) return { error: 'not_enough_items' };
          }
          for (const [item, qty] of Object.entries(items)) invTake(me.user_id, item, qty);
          const orderGold = Math.round(order.gold * (1 + 0.05 * skillRank(me, 'nguoibankheo')));
          grant(me.user_id, { gold: orderGold, xp: order.exp, stars: order.stars });
          addSold.run(orderGold, me.user_id);
          recordEconomySale('order', 'mixed_order', Object.values(items).reduce((sum, qty) => sum + qty, 0), orderGold);
          markFirstSale.run(Date.now(), me.user_id);
          db.prepare('DELETE FROM orders WHERE id = ?').run(order.id);
          db.prepare('UPDATE farmers SET next_order_at = ? WHERE user_id = ?')
            .run(Date.now() + scaleMs(ORDER_REFRESH_MS, config.fast), me.user_id);
          bumpQuest(me.user_id, 'deliver');
          bumpFest(me.user_id, 'deliver');
          return { gained: orderGold };
        });
        if (delivery.error) return reply.code(delivery.error === 'idempotency_conflict' ? 409 : 400).send({ error: delivery.error });
        if (!delivery.replay) logEvent(`🚚 ${me.name} giao một đơn hàng, nhận ${delivery.outcome.gained} vàng`);
        return { me: fresh(me.user_id), ...delivery.outcome };
      });

      api.post('/order-discard', async (request, reply) => {
        const { id } = request.body ?? {};
        const me = request.farmer;
        const discard = runJournaledMutation(request, 'order-discard', () => {
          const order = db.prepare('SELECT * FROM orders WHERE id = ? AND owner_id = ?').get(id, me.user_id);
          if (!order) return { error: 'no_order' };
          db.prepare('DELETE FROM orders WHERE id = ?').run(order.id);
          db.prepare('UPDATE farmers SET next_order_at = ? WHERE user_id = ?')
            .run(Date.now() + scaleMs(ORDER_REFRESH_MS, config.fast), me.user_id);
          return {};
        });
        if (discard.error) return reply.code(discard.error === 'idempotency_conflict' ? 409 : 400).send({ error: discard.error });
        return { me: fresh(me.user_id) };
      });

      // ---- Nhiệm vụ ngày: rương ----
      api.post('/quest-chest', async (request, reply) => {
        const me = request.farmer;
        const claim = runJournaledMutation(request, 'quest-chest', () => {
          const d = getDaily(me.user_id);
          if (d.chest_claimed) return { error: 'already_claimed' };
          const done = DAILY_QUESTS.filter((q) => (d.counters[q.id] || 0) >= q.target);
          if (done.length < DAILY_CHEST.questsRequired) return { error: 'not_enough_quests' };
          const gem = Math.random() < DAILY_CHEST.gemChance ? 1 : 0;
          // Thưởng từng nhiệm vụ đã xong + rương tổng.
          for (const q of done) grant(me.user_id, { gold: q.gold * GOLD_MULT, xp: q.exp, stars: q.stars || 0 });
          grant(me.user_id, { gold: DAILY_CHEST.gold * GOLD_MULT, xp: DAILY_CHEST.exp, gems: gem });
          db.prepare('UPDATE daily SET chest_claimed = 1 WHERE owner_id = ? AND day = ?').run(me.user_id, d.day);
          return { gem };
        });
        if (claim.error) return reply.code(claim.error === 'idempotency_conflict' ? 409 : 400).send({ error: claim.error });
        if (!claim.replay) logEvent(`🎁 ${me.name} mở rương nhiệm vụ ngày`);
        return { me: fresh(me.user_id), ...claim.outcome };
      });

      api.post('/collection-claim', async (request, reply) => {
        const { id } = request.body ?? {};
        const collection = COLLECTIONS.find((entry) => entry.id === id);
        if (!collection) return reply.code(400).send({ error: 'bad_request' });
        const me = request.farmer;
        const claim = runJournaledMutation(request, 'collection-claim', () => {
          if (db.prepare('SELECT 1 FROM collection_claims WHERE owner_id = ? AND collection_id = ?').get(me.user_id, id)) return { error: 'already_claimed' };
          const found = new Set(db.prepare('SELECT item FROM collection_discoveries WHERE owner_id = ?').all(me.user_id).map((row) => row.item));
          if (!collection.items.every((item) => found.has(item))) return { error: 'collection_incomplete' };
          grant(me.user_id, { gold: collection.gold * GOLD_MULT, gems: collection.gems });
          db.prepare('INSERT INTO collection_claims (owner_id, collection_id, claimed_at) VALUES (?, ?, ?)').run(me.user_id, id, Date.now());
          return { id, gold: collection.gold * GOLD_MULT, gems: collection.gems };
        });
        if (claim.error) return reply.code(claim.error === 'idempotency_conflict' ? 409 : 400).send({ error: claim.error });
        if (!claim.replay) logEvent(`📒 ${me.name} hoàn thành bộ sưu tập ${collection.name}`);
        return { me: fresh(me.user_id), ...claim.outcome };
      });

      // ---- Mốc sao ----
      api.post('/star-claim', async (request, reply) => {
        const me = request.farmer;
        const claim = runJournaledMutation(request, 'star-claim', () => {
          const next = STAR_MILESTONES.find(
            (m) => !db.prepare('SELECT 1 FROM star_claims WHERE owner_id = ? AND milestone = ?').get(me.user_id, m.stars),
          );
          if (!next) return { error: 'no_milestone' };
          if (me.stars < next.stars) return { error: 'not_enough_stars' };
          grant(me.user_id, { gold: (next.gold || 0) * GOLD_MULT, gems: next.gems || 0 });
          db.prepare('INSERT INTO star_claims (owner_id, milestone) VALUES (?, ?)').run(me.user_id, next.stars);
          return { claimed: next };
        });
        if (claim.error) return reply.code(claim.error === 'idempotency_conflict' ? 409 : 400).send({ error: claim.error });
        return { me: fresh(me.user_id), ...claim.outcome };
      });

      // ---- Mở rộng đất ----
      // ---- Bể hút vàng: nâng cấp nhà máy, xa xỉ phẩm, xổ số làng ----
      // ---- Cho tiền / xin tiền giữa người chơi (chuyển vàng, không tạo vàng mới) ----
      const GOLD_ASK_MAX_OPEN = 5;
      const parseAmount = (v) => { const n = v; return Number.isSafeInteger(n) && n >= 1 && n <= 1_000_000_000 ? n : 0; };
      api.post('/gold-give', async (request, reply) => {
        const { toId, amount } = request.body ?? {};
        const me = request.farmer;
        const n = parseAmount(amount);
        const to = getFarmer.get(toId);
        if (!to || to.user_id === me.user_id) return reply.code(400).send({ error: 'no_farm' });
        if (!n) return reply.code(400).send({ error: 'bad_amount' });
        const transfer = runJournaledMutation(request, 'gold-give', () => {
          if (getFarmer.get(me.user_id).gold < n) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -n });
          grant(to.user_id, { gold: n });
          return { given: n };
        });
        if (transfer.error) return reply.code(transfer.error === 'idempotency_conflict' ? 409 : 400).send({ error: transfer.error });
        if (!transfer.replay) {
          logEvent(`💝 ${me.name} tặng ${to.name} ${n.toLocaleString('vi')} vàng`);
          pushTo([to.user_id], 'Ăn trộm dzui dzẻ 😋', `💝 ${me.name} vừa tặng bạn ${n.toLocaleString('vi')} vàng!`);
        }
        return { me: fresh(me.user_id), given: n };
      });
      api.post('/gold-ask', async (request, reply) => {
        const { toId, amount, note } = request.body ?? {};
        const me = request.farmer;
        const n = parseAmount(amount);
        if (!n) return reply.code(400).send({ error: 'bad_amount' });
        const ask = runJournaledMutation(request, 'gold-ask', () => {
          const to = getFarmer.get(toId);
          if (!to || to.user_id === me.user_id) return { error: 'no_farm' };
          const open = db.prepare("SELECT COUNT(*) n FROM gold_requests WHERE from_id = ? AND status = 'open'").get(me.user_id).n;
          if (open >= GOLD_ASK_MAX_OPEN) return { error: 'too_many_requests' };
          const text = String(note || '').slice(0, 80);
          const inserted = db.prepare('INSERT INTO gold_requests (from_id, to_id, amount, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(me.user_id, to.user_id, n, text, 'open', Date.now());
          return { asked: n, requestId: Number(inserted.lastInsertRowid), toId: to.user_id, note: text };
        });
        if (ask.error) return reply.code(ask.error === 'idempotency_conflict' ? 409 : 400).send({ error: ask.error });
        if (!ask.replay) pushTo([ask.outcome.toId], 'Ăn trộm dzui dzẻ 😋', `🙏 ${me.name} xin bạn ${n.toLocaleString('vi')} vàng${ask.outcome.note ? `: “${ask.outcome.note}”` : ''} — vào Xin/Cho để trả lời.`);
        return { me: fresh(me.user_id), asked: ask.outcome.asked };
      });
      function goldRequestsView(meId) {
        const q = (sql, ...a) => db.prepare(sql).all(...a).map((r) => ({ id: r.id, fromId: r.from_id, fromName: r.from_name, toId: r.to_id, toName: r.to_name, amount: r.amount, note: r.note, status: r.status, createdAt: r.created_at, resolvedAt: r.resolved_at }));
        const base = 'SELECT g.*, f.name AS from_name, t.name AS to_name FROM gold_requests g JOIN farmers f ON f.user_id = g.from_id JOIN farmers t ON t.user_id = g.to_id';
        return {
          incoming: q(`${base} WHERE g.to_id = ? AND g.status = 'open' ORDER BY g.created_at DESC`, meId),
          outgoing: q(`${base} WHERE g.from_id = ? ORDER BY g.created_at DESC LIMIT 20`, meId),
        };
      }
      api.get('/gold-requests', async (request) => goldRequestsView(request.farmer.user_id));
      api.post('/gold-request-act', async (request, reply) => {
        const { id, action } = request.body ?? {};
        const me = request.farmer;
        const act = runJournaledMutation(request, 'gold-request-act', () => {
          const row = db.prepare('SELECT * FROM gold_requests WHERE id = ?').get(id);
          if (!row || row.status !== 'open') return { error: 'request_closed' };
          const now = Date.now();
          if (action === 'cancel') {
            if (row.from_id !== me.user_id) return { error: 'forbidden' };
            db.prepare("UPDATE gold_requests SET status = 'cancelled', resolved_at = ? WHERE id = ?").run(now, row.id);
          } else if (action === 'decline') {
            if (row.to_id !== me.user_id) return { error: 'forbidden' };
            db.prepare("UPDATE gold_requests SET status = 'declined', resolved_at = ? WHERE id = ?").run(now, row.id);
          } else if (action === 'pay') {
            if (row.to_id !== me.user_id) return { error: 'forbidden' };
            if (getFarmer.get(me.user_id).gold < row.amount) return { error: 'not_enough_gold' };
            grant(me.user_id, { gold: -row.amount });
            grant(row.from_id, { gold: row.amount });
            db.prepare("UPDATE gold_requests SET status = 'paid', resolved_at = ? WHERE id = ?").run(now, row.id);
          } else return { error: 'bad_request' };
          return { action, fromId: row.from_id, amount: row.amount, askerName: getFarmer.get(row.from_id)?.name || '?' };
        });
        if (act.error) return reply.code(act.error === 'idempotency_conflict' ? 409 : act.error === 'forbidden' ? 403 : 400).send({ error: act.error });
        if (!act.replay && act.outcome.action === 'decline') pushTo([act.outcome.fromId], 'Ăn trộm dzui dzẻ 😋', `🙅 ${me.name} chưa cho được ${act.outcome.amount.toLocaleString('vi')} vàng bạn xin.`);
        if (!act.replay && act.outcome.action === 'pay') {
          logEvent(`💝 ${me.name} cho ${act.outcome.askerName} ${act.outcome.amount.toLocaleString('vi')} vàng theo lời xin`);
          pushTo([act.outcome.fromId], 'Ăn trộm dzui dzẻ 😋', `💝 ${me.name} đã cho bạn ${act.outcome.amount.toLocaleString('vi')} vàng như bạn xin!`);
        }
        return { me: fresh(me.user_id), requests: goldRequestsView(me.user_id) };
      });

      api.post('/away-ack', async (request, reply) => {
        const acknowledged = runJournaledMutation(request, 'away-ack', () => {
          db.prepare('UPDATE farmers SET away_report_json = NULL WHERE user_id = ?').run(request.farmer.user_id);
          return { acknowledged: true };
        });
        if (acknowledged.error) return reply.code(acknowledged.error === 'idempotency_conflict' ? 409 : 400).send({ error: acknowledged.error });
        return { me: fresh(request.farmer.user_id) };
      });

      api.post('/machine-upgrade', async (request, reply) => {
        const { machine } = request.body ?? {};
        const me = request.farmer;
        if (!Object.hasOwn(MACHINES, machine)) return reply.code(400).send({ error: 'bad_request' });
        const upgrade = runJournaledMutation(request, 'machine-upgrade', () => {
          const current = getFarmer.get(me.user_id);
          if (levelFor(current.xp) < MACHINES[machine].level) return { error: 'level_too_low' };
          const lv = machineLevel(current, machine);
          if (lv >= MACHINE_UPGRADE_GOLD.length) return { error: 'max_level' };
          const cost = MACHINE_UPGRADE_GOLD[lv];
          if (current.gold < cost) return { error: 'not_enough_gold' };
          const levels = { ...machineLevels(current), [machine]: lv + 1 };
          grant(me.user_id, { gold: -cost });
          db.prepare('UPDATE farmers SET machine_levels_json = ?, sunk_gold = sunk_gold + ? WHERE user_id = ?').run(JSON.stringify(levels), cost, me.user_id);
          return { level: lv + 1 };
        });
        if (upgrade.error) return reply.code(upgrade.error === 'idempotency_conflict' ? 409 : 400).send({ error: upgrade.error });
        if (!upgrade.replay) logEvent(`⚙️ ${me.name} nâng cấp ${MACHINES[machine].name} lên cấp ${upgrade.outcome.level}`);
        return { me: fresh(me.user_id) };
      });

      api.post('/luxury-buy', async (request, reply) => {
        const { item } = request.body ?? {};
        const me = request.farmer;
        const lux = Object.hasOwn(LUXURY, item) ? LUXURY[item] : null;
        if (!lux) return reply.code(400).send({ error: 'bad_request' });
        const purchase = runJournaledMutation(request, 'luxury-buy', () => {
          if (db.prepare('SELECT 1 FROM luxury WHERE owner_id = ? AND item = ?').get(me.user_id, item)) return { error: 'already_owned' };
          if (getFarmer.get(me.user_id).gold < lux.price) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -lux.price });
          db.prepare('INSERT INTO luxury (owner_id, item, at) VALUES (?, ?, ?)').run(me.user_id, item, Date.now());
          db.prepare('UPDATE farmers SET sunk_gold = sunk_gold + ? WHERE user_id = ?').run(lux.price, me.user_id);
          if (lux.kind === 'title') db.prepare('UPDATE farmers SET title_id = ? WHERE user_id = ?').run(item, me.user_id);
          if (lux.kind === 'frame') db.prepare('UPDATE farmers SET frame_id = ? WHERE user_id = ?').run(item, me.user_id);
          return { item };
        });
        if (purchase.error) return reply.code(purchase.error === 'idempotency_conflict' ? 409 : 400).send({ error: purchase.error });
        if (!purchase.replay) {
          logEvent(`💎 ${me.name} vung ${lux.price.toLocaleString('vi')} vàng tậu ${lux.emoji} ${lux.name}!`);
          const others = db.prepare('SELECT user_id FROM farmers WHERE user_id != ?').all(me.user_id).map((r) => r.user_id);
          pushTo(others, 'Ăn trộm dzui dzẻ 😋', `💎 ${me.name} vừa vung ${lux.price.toLocaleString('vi')} vàng tậu ${lux.emoji} ${lux.name}!`);
        }
        return { me: fresh(me.user_id) };
      });

      api.post('/luxury-equip', async (request, reply) => {
        const { item, kind } = request.body ?? {};
        const me = request.farmer;
        const k = item ? LUXURY[item]?.kind : kind;
        if (!['title', 'frame'].includes(k)) return reply.code(400).send({ error: 'bad_request' });
        const equip = runJournaledMutation(request, 'luxury-equip', () => {
          if (item && !db.prepare('SELECT 1 FROM luxury WHERE owner_id = ? AND item = ?').get(me.user_id, item)) return { error: 'not_owned' };
          db.prepare(`UPDATE farmers SET ${k === 'title' ? 'title_id' : 'frame_id'} = ? WHERE user_id = ?`).run(item || '', me.user_id);
          return { item: item || '', kind: k };
        });
        if (equip.error) return reply.code(equip.error === 'idempotency_conflict' ? 409 : 400).send({ error: equip.error });
        return { me: fresh(me.user_id) };
      });

      function lotteryView(me) {
        const day = thiefDayKey();
        const tot = db.prepare('SELECT COALESCE(SUM(qty), 0) q, COUNT(*) n FROM lottery_tickets WHERE day = ?').get(day);
        const mine = db.prepare('SELECT qty FROM lottery_tickets WHERE day = ? AND owner_id = ?').get(day, me.user_id)?.qty || 0;
        const lastRow = db.prepare('SELECT * FROM lottery_draws ORDER BY at DESC LIMIT 1').get() || null;
        let last = null;
        if (lastRow) {
          let winners = [];
          try { winners = lastRow.winners_json ? JSON.parse(lastRow.winners_json) : []; } catch { winners = []; }
          if (!winners.length) winners = [{ id: lastRow.winner_id, name: lastRow.winner_name, rank: 1, gold: lastRow.pot }];
          last = { day: lastRow.day, pot: lastRow.pot, tickets: lastRow.tickets, winners };
        }
        return { ticket: LOTTERY.ticket, maxPerDay: LOTTERY.maxPerDay, base: LOTTERY.base, perTicket: LOTTERY.perTicket, shares: LOTTERY.shares, tickets: tot.q, players: tot.n, pot: tot.q > 0 ? LOTTERY.base + LOTTERY.perTicket * tot.q : LOTTERY.base, mine, last };
      }
      api.get('/lottery', async (request) => { settleThiefBoard(); return lotteryView(request.farmer); });
      api.post('/lottery-buy', async (request, reply) => {
        const me = request.farmer;
        const qty = request.body?.qty ?? 1;
        if (!Number.isSafeInteger(qty) || qty < 1 || qty > LOTTERY.maxPerDay) return reply.code(400).send({ error: 'bad_request' });
        const purchase = runJournaledMutation(request, 'lottery-buy', () => {
          const n = qty;
          const day = thiefDayKey();
          const mine = db.prepare('SELECT qty FROM lottery_tickets WHERE day = ? AND owner_id = ?').get(day, me.user_id)?.qty || 0;
          if (mine + n > LOTTERY.maxPerDay) return { error: 'lottery_max' };
          const cost = n * LOTTERY.ticket;
          if (getFarmer.get(me.user_id).gold < cost) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -cost });
          db.prepare('UPDATE farmers SET sunk_gold = sunk_gold + ? WHERE user_id = ?').run(cost, me.user_id);
          db.prepare('INSERT INTO lottery_tickets (day, owner_id, qty) VALUES (?, ?, ?) ON CONFLICT(day, owner_id) DO UPDATE SET qty = qty + excluded.qty').run(day, me.user_id, n);
          return { bought: n };
        });
        if (purchase.error) return reply.code(purchase.error === 'idempotency_conflict' ? 409 : 400).send({ error: purchase.error });
        return { me: fresh(me.user_id), lottery: lotteryView(me) };
      });

      api.post('/expand', async (request, reply) => {
        const me = request.farmer;
        const expansion = runJournaledMutation(request, 'expand', () => {
          const current = getFarmer.get(me.user_id);
          if (current.plots_count >= MAX_PLOTS) return { error: 'max_plots' };
          const exp = EXPANSIONS[(current.plots_count - START_PLOTS) / 4];
          if (levelFor(current.xp) < exp.level) return { error: 'level_too_low' };
          if (current.gold < exp.gold) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -exp.gold });
          db.prepare('UPDATE farmers SET plots_count = plots_count + 4 WHERE user_id = ?').run(me.user_id);
          return { plots: current.plots_count + 4 };
        });
        if (expansion.error) return reply.code(expansion.error === 'idempotency_conflict' ? 409 : 400).send({ error: expansion.error });
        if (!expansion.replay) logEvent(`🧱 ${me.name} mở rộng nông trại lên ${expansion.outcome.plots} ô`);
        return { me: fresh(me.user_id) };
      });

      // ---- Kim cương tăng tốc (cây hoặc cối xay) ----
      api.post('/speedup', async (request, reply) => {
        const { target, idx } = request.body ?? {};
        const me = request.farmer;
        const speedup = runJournaledMutation(request, 'speedup', () => {
          if (request.body.expectedVersion !== undefined && getFarmer.get(me.user_id).mutation_version !== request.body.expectedVersion) return { error: 'state_changed' };
          const now = Date.now();
          if (target === 'plot') {
            const plot = getPlot.get(me.user_id, idx);
            if (!plot || now >= plot.ready_at) return { error: 'not_growing' };
            const cost = speedupCost(plot.ready_at - now);
            if (getFarmer.get(me.user_id).gems < cost) return { error: 'not_enough_gems' };
            grant(me.user_id, { gems: -cost });
            db.prepare('UPDATE plots SET ready_at = ? WHERE owner_id = ? AND idx = ?').run(now, me.user_id, idx);
            return { cost };
          }
          if (target === 'mill' || target === 'machine') {
            if (target === 'machine' && !Object.hasOwn(MACHINES, request.body?.kind)) return { error: 'bad_request' };
            const mk = target === 'machine' ? request.body.kind : 'coixay';
            const rc = request.body?.recipe;
            const cur = rc
              ? db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND kind = ? AND recipe = ?').get(me.user_id, mk, rc)
              : db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND kind = ? AND ready_at > ? ORDER BY ready_at LIMIT 1').get(me.user_id, mk, now);
            if (!cur || now >= cur.ready_at) return { error: 'not_processing' };
            const cost = speedupCost(cur.ready_at - now);
            if (getFarmer.get(me.user_id).gems < cost) return { error: 'not_enough_gems' };
            grant(me.user_id, { gems: -cost });
            db.prepare('UPDATE machine_jobs SET ready_at = ? WHERE owner_id = ? AND kind = ? AND recipe = ?').run(now, me.user_id, mk, cur.recipe);
            return { cost };
          }
          return { error: 'bad_request' };
        });
        if (speedup.error) return reply.code(['idempotency_conflict', 'state_changed'].includes(speedup.error) ? 409 : 400).send({ error: speedup.error });
        return { me: fresh(me.user_id), cost: speedup.outcome.cost };
      });

      // ---- Kỹ năng ----
      api.post('/skill-learn', async (request, reply) => {
        const { id } = request.body ?? {};
        const me = request.farmer;
        const node = Object.hasOwn(SKILL_NODES, id) ? SKILL_NODES[id] : null;
        if (!node) return reply.code(400).send({ error: 'bad_request' });
        const learn = runJournaledMutation(request, 'skill-learn', () => {
          const current = getFarmer.get(me.user_id);
          if (levelFor(current.xp) < SKILLS.unlockLevel) return { error: 'level_too_low' };
          const learned = skillsOf(current);
          const rank = learned[id] || 0;
          if (rank >= SKILL_MAX_RANK) return { error: 'max_rank' };
          const cost = skillCost(node, rank + 1);
          if (skillPointsLeft(current) < cost) return { error: 'no_skill_points' };
          learned[id] = rank + 1;
          db.prepare('UPDATE farmers SET skills_json = ? WHERE user_id = ?').run(JSON.stringify(learned), me.user_id);
          return { rank: rank + 1 };
        });
        if (learn.error) return reply.code(learn.error === 'idempotency_conflict' ? 409 : 400).send({ error: learn.error });
        if (!learn.replay) logEvent(`🎓 ${me.name} nâng kỹ năng ${node.name} lên bậc ${learn.outcome.rank}`);
        return { me: fresh(me.user_id), ...learn.outcome };
      });

      api.post('/skill-respec', async (request, reply) => {
        const me = request.farmer;
        const respec = runJournaledMutation(request, 'skill-respec', () => {
          const current = getFarmer.get(me.user_id);
          const now = Date.now();
          if (now < (current.last_respec_at || 0) + SKILLS.respecCooldownMs) return { error: 'respec_cooldown' };
          if (current.gems < SKILLS.respecGems) return { error: 'not_enough_gems' };
          grant(me.user_id, { gems: -SKILLS.respecGems });
          db.prepare("UPDATE farmers SET skills_json = '{}', last_respec_at = ? WHERE user_id = ?").run(now, me.user_id);
          return { gems: SKILLS.respecGems };
        });
        if (respec.error) return reply.code(respec.error === 'idempotency_conflict' ? 409 : 400).send({ error: respec.error });
        return { me: fresh(me.user_id) };
      });

      // ---- Chó canh vườn ----
      // Gọi trước mỗi lần trộm nhà người khác. Trả về null nếu thoát; nếu bị tóm
      // thì đã trừ tiền phạt, chuyển cho chủ, ghi log — trả về reply 400.
      const ownerOnline = (owner, now = Date.now()) => now - (owner.last_seen_at || 0) < scaleMs(DOG.onlineMs, config.fast);
      const dogChance = (owner, now = Date.now()) => DOG.catchChance + (ownerOnline(owner, now) ? DOG.onlineBonus : 0);
      function dogCatch(owner, thief, { quiet = false } = {}) {
        const now = Date.now();
        if (!owner || (owner.dog_until || 0) <= now) return null;
        if (Math.random() >= dogChance(owner, now)) return null;
        const streak = thief.caught_streak || 0; // số lần bị tóm liên tiếp trước đó
        const fine = DOG.fine + DOG.fineStep * streak;
        const paid = Math.min(fine, Math.max(0, thief.gold));
        // Không đủ vàng: phần thiếu + phạt thêm thành nợ chủ vườn (lãi 5%/10 phút).
        const debt = paid < fine ? fine - paid + DOG.debtPenalty : 0;
        db.transaction(() => {
          grant(thief.user_id, { gold: -paid });
          grant(owner.user_id, { gold: paid });
          if (debt > 0) db.prepare('INSERT INTO debts (debtor_id, creditor_id, amount, at) VALUES (?, ?, ?, ?)').run(thief.user_id, owner.user_id, debt, now);
          db.prepare('UPDATE farmers SET last_caught_at = ?, caught_streak = ? WHERE user_id = ?').run(now, streak + 1, thief.user_id);
        })();
        const debtNote = debt > 0 ? ` — thiếu tiền, ghi nợ ${debt.toLocaleString('vi')} vàng (+${DOG.debtPenalty} phạt), mỗi 10 phút +${Math.round(DOG.debtInterest * 100)}% lãi, có vàng là tự trừ` : '';
        const nth = streak + 1;
        if (!quiet) {
          logEvent(`🐕 Chó nhà ${owner.name} tóm được ${thief.name}${nth > 1 ? ` (lần ${nth} liên tiếp)` : ''} — nộp phạt ${paid.toLocaleString('vi')} vàng cho chủ vườn${debtNote}`);
          pushTo([owner.user_id], 'Ăn trộm dzui dzẻ 😋', `🐕 Chó nhà bạn vừa tóm được ${thief.name} — thu ${paid.toLocaleString('vi')} vàng tiền phạt${debt > 0 ? `, còn ghi nợ ${debt.toLocaleString('vi')} (tự thu khi họ có vàng, lãi 5%/10 phút)` : ''}!`);
        }
        return { paid, nth, debt, message: `🐕 Gâu! Chó nhà ${owner.name} tóm được bạn — nộp phạt ${paid.toLocaleString('vi')} vàng${nth > 1 ? ` (bị tóm ${nth} lần liên tiếp)` : ''}${debtNote}. Trộm trót lọt một lần là phạt về lại ${DOG.fine}.` };
      }
      function notifyDogCatch(ownerId, ownerName, thief, caught) {
        const debtNote = caught.debt > 0 ? ` — thiếu tiền, ghi nợ ${caught.debt.toLocaleString('vi')} vàng (+${DOG.debtPenalty} phạt), mỗi 10 phút +${Math.round(DOG.debtInterest * 100)}% lãi, có vàng là tự trừ` : '';
        logEvent(`🐕 Chó nhà ${ownerName} tóm được ${thief.name}${caught.nth > 1 ? ` (lần ${caught.nth} liên tiếp)` : ''} — nộp phạt ${caught.paid.toLocaleString('vi')} vàng cho chủ vườn${debtNote}`);
        pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `🐕 Chó nhà bạn vừa tóm được ${thief.name} — thu ${caught.paid.toLocaleString('vi')} vàng tiền phạt${caught.debt > 0 ? `, còn ghi nợ ${caught.debt.toLocaleString('vi')} (tự thu khi họ có vàng, lãi 5%/10 phút)` : ''}!`);
      }
      // Trộm trót lọt: chuỗi bị tóm về 0.
      const thiefEscaped = db.prepare('UPDATE farmers SET caught_streak = 0 WHERE user_id = ? AND caught_streak > 0');
      // Hái ké một ô (đã kiểm tra chín/lượt/chó): khách +POACH_YIELD, ô +1 lượt bị hái.
      function poachPlot(me, owner, plot) {
        const crop0 = plot.tree ? TREES[plot.crop] : CROPS[plot.crop];
        const crop = crop0?.risky ? CROPS[disguiseFor(owner, plot.idx, plot.planted_at)] : crop0; // cần sa nguỵ trang: kẻ trộm chỉ lấy được cây giả
        db.transaction(() => {
          markAction.run(owner.user_id, plot.idx, plot.planted_at, me.user_id, 'poach', Date.now());
          db.prepare('UPDATE plots SET poached = poached + 1 WHERE owner_id = ? AND idx = ?').run(owner.user_id, plot.idx);
          invAdd(me.user_id, crop.id, POACH_YIELD);
          recordTheft(owner.user_id, me.user_id, crop.id, POACH_YIELD);
          grant(me.user_id, { xp: POACH_EXP * POACH_YIELD });
          bumpPoached(me.user_id, POACH_YIELD);
          thiefEscaped.run(me.user_id);
        })();
        return crop;
      }

      api.post('/dog-hire', async (request, reply) => {
        const me = request.farmer;
        const hours = request.body?.hours;
        if (!DOG.hoursOptions.includes(hours)) return reply.code(400).send({ error: 'bad_request' });
        const cost = DOG.pricePerHour * hours;
        const hire = runJournaledMutation(request, 'dog-hire', () => {
          const current = getFarmer.get(me.user_id);
          if (current.gold < cost) return { error: 'not_enough_gold' };
          const now = Date.now();
          const until = Math.max(now, current.dog_until || 0) + scaleMs(hours * 60 * 60 * 1000, config.fast);
          grant(me.user_id, { gold: -cost });
          db.prepare('UPDATE farmers SET dog_until = ? WHERE user_id = ?').run(until, me.user_id);
          return { until };
        });
        if (hire.error) return reply.code(hire.error === 'idempotency_conflict' ? 409 : 400).send({ error: hire.error });
        if (!hire.replay) logEvent(`🐕 ${me.name} thuê chó canh vườn ${hours} giờ`);
        return { me: fresh(me.user_id) };
      });

      // ---- Cướp chuồng / cướp máy (chủ chưa thu kịp) ----
      // Giới hạn thiệt hại: mỗi nhà mỗi giờ chỉ mất tối đa 1 sản phẩm chuồng
      // + 1 mẻ máy, bất kể bao nhiêu kẻ trộm ghé.
      const lootGuardAt = (ownerId, kind) => {
        const r = db.prepare('SELECT at FROM poach_guard WHERE owner_id = ? AND kind = ?').get(ownerId, kind);
        return r ? r.at + scaleMs(POACH_LOOT_COOLDOWN_MS, config.fast) : 0;
      };
      const markLootGuard = db.prepare(`INSERT INTO poach_guard (owner_id, kind, at) VALUES (?, ?, ?)
        ON CONFLICT(owner_id, kind) DO UPDATE SET at = excluded.at`);

      function poachLoot(request, ownerId, kind) {
        return runJournaledMutation(request, `poach-${kind}`, () => {
          const me = getFarmer.get(request.farmer.user_id);
          if (ownerId === me.user_id) return { error: 'own_farm' };
          const owner = getFarmer.get(ownerId);
          if (!owner) return { error: 'no_farm' };
          const now = Date.now();
          if (now < lootGuardAt(ownerId, kind)) return { error: 'poach_cooldown' };
          const row = kind === 'animal'
            ? db.prepare('SELECT * FROM animals WHERE owner_id = ? AND ready_at IS NOT NULL AND ready_at <= ? ORDER BY ready_at LIMIT 1').get(ownerId, now)
            : db.prepare('SELECT * FROM machine_jobs WHERE owner_id = ? AND ready_at <= ? AND poached = 0 ORDER BY ready_at LIMIT 1').get(ownerId, now);
          if (!row || (kind === 'machine' && !MACHINES[row.kind]?.recipes[row.recipe])) return { error: 'nothing_to_poach' };
          const caught = dogCatch(owner, me, { quiet: true });
          if (caught) return { caught, ownerName: owner.name };
          const product = kind === 'animal' ? ANIMALS[row.kind].product : Object.keys(MACHINES[row.kind].recipes[row.recipe].out)[0];
          const got = 2 + Math.round(Math.random());
          invAdd(me.user_id, product, got);
          recordTheft(owner.user_id, me.user_id, product, got);
          grant(me.user_id, { xp: POACH_EXP * got });
          if (kind === 'animal') db.prepare('UPDATE animals SET ready_at = NULL WHERE id = ?').run(row.id);
          else db.prepare('UPDATE machine_jobs SET poached = 1 WHERE owner_id = ? AND kind = ? AND recipe = ?').run(ownerId, row.kind, row.recipe);
          markLootGuard.run(ownerId, kind, now);
          bumpPoached(me.user_id, got);
          thiefEscaped.run(me.user_id);
          return { got, product, machine: row.kind, ownerName: owner.name };
        });
      }

      function poachLootReply(request, reply, ownerId, kind) {
        const result = poachLoot(request, ownerId, kind);
        if (result.error) return reply.code(result.error === 'idempotency_conflict' ? 409 : 400).send({ error: result.error });
        const { caught, got, product, machine, ownerName } = result.outcome;
        const me = request.farmer;
        if (caught) {
          if (!result.replay) notifyDogCatch(ownerId, ownerName, me, caught);
          return reply.code(400).send({ error: 'caught_by_dog', fine: caught.paid, streak: caught.nth, message: caught.message });
        }
        if (!result.replay) {
          const info = itemInfo(product);
          if (kind === 'animal') {
            logEvent(`😋 ${me.name} cuỗm ${got} ${info.name} ${info.emoji} trong chuồng nhà ${ownerName}`);
            pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `😋 ${me.name} vừa cuỗm ${info.name} ${info.emoji} trong chuồng nhà bạn — thu hoạch nhanh kẻo mất!`);
          } else {
            logEvent(`😋 ${me.name} cuỗm ${got} ${info.name} ${info.emoji} từ ${MACHINES[machine].name} nhà ${ownerName}`);
            pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `😋 ${me.name} vừa cuỗm ${info.name} ${info.emoji} từ máy nhà bạn — thu vào kho kẻo mất!`);
          }
        }
        return { ...visitPayload(request, ownerId), got };
      }

      api.post('/poach-animal', async (request, reply) => {
        return poachLootReply(request, reply, request.body?.ownerId, 'animal');
      });

      api.post('/poach-machine', async (request, reply) => {
        return poachLootReply(request, reply, request.body?.ownerId, 'machine');
      });

      // ---- Cây ăn quả ----
      // Trồng giúp: khách bỏ tiền hạt của mình gieo kín ô trống nhà bạn,
      // cây thuộc về chủ vườn; khách nhận EXP.
      api.post('/plant-help', async (request, reply) => {
        const { ownerId } = request.body ?? {};
        const me = request.farmer;
        const plant = runJournaledMutation(request, 'plant-help', () => {
          if (ownerId === me.user_id) return { error: 'own_farm' };
          const owner = getFarmer.get(ownerId);
          if (!owner) return { error: 'no_farm' };
          const occupied = new Set(db.prepare('SELECT idx FROM plots WHERE owner_id = ?').all(ownerId).map((r) => r.idx));
          const empty = [];
          for (let i = 0; i < owner.plots_count; i += 1) if (!occupied.has(i)) empty.push(i);
          if (!empty.length) return { error: 'no_empty_plot' };
          const pool = Object.values(CROPS).filter((c) => !c.risky && c.level <= levelFor(owner.xp));
          let gold = getFarmer.get(me.user_id).gold;
          const plan = [];
          for (const i of empty) {
            const c = pool[Math.floor(Math.random() * pool.length)];
            if (gold < c.seed) continue;
            gold -= c.seed;
            plan.push({ idx: i, crop: c });
          }
          if (!plan.length) return { error: 'not_enough_gold' };
          const now = Date.now();
          const cost = plan.reduce((a, x) => a + x.crop.seed, 0);
          const ins = db.prepare('INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, watered) VALUES (?, ?, ?, ?, ?, 0)');
          for (const x of plan) ins.run(ownerId, x.idx, x.crop.id, now, now + cropTime(owner, scaleMs(x.crop.growMs, config.fast)));
          grant(me.user_id, { gold: -cost, xp: PLANT_HELP_EXP * plan.length });
          return { helped: plan.length, cost, ownerName: owner.name };
        });
        if (plant.error) return reply.code(plant.error === 'idempotency_conflict' ? 409 : 400).send({ error: plant.error });
        if (!plant.replay) {
          logEvent(`🌱 ${me.name} trồng giúp ${plant.outcome.helped} ô nhà ${plant.outcome.ownerName}`);
          pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `🌱 ${me.name} vừa trồng giúp bạn ${plant.outcome.helped} ô đó!`);
        }
        return { ...visitPayload(request, ownerId), helped: plant.outcome.helped, cost: plant.outcome.cost };
      });

      api.post('/plant-tree', async (request, reply) => {
        const { idx, tree: treeId } = request.body ?? {};
        const me = request.farmer;
        const planted = runJournaledMutation(request, 'plant-tree', () => {
          const tree = Object.hasOwn(TREES, treeId) ? TREES[treeId] : null;
          const current = getFarmer.get(me.user_id);
          if (current.tax_owed > 0) return { error: 'tax_due' };
          if (!tree || !Number.isInteger(idx) || idx < 0 || idx >= current.plots_count) return { error: 'bad_request' };
          if (levelFor(current.xp) < tree.level) return { error: 'level_too_low' };
          if (current.gold < tree.price) return { error: 'not_enough_gold' };
          if (getPlot.get(me.user_id, idx)) return { error: 'plot_busy' };
          const now = Date.now();
          grant(me.user_id, { gold: -tree.price });
          db.prepare('INSERT INTO plots (owner_id, idx, crop, planted_at, ready_at, tree, tree_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
            .run(me.user_id, idx, tree.id, now, now + cropTime(current, scaleMs(tree.growMs, config.fast)), now);
          return { treeId };
        });
        if (planted.error) return reply.code(planted.error === 'idempotency_conflict' ? 409 : 400).send({ error: planted.error });
        if (!planted.replay) {
          const tree = TREES[planted.outcome.treeId];
          logEvent(`${tree.emoji} ${me.name} trồng một cây ${tree.name}`);
        }
        return { me: fresh(me.user_id) };
      });

      api.post('/remove-tree', async (request, reply) => {
        const { idx } = request.body ?? {};
        const me = request.farmer;
        const removed = runJournaledMutation(request, 'remove-tree', () => {
          if (request.body.expectedVersion !== undefined && getFarmer.get(me.user_id).mutation_version !== request.body.expectedVersion) return { error: 'state_changed' };
          const plot = getPlot.get(me.user_id, idx);
          if (!plot || !plot.tree) return { error: 'no_plot' };
          db.prepare('DELETE FROM plots WHERE owner_id = ? AND idx = ?').run(me.user_id, idx);
          return { idx };
        });
        if (removed.error) return reply.code(['idempotency_conflict', 'state_changed'].includes(removed.error) ? 409 : 400).send({ error: removed.error });
        return { me: fresh(me.user_id) };
      });

      // ---- Hồ câu cá ----
      api.post('/fish', async (request, reply) => {
        const me = request.farmer;
        const cast = runJournaledMutation(request, 'fish', () => {
          const current = getFarmer.get(me.user_id);
          if (levelFor(current.xp) < FISHING.level) return { error: 'level_too_low' };
          const now = Date.now();
          const cur = currentEnergy(current, now);
          if (cur < FISHING.energyCost) return { error: 'not_enough_energy' };
          const caught = [];
          let exp = 0;
          for (let i = 0; i < POND_LEVELS[current.pond_level - 1]; i += 1) {
            const id = rollFish(Math.random);
            caught.push(id);
            exp += GOODS[id].expCatch;
          }
          setEnergy(me.user_id, current, cur - FISHING.energyCost, now);
          for (const id of caught) invAdd(me.user_id, id, 1);
          grant(me.user_id, { xp: exp });
          bumpQuest(me.user_id, 'fish');
          return { caught, exp };
        });
        if (cast.error) return reply.code(cast.error === 'idempotency_conflict' ? 409 : 400).send({ error: cast.error });
        if (!cast.replay) {
          for (const id of cast.outcome.caught) {
            if (id === 'cakoi' || id === 'cachep') logEvent(`🎣 ${me.name} câu được ${GOODS[id].name} ${GOODS[id].emoji}!`);
          }
        }
        return { me: fresh(me.user_id), ...cast.outcome };
      });

      // Mua kim cương bằng vàng (vàng đốt khỏi kinh tế).
      api.post('/buy-gems', async (request, reply) => {
        const me = request.farmer;
        const pack = GEM_PACKS.find((p) => p.id === request.body?.pack);
        if (!pack) return reply.code(400).send({ error: 'bad_request' });
        const purchase = runJournaledMutation(request, 'buy-gems', () => {
          if (getFarmer.get(me.user_id).gold < pack.gold) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -pack.gold, gems: pack.gems });
          db.prepare('UPDATE farmers SET sunk_gold = sunk_gold + ? WHERE user_id = ?').run(pack.gold, me.user_id);
          return { gems: pack.gems };
        });
        if (purchase.error) return reply.code(purchase.error === 'idempotency_conflict' ? 409 : 400).send({ error: purchase.error });
        return { me: fresh(me.user_id), ...purchase.outcome };
      });

      api.post('/buy-energy', async (request, reply) => {
        const me = request.farmer;
        const purchase = runJournaledMutation(request, 'buy-energy', () => {
          const current = getFarmer.get(me.user_id);
          if (current.gems < ENERGY.buyGems) return { error: 'not_enough_gems' };
          const now = Date.now();
          const cur = currentEnergy(current, now);
          if (cur >= ENERGY.buyCap) return { error: 'energy_full' };
          grant(me.user_id, { gems: -ENERGY.buyGems });
          setEnergy(me.user_id, current, Math.min(ENERGY.buyCap, cur + ENERGY.buyAmount), now);
          return { energy: Math.min(ENERGY.buyCap, cur + ENERGY.buyAmount) };
        });
        if (purchase.error) return reply.code(purchase.error === 'idempotency_conflict' ? 409 : 400).send({ error: purchase.error });
        return { me: fresh(me.user_id) };
      });

      // ---- Nâng cấp chuồng gà / ao cá ----
      async function upgradeBarn(request, reply, kind, route = 'upgrade-barn') {
        const a = Object.hasOwn(ANIMALS, kind) ? ANIMALS[kind] : null;
        const me = request.farmer;
        if (!a) return reply.code(400).send({ error: 'bad_request' });
        const upgrade = runJournaledMutation(request, route, () => {
          const current = getFarmer.get(me.user_id);
          if (levelFor(current.xp) < a.level) return { error: 'level_too_low' };
          const lv = barnLevel(current, kind);
          if (lv >= a.capacities.length) return { error: 'max_level' };
          const gold = BARN_UPGRADE_GOLD[lv - 1];
          if (current.gold < gold) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -gold });
          bumpBarnLevel(current, kind);
          return { level: lv + 1 };
        });
        if (upgrade.error) return reply.code(upgrade.error === 'idempotency_conflict' ? 409 : 400).send({ error: upgrade.error });
        if (!upgrade.replay) logEvent(`${a.emoji} ${me.name} nâng chuồng ${a.name} lên cấp ${upgrade.outcome.level}`);
        return { me: fresh(me.user_id) };
      }
      api.post('/upgrade-barn', async (request, reply) => upgradeBarn(request, reply, request.body?.kind));
      api.post('/upgrade-coop', async (request, reply) => upgradeBarn(request, reply, 'ga', 'upgrade-coop'));

      // ---- Ao nuôi: thả giống (tiêu hao) → thu hoạch cả mẻ ----
      api.post('/fish-stock', async (request, reply) => {
        const { species, qty } = request.body ?? {};
        const me = request.farmer;
        const sp = Object.hasOwn(FISH_FARM, species) ? FISH_FARM[species] : null;
        const requested = qty ?? 1;
        if (!sp || (requested !== 'max' && (!Number.isSafeInteger(requested) || requested < 1))) return reply.code(400).send({ error: 'bad_request' });
        const stock = runJournaledMutation(request, 'fish-stock', () => {
          const current = getFarmer.get(me.user_id);
          if (levelFor(current.xp) < sp.level) return { error: 'level_too_low' };
          const capacity = FISH_STOCK_BY_LEVEL[Math.min(current.pond_level, FISH_STOCK_BY_LEVEL.length) - 1];
          const used = db.prepare('SELECT COALESCE(SUM(qty), 0) s FROM fish_batches WHERE owner_id = ?').get(me.user_id).s;
          const room = capacity - used;
          if (room <= 0) return { error: 'pond_full' };
          const asked = requested === 'max' ? room : requested;
          const n = Math.min(asked, room, Math.floor(current.gold / sp.fry));
          if (n < 1) return { error: 'not_enough_gold' };
          const now = Date.now();
          grant(me.user_id, { gold: -sp.fry * n });
          db.prepare('INSERT INTO fish_batches (owner_id, species, qty, planted_at, ready_at) VALUES (?, ?, ?, ?, ?)')
            .run(me.user_id, sp.id, n, now, now + animalTime(current, scaleMs(sp.growMs, config.fast)));
          return { stocked: n, cost: sp.fry * n };
        });
        if (stock.error) return reply.code(stock.error === 'idempotency_conflict' ? 409 : 400).send({ error: stock.error });
        if (!stock.replay) logEvent(`${sp.emoji} ${me.name} thả ${stock.outcome.stocked} con ${sp.name} xuống ao`);
        return { me: fresh(me.user_id), ...stock.outcome };
      });

      api.post('/fish-harvest', async (request, reply) => {
        const me = request.farmer;
        const id = request.body?.id;
        if (id !== undefined && (!Number.isSafeInteger(id) || id < 1)) return reply.code(400).send({ error: 'bad_request' });
        const harvest = runJournaledMutation(request, 'fish-harvest', () => {
          const now = Date.now();
          const batches = id !== undefined
            ? db.prepare('SELECT * FROM fish_batches WHERE owner_id = ? AND id = ?').all(me.user_id, id)
            : db.prepare('SELECT * FROM fish_batches WHERE owner_id = ? AND ready_at <= ?').all(me.user_id, now);
          if (!batches.length || (id && now < batches[0].ready_at)) return { error: 'not_ready' };
          const items = {};
          let xp = 0;
          for (const b of batches) {
            const sp = FISH_FARM[b.species];
            if (sp) { invAdd(me.user_id, sp.product, b.qty); items[sp.product] = (items[sp.product] || 0) + b.qty; xp += sp.exp * b.qty; }
            db.prepare('DELETE FROM fish_batches WHERE id = ?').run(b.id);
          }
          grant(me.user_id, { xp });
          bumpQuest(me.user_id, 'harvest', batches.length);
          return { items, xp };
        });
        if (harvest.error) return reply.code(harvest.error === 'idempotency_conflict' ? 409 : 400).send({ error: harvest.error });
        return { me: fresh(me.user_id), ...harvest.outcome };
      });

      api.post('/upgrade-pond', async (request, reply) => {
        const me = request.farmer;
        const upgrade = runJournaledMutation(request, 'upgrade-pond', () => {
          const current = getFarmer.get(me.user_id);
          if (levelFor(current.xp) < FISHING.level) return { error: 'level_too_low' };
          if (current.pond_level >= POND_LEVELS.length) return { error: 'max_level' };
          const gold = POND_UPGRADE_GOLD[current.pond_level - 1];
          if (current.gold < gold) return { error: 'not_enough_gold' };
          grant(me.user_id, { gold: -gold });
          db.prepare('UPDATE farmers SET pond_level = pond_level + 1 WHERE user_id = ?').run(me.user_id);
          return { level: current.pond_level + 1 };
        });
        if (upgrade.error) return reply.code(upgrade.error === 'idempotency_conflict' ? 409 : 400).send({ error: upgrade.error });
        if (!upgrade.replay) logEvent(`🎣 ${me.name} nâng ao cá lên cấp ${upgrade.outcome.level}`);
        return { me: fresh(me.user_id) };
      });

      // ---- Lễ hội: nhận mốc ----
      api.post('/fest-claim', async (request, reply) => {
        const { id } = request.body ?? {};
        const me = request.farmer;
        const ms = FESTIVAL.milestones.find((x) => x.id === id);
        if (!ms) return reply.code(400).send({ error: 'bad_request' });
        const claim = runJournaledMutation(request, 'fest-claim', () => {
          const f = getFest(me.user_id);
          if (f.claims.includes(ms.id)) return { error: 'already_claimed' };
          if ((f.counters[ms.type] || 0) < ms.target) return { error: 'not_enough_progress' };
          grant(me.user_id, { gold: (ms.gold || 0) * GOLD_MULT, gems: ms.gems || 0 });
          f.claims.push(ms.id);
          db.prepare('UPDATE festival SET claims_json = ? WHERE owner_id = ? AND cycle = ?')
            .run(JSON.stringify(f.claims), me.user_id, f.cycle);
          return { claimed: ms };
        });
        if (claim.error) return reply.code(claim.error === 'idempotency_conflict' ? 409 : 400).send({ error: claim.error });
        if (!claim.replay) logEvent(`🎪 ${me.name} nhận thưởng Lễ Hội Thu Hoạch: ${ms.label}`);
        return { me: fresh(me.user_id), ...claim.outcome };
      });

      // ---- Tưới toàn bộ ruộng mình ----
      api.post('/water-all', async (request, reply) => {
        const me = request.farmer;
        const water = runJournaledMutation(request, 'water-all', () => {
          const now = Date.now();
          const dry = db.prepare('SELECT * FROM plots WHERE owner_id = ? AND watered = 0 AND ready_at > ?')
            .all(me.user_id, now);
          if (dry.length === 0) return { error: 'nothing_to_water' };
          const upd = db.prepare('UPDATE plots SET watered = 1 WHERE owner_id = ? AND idx = ?');
          for (const plot of dry) {
            upd.run(me.user_id, plot.idx);
            markAction.run(me.user_id, plot.idx, plot.planted_at, me.user_id, 'water', now);
          }
          return { watered: dry.length };
        });
        if (water.error) return reply.code(water.error === 'idempotency_conflict' ? 409 : 400).send({ error: water.error });
        return { me: fresh(me.user_id), ...water.outcome };
      });

      // ---- Thăm ruộng ----
      function visitPayload(request, ownerId) {
        const v = visitPayloadBase(request, ownerId);
        if (v && v.farm) v.farm.luxury = luxuryView(getFarmer.get(ownerId));
        return v;
      }
      function visitPayloadBase(request, ownerId) {
        const owner = getFarmer.get(ownerId);
        const li = levelInfo(owner.xp);
        const plots = plotViews(ownerId, owner.plots_count);
        for (const p of plots) if (p.crop && CROPS[p.crop]?.risky) p.crop = disguiseFor(owner, p.idx, p.plantedAt); // người ngoài thấy như cây khác
        const myActs = {};
        const now2 = Date.now();
        const inspectedCount = db.prepare("SELECT COUNT(*) n FROM plot_actions WHERE owner_id = ? AND helper_id = ? AND action = 'inspect' AND at > ?")
          .get(ownerId, request.farmer.user_id, now2 - 24 * 60 * 60 * 1000).n;
        const inspection = { left: Math.max(0, CANSA.inspectPerDay - inspectedCount), limit: CANSA.inspectPerDay, fee: CANSA.inspectFee };
        const again = scaleMs(POACH_AGAIN_MS, config.fast);
        for (const p of plots) {
          if (!p.crop) continue;
          const lastWater = lastAction.get(ownerId, p.idx, p.plantedAt, request.farmer.user_id, 'water');
          const inspected = !!lastAction.get(ownerId, p.idx, p.plantedAt, request.farmer.user_id, 'inspect');
          myActs[p.idx] = {
            inspected,
            canInspect: !p.tree && !inspected && inspection.left > 0,
            watered: p.watered || !!lastWater,
            canWater: !p.ready && (!lastWater || now2 - lastWater.at >= scaleMs(WATER_HELP_COOLDOWN_MS, config.fast)),
            poached: p.poached,
            canPoach: p.ready && (p.tree ? (p.poachedN || 0) < (p.fruits || 0) : !lastAction.get(ownerId, p.idx, p.plantedAt, request.farmer.user_id, 'poach')),
            poachLeft: p.ready ? (p.tree ? Math.max(0, (p.fruits || 0) - (p.poachedN || 0)) : (lastAction.get(ownerId, p.idx, p.plantedAt, request.farmer.user_id, 'poach') ? 0 : 1)) : 0,
          };
        }
        const loot = {
          animalPoachAt: lootGuardAt(ownerId, 'animal'),
          machinePoachAt: lootGuardAt(ownerId, 'machine'),
          emptyPlots: owner.plots_count - db.prepare('SELECT COUNT(*) c FROM plots WHERE owner_id = ?').get(ownerId).c,
          animalsReady: db.prepare('SELECT COUNT(*) c FROM animals WHERE owner_id = ? AND ready_at IS NOT NULL AND ready_at <= ?').get(ownerId, now2).c,
          machinesReady: db.prepare('SELECT COUNT(*) c FROM machine_jobs WHERE owner_id = ? AND ready_at <= ? AND poached = 0').get(ownerId, now2).c,
        };
        return {
          farm: { id: owner.user_id, name: owner.name, level: li.level, stars: owner.stars, plotsCount: owner.plots_count, plots, loot, herd: db.prepare('SELECT kind, COUNT(*) count FROM animals WHERE owner_id = ? GROUP BY kind ORDER BY kind').all(ownerId), dogUntil: owner.dog_until || 0, online: ownerOnline(owner), dogChance: Math.round(dogChance(owner) * 100) },
          myActs,
          inspection,
          me: fresh(request.farmer.user_id),
        };
      }

      api.get('/farm/:id', async (request, reply) => {
        const ownerId = Number(request.params.id);
        if (!getFarmer.get(ownerId)) return reply.code(404).send({ error: 'no_farm' });
        if (ownerId !== request.farmer.user_id) {
          if (!visits.has(ownerId)) {
            if (visits.size >= ME_CACHE_MAX) visits.delete(visits.keys().next().value);
            visits.set(ownerId, new Map());
          }
          visits.get(ownerId).set(request.farmer.user_id, { id: request.farmer.user_id, name: request.farmer.name, at: clockNow() });
        }
        return visitPayload(request, ownerId);
      });

      // Avatar từ Chat
      api.get('/avatar/:id', async (request, reply) => {
        const uid = Number(request.params.id);
        if (!Number.isInteger(uid)) return reply.code(400).send({ error: 'invalid_id' });
        let res;
        try {
          res = await chatFetch(`/api/users/${uid}/avatar`, { headers: { cookie: request.headers.cookie } });
        } catch (err) {
          request.log.warn({ err, uid }, 'chat avatar unreachable');
          return reply.code(502).send({ error: 'chat_unavailable' });
        }
        if (!res.ok) return reply.code(res.status).send();
        reply.header('content-type', res.headers.get('content-type') || 'application/octet-stream');
        reply.header('cache-control', 'private, max-age=86400');
        return reply.send(Buffer.from(await res.arrayBuffer()));
      });
    },
    { prefix: '/farm/api' },
  );

  // ---- Static + cache-bust (giữ nguyên bài v1) ----------------------------
  // Client 3D: mọi file phẳng trong public/3d tính vào phiên bản, đổi file là tab đang mở tự tải lại.
  const view3dDir = join(PUBLIC_DIR, '3d');
  const view3dFiles = existsSync(view3dDir) ? readdirSync(view3dDir).filter((f) => /.(js|css|html)$/.test(f)).sort() : [];
  const assetHash = createHash('sha256')
    .update(readFileSync(join(PUBLIC_DIR, 'index.html')))
    .update(Buffer.concat(view3dFiles.map((f) => readFileSync(join(view3dDir, f)))))
    .update(readFileSync(join(PUBLIC_DIR, 'app.js')))
    .update(readFileSync(join(PUBLIC_DIR, 'audio.js')))
    .update(readFileSync(join(PUBLIC_DIR, 'style.css')))
    .digest('hex')
    .slice(0, 12);
  const BOOT_VERSION = config.release || process.env.APP_RELEASE || assetHash;
  // Regex thay vì chuỗi cứng: index có thể đã mang sẵn ?v=... tay (bản
  // redesign từng hardcode v=3 khiến per-boot bust chết lặng — không tái diễn).
  const INDEX_HTML = readFileSync(join(PUBLIC_DIR, 'index.html'), 'utf8')
    .replace(/href="style\.css[^"]*"/, `href="style.css?v=${BOOT_VERSION}"`)
    .replace(/src="audio\.js[^"]*"/, `src="audio.js?v=${BOOT_VERSION}"`)
    .replace(/src="app\.js[^"]*"/, `src="app.js?v=${BOOT_VERSION}"`);

  const INDEX_3D_HTML = view3dFiles.includes('index.html')
    ? readFileSync(join(view3dDir, 'index.html'), 'utf8').replaceAll('__BOOT__', BOOT_VERSION)
    : null;

  app.register(compressPlugin);
  app.register(staticPlugin, { root: PUBLIC_DIR, prefix: '/farm/', index: false });
  // three.js phục vụ từ chính gói npm đã ghim phiên bản, không qua CDN (CSP chỉ cho 'self').
  app.register(staticPlugin, { root: THREE_DIR, prefix: `/farm/vendor/${THREE_VERSION}/`, index: false, decorateReply: false });

  app.addHook('onSend', async (request, reply, payload) => {
    const url = request.raw.url || '';
    // Mọi phản hồi API mang phiên bản boot — client lệch bản là tự tải lại
    // ngay ở thao tác kế tiếp, kể cả khi tab đang ẩn không chạy vòng refresh.
    if (url.startsWith('/farm/api/')) {
      reply.header('x-farm-boot', BOOT_VERSION);
      reply.header('x-request-id', request.id);
    }
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'SAMEORIGIN');
    reply.header('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'");
    const isAsset =
      url.startsWith('/farm/') && !url.startsWith('/farm/api/') && url.split('?')[0] !== '/farm/' && !url.startsWith('/farm/index.html');
    if (isAsset) {
      // three.js: phiên bản nằm trong đường dẫn nên cache bất biến, tải một lần cho cả những lần mở sau
      reply.header('cache-control', url.includes('?v=') || url.startsWith('/farm/vendor/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    }
    return payload;
  });

  const serveIndex = async (request, reply) => {
    const want = request.query?.view === '2d' || request.query?.view === '3d' ? request.query.view : (config.defaultView === '2d' ? '2d' : '3d');
    const html = want === '3d' && INDEX_3D_HTML ? INDEX_3D_HTML : INDEX_HTML;
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(html);
  };
  app.get('/farm/', serveIndex);
  app.get('/farm/index.html', serveIndex);
  app.get('/farm', async (request, reply) => reply.redirect('/farm/'));
  app.get('/', async (request, reply) => reply.redirect('/farm/'));
  app.get('/healthz', async () => ({ ok: true }));
  function authorizeInternal(request, reply) {
    const supplied = request.headers['x-farm-secret'];
    if (!config.internalSecret || typeof supplied !== 'string') {
      reply.code(404).send({ error: 'not_found' });
      return false;
    }
    const expected = Buffer.from(config.internalSecret);
    const actual = Buffer.from(supplied);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      reply.code(403).send({ error: 'forbidden' });
      return false;
    }
    return true;
  }
  app.get('/internal/farm/metrics', async (request, reply) => {
    if (!authorizeInternal(request, reply)) return reply;
    return {
      startedAt,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      ...apiMetrics,
      latencyMs: { ...apiMetrics.latencyMs },
    };
  });
  const funnelTotals = db.prepare(`SELECT COUNT(*) players,
    COALESCE(SUM(first_plant_at > 0), 0) firstPlant,
    COALESCE(SUM(first_harvest_at > 0), 0) firstHarvest,
    COALESCE(SUM(first_sale_at > 0), 0) firstSale
    FROM farmers WHERE funnel_enrolled_at BETWEEN ? AND ?`);
  const funnelTenMinutes = db.prepare(`SELECT COUNT(*) eligible,
    COALESCE(SUM(first_plant_at BETWEEN funnel_enrolled_at AND funnel_enrolled_at + 600000), 0) planted,
    COALESCE(SUM(first_harvest_at BETWEEN funnel_enrolled_at AND funnel_enrolled_at + 600000), 0) harvested,
    COALESCE(SUM(first_sale_at BETWEEN funnel_enrolled_at AND funnel_enrolled_at + 600000), 0) sold
    FROM farmers WHERE funnel_enrolled_at BETWEEN ? AND ?`);
  const funnelDayTwo = db.prepare(`SELECT COUNT(*) eligible,
    COALESCE(SUM(day2_return_at > 0), 0) returned
    FROM farmers WHERE funnel_enrolled_at BETWEEN ? AND ?`);
  app.get('/internal/farm/funnel', async (request, reply) => {
    if (!authorizeInternal(request, reply)) return reply;
    const now = clockNow();
    const from = now - 30 * FUNNEL_DAY_MS;
    return {
      sampledAt: now,
      windowDays: 30,
      players: funnelTotals.get(from, now),
      firstTenMinutes: funnelTenMinutes.get(from, now - 600_000),
      dayTwo: funnelDayTwo.get(from, now - 2 * FUNNEL_DAY_MS),
    };
  });
  const economySales = db.prepare(`SELECT day, channel, category, transactions, units, gold
    FROM economy_sales WHERE day BETWEEN ? AND ? ORDER BY day, channel, category`);
  app.get('/internal/farm/economy', async (request, reply) => {
    if (!authorizeInternal(request, reply)) return reply;
    const now = clockNow();
    const day = (at) => new Date(at).toISOString().slice(0, 10);
    return { sampledAt: now, windowDays: 30,
      rows: economySales.all(day(now - 29 * FUNNEL_DAY_MS), day(now)) };
  });

  return app;
}
