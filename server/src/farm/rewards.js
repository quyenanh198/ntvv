// Orders, quests, collections, stars, the festival and lucky animals.
import {
  COLLECTIONS, CRITTER, DAILY_CHEST, DAILY_QUESTS, FESTIVAL, GOLD_MULT, ORDER_REFRESH_MS, STAR_MILESTONES,
  critterKindFor, scaleMs,
} from '../game.js';

export function rewardRoutes(api, {
  runJournaledMutation, getFarmer, config, grant, db, logEvent, fresh, invQty, invTake, skillRank, addSold, farmOf,
  recordEconomySale, markFirstSale, bumpQuest, bumpFest, getDaily, getFest,
}) {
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
      const { found } = farmOf(me.user_id);
      if (!collection.items.every((item) => item in found)) return { error: 'collection_incomplete' };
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
}
