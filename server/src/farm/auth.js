// Who is asking (Chat decides) and whether the request may change anything.
import { createHash } from 'node:crypto';
import {
  DOG, LAND_TAX_UNLOCK_LEVEL, MAX_PLOTS, START_GEMS, START_GOLD, START_PLOTS, TAX_PER_PLOT, levelFor,
  thiefDayKey, welcomeGift,
} from '../game.js';

const ME_CACHE_TTL_MS = 30_000;
const ME_CACHE_MAX = 300;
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

export function farmAuth({ config, chatFetch, db, getFarmer, clockNow, logEvent, settleDebts, touchSeen }) {
  const meCache = new Map();
  const rateBuckets = new Map();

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

  return { requireFarmer, requireSameOriginMutation, requireMutationTargets };
}
