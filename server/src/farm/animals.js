// Barns and the pond.
import {
  ANIMALS, BARN_UPGRADE_GOLD, FEED_ITEM, FISHING, FISH_FARM, FISH_STOCK_BY_LEVEL, GOODS, POND_LEVELS,
  POND_UPGRADE_GOLD, levelFor, rollFish, scaleMs,
} from '../game.js';

export function animalRoutes(api, {
  runJournaledMutation, getFarmer, db, barnLevel, grant, logEvent, fresh, invQty, animalTime, config,
  invTake, bumpQuest, invAdd, bumpBarnLevel, currentEnergy, setEnergy, farmOf,
}) {
  // ---- Chuồng gà ----
  // want: số con muốn mua, hoặc 'max' = mua đầy chuồng (tới hết vàng).
  async function buyAnimal(request, reply, kind, want = 1, route = 'buy-animal') {
    const a = Object.hasOwn(ANIMALS, kind) ? ANIMALS[kind] : null;
    const me = request.farmer;
    if (!a || (want !== 'max' && (!Number.isSafeInteger(want) || want < 1))) return reply.code(400).send({ error: 'bad_request' });
    const purchase = runJournaledMutation(request, route, () => {
      const me = getFarmer.get(request.farmer.user_id);
      if (levelFor(me.xp) < a.level) return { error: 'level_too_low' };
      const { animals } = farmOf(me.user_id);
      const count = animals.filter((x) => x.kind === kind).length;
      const space = a.capacities[barnLevel(me, kind) - 1] - count;
      if (space <= 0) return { error: 'coop_full' };
      if (me.gold < a.price) return { error: 'not_enough_gold' };
      const asked = want === 'max' ? space : want;
      const n = Math.min(asked, space, Math.floor(me.gold / a.price));
      grant(me.user_id, { gold: -a.price * n });
      const lastId = animals.reduce((max, x) => Math.max(max, x.id), 0);
      for (let i = 1; i <= n; i += 1) animals.push({ id: lastId + i, kind, ready_at: null });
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
      const hungry = farmOf(me.user_id).animals.filter((x) => x.kind === kind && x.ready_at == null);
      if (hungry.length === 0) return { error: 'no_hungry_animal' };
      const canFeed = Math.min(hungry.length, Math.floor(invQty(me.user_id, FEED_ITEM) / a.feedQty));
      if (canFeed === 0) return { error: 'not_enough_feed' };
      const readyAt = Date.now() + animalTime(me, scaleMs(a.produceMs, config.fast));
      invTake(me.user_id, FEED_ITEM, canFeed * a.feedQty);
      for (const animal of hungry.slice(0, canFeed)) animal.ready_at = readyAt;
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
      const now = Date.now();
      const ready = farmOf(me.user_id).animals.filter((x) => x.kind === kind && x.ready_at != null && x.ready_at <= now);
      if (ready.length === 0) return { error: 'nothing_ready' };
      for (const animal of ready) animal.ready_at = null;
      invAdd(me.user_id, a.product, ready.length);
      grant(me.user_id, { xp: a.expCollect * ready.length });
      return { collected: ready.length, product: a.product };
    });
    if (collect.error) return reply.code(collect.error === 'idempotency_conflict' ? 409 : 400).send({ error: collect.error });
    return { me: fresh(me.user_id), ...collect.outcome };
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
}
