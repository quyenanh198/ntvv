// A farmer's own plots: sowing, watering, harvesting, fruit trees, more land.
import {
  CANSA, CROPS, EXPANSIONS, HARVEST_YIELD, MAX_PLOTS, START_PLOTS, TREES, WATER_FRESH_EXP, levelFor,
  scaleMs,
} from '../game.js';
import { plotsOf } from './store.js';

export function fieldRoutes(api, {
  runJournaledMutation, getFarmer, getPlot, grant, skillRank, db, farmOf, cropTime, config, markFirstPlant,
  bumpQuest, fresh, logEvent, treeSettle, treeFell, markFirstHarvest, invAdd, bumpFest,
}) {
  const plantOn = (ownerId, plot) => { farmOf(ownerId).plots[plot.idx] = plot; };
  function emptyPlots(farmer) {
    const { plots } = farmOf(farmer.user_id);
    return Array.from({ length: farmer.plots_count }, (_, idx) => idx).filter((idx) => !plots[idx]);
  }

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
      if (getPlot(me.user_id, idx)) return { error: 'plot_busy' };
      const now = Date.now();
      grant(me.user_id, { gold: -crop.seed, xp: crop.expSow });
      const watered = Math.random() < 0.05 * skillRank(me, 'datmaumo') ? 1 : 0;
      plantOn(me.user_id, { idx, crop: crop.id, planted_at: now, ready_at: now + cropTime(me, scaleMs(crop.growMs, config.fast)), watered });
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
      const empty = emptyPlots(me);
      if (tree) {
      // Cây ăn quả trồng kín ô trống: mỗi cây giá price, chiếm ô lâu dài.
        const n = Math.min(empty.length, Math.floor(me.gold / tree.price));
        if (n === 0) return { error: empty.length === 0 ? 'no_empty_plot' : 'not_enough_gold' };
        const now = Date.now();
        const readyAt = now + cropTime(me, scaleMs(tree.growMs, config.fast));
        grant(me.user_id, { gold: -tree.price * n });
        for (const idx of empty.slice(0, n)) plantOn(me.user_id, { idx, crop: tree.id, planted_at: now, ready_at: readyAt, tree: 1, tree_at: now });
        return { planted: n };
      }
      const count = Math.min(empty.length, Math.floor(me.gold / crop.seed));
      if (count === 0) return { error: empty.length === 0 ? 'no_empty_plot' : 'not_enough_gold' };
      const now = Date.now();
      const readyAt = now + cropTime(me, scaleMs(crop.growMs, config.fast));
      const luck = 0.05 * skillRank(me, 'datmaumo');
      grant(me.user_id, { gold: -crop.seed * count, xp: crop.expSow * count });
      for (const idx of empty.slice(0, count)) plantOn(me.user_id, { idx, crop: crop.id, planted_at: now, ready_at: readyAt, watered: Math.random() < luck ? 1 : 0 });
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

  // Thu nhiều ô chín một lượt. Vàng, EXP, nhiệm vụ cộng dồn rồi ghi một lần.
  // Trả về { mã cây: số vào kho }.
  function harvestPlots(me, plots) {
    const now = Date.now();
    const farm = farmOf(me.user_id);
    const got = {};
    let xp = 0;
    let gold = 0;
    for (const plot of plots) {
      if (plot.tree) {
        const tree = TREES[plot.crop];
        const st = treeSettle(me, plot, now);
        // Quả cộng dồn; hái ké 3 lần mới trừ 1 quả.
        const loss = Math.floor((plot.poached || 0) / 3);
        const fruits = Math.max(st.stock > 0 ? 1 : 0, st.stock + Math.ceil(skillRank(me, 'muaboithu') / 2) - loss);
        xp += tree.exp + (plot.watered ? WATER_FRESH_EXP : 0);
        if (fruits > 0) got[tree.id] = (got[tree.id] || 0) + fruits;
        if (st.dead) {
          // Hết tuổi thọ: vụ cuối xong là cây tàn, trả lại ô trống.
          delete farm.plots[plot.idx];
          treeFell(me, tree, ' sau vụ cuối');
        } else {
          plantOn(me.user_id, { idx: plot.idx, crop: plot.crop, planted_at: now, ready_at: plot.ready_at, tree: 1, tree_at: plot.tree_at });
        }
        continue;
      }
      const crop = CROPS[plot.crop];
      xp += crop.expHarvest + (plot.watered ? WATER_FRESH_EXP : 0);
      if (Math.random() < 0.05 * skillRank(me, 'hatgiongtk')) gold += crop.seed;
      if (crop.risky) gold += CANSA.reward; // cần sa: thu vàng thẳng, không ra hàng
      else got[crop.id] = (got[crop.id] || 0) + Math.max(1, HARVEST_YIELD - (plot.poached || 0));
      delete farm.plots[plot.idx];
    }
    markFirstHarvest.run(now, me.user_id);
    for (const [item, qty] of Object.entries(got)) {
      invAdd(me.user_id, item, qty);
      if (CROPS[item]) farm.found[item] ??= now;
    }
    grant(me.user_id, { xp, gold });
    bumpQuest(me.user_id, 'harvest', plots.length);
    bumpFest(me.user_id, 'harvest', plots.length);
    return got;
  }

  // Thu hoạch giúp: nông sản vào kho CHỦ vườn (như chủ tự thu), khách nhận công.
  const ripePlotsOf = (owner, now) => plotsOf(farmOf(owner.user_id))
    .filter((p) => (p.tree ? treeSettle(owner, p, now)?.stock > 0 : p.ready_at <= now));

  api.post('/harvest', async (request, reply) => {
    const { idx } = request.body ?? {};
    const me = request.farmer;
    const harvest = runJournaledMutation(request, 'harvest', () => {
      const plot = getPlot(me.user_id, idx);
      if (!plot) return { error: 'no_plot' };
      const ripe = plot.tree ? treeSettle(me, plot).stock > 0 : Date.now() >= plot.ready_at;
      if (!ripe) return { error: 'not_ready' };
      const before = getFarmer.get(me.user_id);
      const item = plot.crop;
      const got = harvestPlots(me, [plot]);
      const after = getFarmer.get(me.user_id);
      return { item, reward: { item, quantity: got[item] || 0,
        xp: after.xp - before.xp, gold: after.gold - before.gold } };
    });
    if (harvest.error) return reply.code(harvest.error === 'idempotency_conflict' ? 409 : 400).send({ error: harvest.error });
    return { me: fresh(me.user_id), ...harvest.outcome };
  });

  api.post('/harvest-all', async (request, reply) => {
    const me = request.farmer;
    const harvest = runJournaledMutation(request, 'harvest-all', () => {
      const ready = ripePlotsOf(me, Date.now());
      if (ready.length === 0) return { error: 'nothing_ready' };
      const before = getFarmer.get(me.user_id);
      const items = harvestPlots(me, ready);
      const after = getFarmer.get(me.user_id);
      return { harvested: ready.length, reward: { items, xp: after.xp - before.xp, gold: after.gold - before.gold } };
    });
    if (harvest.error) return reply.code(harvest.error === 'idempotency_conflict' ? 409 : 400).send({ error: harvest.error });
    if (!harvest.replay) logEvent(`🧺 ${me.name} thu hoạch ${harvest.outcome.harvested} ô một lượt`);
    return { me: fresh(me.user_id), ...harvest.outcome };
  });

  // ---- Tưới toàn bộ ruộng mình ----
  api.post('/water-all', async (request, reply) => {
    const me = request.farmer;
    const water = runJournaledMutation(request, 'water-all', () => {
      const now = Date.now();
      const dry = plotsOf(farmOf(me.user_id)).filter((plot) => !plot.watered && plot.ready_at > now);
      if (dry.length === 0) return { error: 'nothing_to_water' };
      for (const plot of dry) plot.watered = 1;
      return { watered: dry.length };
    });
    if (water.error) return reply.code(water.error === 'idempotency_conflict' ? 409 : 400).send({ error: water.error });
    return { me: fresh(me.user_id), ...water.outcome };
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
      if (getPlot(me.user_id, idx)) return { error: 'plot_busy' };
      const now = Date.now();
      grant(me.user_id, { gold: -tree.price });
      plantOn(me.user_id, { idx, crop: tree.id, planted_at: now, ready_at: now + cropTime(current, scaleMs(tree.growMs, config.fast)), tree: 1, tree_at: now });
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
      if (!getPlot(me.user_id, idx)?.tree) return { error: 'no_plot' };
      delete farmOf(me.user_id).plots[idx];
      return { idx };
    });
    if (removed.error) return reply.code(['idempotency_conflict', 'state_changed'].includes(removed.error) ? 409 : 400).send({ error: removed.error });
    return { me: fresh(me.user_id) };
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

  return { ripePlotsOf, harvestPlots, emptyPlots, plantOn };
}
