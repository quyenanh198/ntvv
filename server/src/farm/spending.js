// Where gold, gems and skill points go: titles and decorations, the lottery, speed-ups, energy, skills.
import {
  ENERGY, GEM_PACKS, LOTTERY, LUXURY, MACHINES, SKILLS, SKILL_MAX_RANK, SKILL_NODES, levelFor, skillCost,
  speedupCost, thiefDayKey,
} from '../game.js';
import { jobKey, jobsOf } from './store.js';

export function spendingRoutes(api, {
  runJournaledMutation, db, getFarmer, grant, logEvent, pushTo, fresh, settleThiefBoard, getPlot,
  currentEnergy, setEnergy, skillsOf, skillPointsLeft, farmOf,
}) {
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

  // ---- Kim cương tăng tốc (cây hoặc cối xay) ----
  api.post('/speedup', async (request, reply) => {
    const { target, idx } = request.body ?? {};
    const me = request.farmer;
    const speedup = runJournaledMutation(request, 'speedup', () => {
      if (request.body.expectedVersion !== undefined && getFarmer.get(me.user_id).mutation_version !== request.body.expectedVersion) return { error: 'state_changed' };
      const now = Date.now();
      if (target === 'plot') {
        const plot = getPlot(me.user_id, idx);
        if (!plot || now >= plot.ready_at) return { error: 'not_growing' };
        const cost = speedupCost(plot.ready_at - now);
        if (getFarmer.get(me.user_id).gems < cost) return { error: 'not_enough_gems' };
        grant(me.user_id, { gems: -cost });
        plot.ready_at = now;
        return { cost };
      }
      if (target === 'mill' || target === 'machine') {
        if (target === 'machine' && !Object.hasOwn(MACHINES, request.body?.kind)) return { error: 'bad_request' };
        const mk = target === 'machine' ? request.body.kind : 'coixay';
        const rc = request.body?.recipe;
        const cur = rc
          ? farmOf(me.user_id).jobs[jobKey(mk, rc)]
          : jobsOf(farmOf(me.user_id)).filter((job) => job.kind === mk && job.ready_at > now).sort((a, b) => a.ready_at - b.ready_at)[0];
        if (!cur || now >= cur.ready_at) return { error: 'not_processing' };
        const cost = speedupCost(cur.ready_at - now);
        if (getFarmer.get(me.user_id).gems < cost) return { error: 'not_enough_gems' };
        grant(me.user_id, { gems: -cost });
        cur.ready_at = now;
        return { cost };
      }
      return { error: 'bad_request' };
    });
    if (speedup.error) return reply.code(['idempotency_conflict', 'state_changed'].includes(speedup.error) ? 409 : 400).send({ error: speedup.error });
    return { me: fresh(me.user_id), cost: speedup.outcome.cost };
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
}
