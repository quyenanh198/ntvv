// Other people's farms: visiting, helping, stealing and the guard dog.
import {
  ANIMALS, CANSA, CROPS, DOG, GOLD_MULT, MACHINES, PLANT_HELP_EXP, POACH_EXP, POACH_LOOT_COOLDOWN_MS,
  POACH_YIELD, TREES, WATER_HELPER_EXP, WATER_HELPER_GOLD, WATER_HELP_BOOST_MS, WATER_HELP_COOLDOWN_MS,
  itemInfo, levelFor, levelInfo, scaleMs,
} from '../game.js';
import { actOn, jobsOf, markAct, plotsOf } from './store.js';

const ME_CACHE_MAX = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

export function visitingRoutes(api, {
  clockNow, config, db, farmOf, luxuryView, getFarmer, plotViews, fresh, runJournaledMutation, getPlot,
  grant, logEvent, ripePlotsOf, harvestPlots, emptyPlots, plantOn, pushTo, cropTime,
  recordTheft, invAdd, bumpPoached, treeSettle,
}) {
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

  // Cần sa nguỵ trang thành một cây khác, chọn ngẫu nhiên nhưng cố định theo ô + lứa
  // (không đổi mỗi lần xem) trong số cây chủ vườn đã mở khoá.
  function disguiseFor(owner, idx, plantedAt) {
    const lv = levelFor(owner.xp);
    const pool = Object.values(CROPS).filter((c) => !c.risky && c.level <= lv).map((c) => c.id);
    let h = (owner.user_id * 2654435761 + idx * 40503 + Math.floor((plantedAt || 0) / 1000)) >>> 0;
    h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995) >>> 0; h ^= h >>> 15;
    return pool[h % pool.length] || 'rauthom';
  }

  // ---- Chó canh vườn ----
  // Gọi trước mỗi lần trộm nhà người khác. Trả về null nếu thoát; nếu bị tóm
  // thì đã trừ tiền phạt, chuyển cho chủ, ghi log — trả về reply 400.
  const ownerOnline = (owner, now = Date.now()) => now - (owner.last_seen_at || 0) < scaleMs(DOG.onlineMs, config.fast);
  const dogChance = (owner, now = Date.now()) => DOG.catchChance + (ownerOnline(owner, now) ? DOG.onlineBonus : 0);

  // ---- Cướp chuồng / cướp máy (chủ chưa thu kịp) ----
  // Giới hạn thiệt hại: mỗi nhà mỗi giờ chỉ mất tối đa 1 sản phẩm chuồng
  // + 1 mẻ máy, bất kể bao nhiêu kẻ trộm ghé.
  const lootGuardAt = (ownerId, kind) => {
    const r = db.prepare('SELECT at FROM poach_guard WHERE owner_id = ? AND kind = ?').get(ownerId, kind);
    return r ? r.at + scaleMs(POACH_LOOT_COOLDOWN_MS, config.fast) : 0;
  };
  const markLootGuard = db.prepare(`INSERT INTO poach_guard (owner_id, kind, at) VALUES (?, ?, ?)
    ON CONFLICT(owner_id, kind) DO UPDATE SET at = excluded.at`);

  // ---- Thăm ruộng ----
  // Số lần một người khám xét vườn này trong 24 giờ qua.
  function looksBy(farm, helperId, now) {
    farm.looks = farm.looks.filter((look) => now - look.at < DAY_MS);
    return farm.looks.filter((look) => look.by === helperId).length;
  }

  const visitPayload = db.transaction((request, ownerId) => {
    const owner = getFarmer.get(ownerId);
    const farm = farmOf(ownerId);
    const helperId = request.farmer.user_id;
    const li = levelInfo(owner.xp);
    const plots = plotViews(ownerId, owner.plots_count);
    for (const p of plots) if (p.crop && CROPS[p.crop]?.risky) p.crop = disguiseFor(owner, p.idx, p.plantedAt); // người ngoài thấy như cây khác
    const myActs = {};
    const now2 = Date.now();
    const inspection = { left: Math.max(0, CANSA.inspectPerDay - looksBy(farm, helperId, now2)), limit: CANSA.inspectPerDay, fee: CANSA.inspectFee };
    for (const p of plots) {
      if (!p.crop) continue;
      const lastWater = actOn(farm.plots[p.idx], helperId, 'water');
      const inspected = !!actOn(farm.plots[p.idx], helperId, 'inspect');
      const poachedByMe = !!actOn(farm.plots[p.idx], helperId, 'poach');
      myActs[p.idx] = {
        inspected,
        canInspect: !p.tree && !inspected && inspection.left > 0,
        watered: p.watered || !!lastWater,
        canWater: !p.ready && (!lastWater || now2 - lastWater >= scaleMs(WATER_HELP_COOLDOWN_MS, config.fast)),
        poached: p.poached,
        canPoach: p.ready && (p.tree ? (p.poachedN || 0) < (p.fruits || 0) : !poachedByMe),
        poachLeft: p.ready ? (p.tree ? Math.max(0, (p.fruits || 0) - (p.poachedN || 0)) : (poachedByMe ? 0 : 1)) : 0,
      };
    }
    const loot = {
      animalPoachAt: lootGuardAt(ownerId, 'animal'),
      machinePoachAt: lootGuardAt(ownerId, 'machine'),
      emptyPlots: plots.filter((p) => !p.crop).length,
      animalsReady: farm.animals.filter((a) => a.ready_at != null && a.ready_at <= now2).length,
      machinesReady: jobsOf(farm).filter((job) => job.ready_at <= now2 && !job.poached).length,
    };
    const herd = Object.entries(Object.groupBy(farm.animals, (a) => a.kind)).map(([kind, those]) => ({ kind, count: those.length }))
      .sort((a, b) => (a.kind < b.kind ? -1 : 1));
    return {
      farm: { id: owner.user_id, name: owner.name, level: li.level, stars: owner.stars, plotsCount: owner.plots_count, plots, loot, herd, dogUntil: owner.dog_until || 0, online: ownerOnline(owner), dogChance: Math.round(dogChance(owner) * 100), luxury: luxuryView(owner) },
      myActs,
      inspection,
      me: fresh(helperId),
    };
  });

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
    // Client gọi định kỳ chỉ để báo "tôi còn ở đây", không dùng tới dữ liệu vườn.
    if (request.query.presence) return { ok: true };
    return visitPayload(request, ownerId);
  });

  function waterFor(helper, plot, now) {
    plot.watered = 1;
    plot.ready_at = Math.max(now, plot.ready_at - scaleMs(WATER_HELP_BOOST_MS, config.fast));
    markAct(plot, helper.user_id, 'water', now);
  }

  // Tưới: ruộng mình hoặc ruộng người khác (mỗi vụ 1 lần/ô/người).
  api.post('/water', async (request, reply) => {
    const { ownerId: rawOwner, idx } = request.body ?? {};
    const me = request.farmer;
    const ownerId = rawOwner ?? me.user_id;
    const water = runJournaledMutation(request, 'water', () => {
      const owner = getFarmer.get(ownerId);
      const plot = owner && getPlot(ownerId, idx);
      if (!plot) return { error: 'no_plot' };
      const now = Date.now();
      if (now >= plot.ready_at) return { error: 'already_ready' };
      if (ownerId === me.user_id) {
        if (plot.watered) return { error: 'already_watered' };
        plot.watered = 1;
        return { helped: false };
      }
      const last = actOn(plot, me.user_id, 'water');
      if (last && now - last < scaleMs(WATER_HELP_COOLDOWN_MS, config.fast)) return { error: 'water_cooldown' };
      const boostMs = Math.min(scaleMs(WATER_HELP_BOOST_MS, config.fast), plot.ready_at - now);
      waterFor(me, plot, now);
      grant(me.user_id, { gold: WATER_HELPER_GOLD * GOLD_MULT, xp: WATER_HELPER_EXP });
      return { helped: true, ownerName: owner.name, gained: WATER_HELPER_GOLD * GOLD_MULT, xp: WATER_HELPER_EXP, boostMs };
    });
    if (water.error) return reply.code(water.error === 'idempotency_conflict' ? 409 : 400).send({ error: water.error });
    if (!water.outcome.helped) return { me: fresh(me.user_id) };
    if (!water.replay) logEvent(`💧 ${me.name} tưới giúp ruộng của ${water.outcome.ownerName} — cây chín sớm ${Math.ceil(water.outcome.boostMs / 1000)} giây`);
    return { ...visitPayload(request, ownerId), gained: water.outcome.gained, xp: water.outcome.xp, boostMs: water.outcome.boostMs };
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
      const plots = plotsOf(farmOf(ownerId)).filter((p) => p.ready_at > now && !(now - actOn(p, me.user_id, 'water') < cooldown));
      if (!plots.length) return { error: 'water_cooldown' };
      for (const plot of plots) waterFor(me, plot, now);
      const gained = WATER_HELPER_GOLD * GOLD_MULT * plots.length;
      grant(me.user_id, { gold: gained, xp: WATER_HELPER_EXP * plots.length });
      return { watered: plots.length, gained, ownerName: owner.name };
    });
    if (water.error) return reply.code(water.error === 'idempotency_conflict' ? 409 : 400).send({ error: water.error });
    if (!water.replay) logEvent(`💧 ${me.name} tưới giúp ${water.outcome.watered} ô nhà ${water.outcome.ownerName} — cây chín sớm 10 phút`);
    return { ...visitPayload(request, ownerId), watered: water.outcome.watered, gained: water.outcome.gained };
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
      const got = harvestPlots(owner, plots);
      // Cây đặc biệt: chủ nhận vàng thẳng; người giúp không thấy tên thật.
      const riskyN = plots.filter((p) => CROPS[p.crop]?.risky).length;
      const riskyGold = CANSA.reward * riskyN;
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
      const empty = emptyPlots(owner);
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
      for (const { idx, crop } of plan) plantOn(ownerId, { idx, crop: crop.id, planted_at: now, ready_at: now + cropTime(owner, scaleMs(crop.growMs, config.fast)) });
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
  // Khám xét ruộng người khác: miễn phí, 5 lượt/nhà/ngày; trúng cần sa thì nhổ sạch ô đó, người khám lĩnh thưởng.
  api.post('/inspect', async (request, reply) => {
    const { ownerId, idx } = request.body ?? {};
    const me = request.farmer;
    const inspection = runJournaledMutation(request, 'inspect', () => {
      if (ownerId === me.user_id) return { error: 'own_farm' };
      const owner = getFarmer.get(ownerId);
      if (!owner) return { error: 'no_farm' };
      const farm = farmOf(ownerId);
      const plot = getPlot(ownerId, idx);
      if (!plot || !plot.crop || plot.tree) return { error: 'no_plot' };
      const now = Date.now();
      if (actOn(plot, me.user_id, 'inspect')) return { error: 'already_inspected' };
      const used = looksBy(farm, me.user_id, now);
      if (used >= CANSA.inspectPerDay) return { error: 'inspect_limit' };
      if (CANSA.inspectFee > 0 && getFarmer.get(me.user_id).gold < CANSA.inspectFee) return { error: 'not_enough_gold' };
      const found = !!CROPS[plot.crop]?.risky;
      if (CANSA.inspectFee > 0) {
        grant(me.user_id, { gold: -CANSA.inspectFee });
        db.prepare('UPDATE farmers SET sunk_gold = sunk_gold + ? WHERE user_id = ?').run(CANSA.inspectFee, me.user_id);
      }
      markAct(plot, me.user_id, 'inspect', now);
      farm.looks.push({ by: me.user_id, at: now });
      if (found) {
        delete farm.plots[plot.idx];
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
  // Một chuyến trộm: từng lần chạm trán chó tính trong bộ nhớ, cuối chuyến settle() ghi một lần.
  // meetDog() trả { paid, nth, debt } nếu bị tóm, null nếu thoát.
  function raid(owner, thief) {
    const now = Date.now();
    const guarded = (owner.dog_until || 0) > now;
    const chance = dogChance(owner, now);
    const before = thief.caught_streak || 0;
    let { gold } = thief;
    let streak = before; // số lần bị tóm liên tiếp; trộm trót lọt một lần là về 0
    let times = 0;
    let paidAll = 0;
    let debtAll = 0;
    return {
      meetDog() {
        if (!guarded || Math.random() >= chance) { streak = 0; return null; }
        const fine = DOG.fine + DOG.fineStep * streak;
        const paid = Math.min(fine, Math.max(0, gold));
        // Không đủ vàng: phần thiếu + phạt thêm thành nợ chủ vườn (lãi 5%/10 phút).
        const debt = paid < fine ? fine - paid + DOG.debtPenalty : 0;
        gold -= paid;
        streak += 1;
        times += 1;
        paidAll += paid;
        debtAll += debt;
        return { paid, nth: streak, debt };
      },
      settle() {
        if (paidAll) grant(owner.user_id, { gold: paidAll });
        if (debtAll) db.prepare('INSERT INTO debts (debtor_id, creditor_id, amount, at) VALUES (?, ?, ?, ?)').run(thief.user_id, owner.user_id, debtAll, now);
        if (times) db.prepare('UPDATE farmers SET gold = gold - ?, last_caught_at = ?, caught_streak = ? WHERE user_id = ?').run(paidAll, now, streak, thief.user_id);
        else if (streak !== before) db.prepare('UPDATE farmers SET caught_streak = ? WHERE user_id = ?').run(streak, thief.user_id);
        return { times, fines: paidAll };
      },
    };
  }
  const debtNoteOf = ({ debt }) => (debt > 0 ? ` — thiếu tiền, ghi nợ ${debt.toLocaleString('vi')} vàng (+${DOG.debtPenalty} phạt), mỗi 10 phút +${Math.round(DOG.debtInterest * 100)}% lãi, có vàng là tự trừ` : '');
  const barkAt = (ownerName, caught) => `🐕 Gâu! Chó nhà ${ownerName} tóm được bạn — nộp phạt ${caught.paid.toLocaleString('vi')} vàng${caught.nth > 1 ? ` (bị tóm ${caught.nth} lần liên tiếp)` : ''}${debtNoteOf(caught)}. Trộm trót lọt một lần là phạt về lại ${DOG.fine}.`;
  function notifyDogCatch(ownerId, ownerName, thief, caught) {
    const debtNote = debtNoteOf(caught);
    logEvent(`🐕 Chó nhà ${ownerName} tóm được ${thief.name}${caught.nth > 1 ? ` (lần ${caught.nth} liên tiếp)` : ''} — nộp phạt ${caught.paid.toLocaleString('vi')} vàng cho chủ vườn${debtNote}`);
    pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `🐕 Chó nhà bạn vừa tóm được ${thief.name} — thu ${caught.paid.toLocaleString('vi')} vàng tiền phạt${caught.debt > 0 ? `, còn ghi nợ ${caught.debt.toLocaleString('vi')} (tự thu khi họ có vàng, lãi 5%/10 phút)` : ''}!`);
  }
  // Hái ké một ô (đã kiểm tra chín/lượt/chó) `times` lần: khách +POACH_YIELD, ô +1 lượt bị hái mỗi lần.
  // Kho, EXP, bảng trộm và sổ mất trộm do receiveLoot ghi.
  function poachPlot(me, owner, plot, times = 1) {
    const crop0 = plot.tree ? TREES[plot.crop] : CROPS[plot.crop];
    const crop = crop0?.risky ? CROPS[disguiseFor(owner, plot.idx, plot.planted_at)] : crop0; // cần sa nguỵ trang: kẻ trộm chỉ lấy được cây giả
    markAct(plot, me.user_id, 'poach', actOn(plot, me.user_id, 'poach') ?? Date.now());
    plot.poached = (plot.poached || 0) + times;
    return crop;
  }
  function receiveLoot(me, owner, got) {
    const n = Object.values(got).reduce((a, q) => a + q, 0);
    if (!n) return;
    for (const [item, qty] of Object.entries(got)) {
      invAdd(me.user_id, item, qty);
      recordTheft(owner, me.user_id, item, qty, qty / POACH_YIELD);
    }
    grant(me.user_id, { xp: POACH_EXP * n });
    bumpPoached(me.user_id, n);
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

  // Hái ké: ô chín nhà người khác, chủ KHÔNG mất gì, khách +1 sản phẩm.
  api.post('/poach', async (request, reply) => {
    const { ownerId, idx } = request.body ?? {};
    const me = request.farmer;
    const theft = runJournaledMutation(request, 'poach', () => {
      if (ownerId === me.user_id) return { error: 'own_farm' };
      const owner = getFarmer.get(ownerId);
      const plot = owner && getPlot(ownerId, idx);
      if (!plot) return { error: 'no_plot' };
      let allowed;
      if (plot.tree) {
        const st = treeSettle(owner, plot);
        if (st.stock <= 0) return { error: 'not_ready' };
        allowed = st.stock;
      } else {
        if (Date.now() < plot.ready_at) return { error: 'not_ready' };
        if (actOn(plot, me.user_id, 'poach')) return { error: 'already_poached' };
        allowed = Infinity;
      }
      if ((plot.poached || 0) >= allowed) return { error: 'already_poached' };
      const trip = raid(owner, getFarmer.get(me.user_id));
      const caught = trip.meetDog();
      trip.settle();
      if (caught) return { caught, ownerName: owner.name };
      const crop = poachPlot(me, owner, plot);
      receiveLoot(me, owner, { [crop.id]: POACH_YIELD });
      return { cropId: crop.id, ownerName: owner.name };
    });
    if (theft.error) return reply.code(theft.error === 'idempotency_conflict' ? 409 : 400).send({ error: theft.error });
    if (theft.outcome.caught) {
      if (!theft.replay) notifyDogCatch(ownerId, theft.outcome.ownerName, me, theft.outcome.caught);
      const c = theft.outcome.caught;
      return reply.code(400).send({ error: 'caught_by_dog', fine: c.paid, streak: c.nth, message: barkAt(theft.outcome.ownerName, c) });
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
      const targets = plotsOf(farmOf(ownerId))
        .filter((p) => (p.tree ? (treeSettle(owner, p, now)?.stock || 0) > (p.poached || 0) : p.ready_at <= now && !actOn(p, me.user_id, 'poach')));
      if (!targets.length) return { error: 'nothing_to_poach' };
      const got = {};
      let attempts = 0;
      const trip = raid(owner, getFarmer.get(me.user_id));
      for (const plot of targets) {
        let taken = 0;
        const left = plot.tree ? Math.max(1, (plot.fruit_stock || 0) - (plot.poached || 0)) : 1;
        for (let k = 0; k < left && attempts < 2000; k += 1) {
          attempts += 1;
          if (!trip.meetDog()) taken += 1;
        }
        if (!taken) continue;
        const crop = poachPlot(me, owner, plot, taken);
        got[crop.id] = (got[crop.id] || 0) + POACH_YIELD * taken;
      }
      receiveLoot(me, owner, got);
      return { got, ...trip.settle(), attempts, targetCount: targets.length, ownerName: owner.name };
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

  function poachLoot(request, ownerId, kind) {
    return runJournaledMutation(request, `poach-${kind}`, () => {
      const me = getFarmer.get(request.farmer.user_id);
      if (ownerId === me.user_id) return { error: 'own_farm' };
      const owner = getFarmer.get(ownerId);
      if (!owner) return { error: 'no_farm' };
      const now = Date.now();
      if (now < lootGuardAt(ownerId, kind)) return { error: 'poach_cooldown' };
      const farm = farmOf(ownerId);
      const row = (kind === 'animal' ? [...farm.animals] : jobsOf(farm))
        .filter((x) => x.ready_at != null && x.ready_at <= now && !x.poached).sort((a, b) => a.ready_at - b.ready_at)[0];
      if (!row || (kind === 'machine' && !MACHINES[row.kind]?.recipes[row.recipe])) return { error: 'nothing_to_poach' };
      const trip = raid(owner, me);
      const caught = trip.meetDog();
      trip.settle();
      if (caught) return { caught, ownerName: owner.name };
      const product = kind === 'animal' ? ANIMALS[row.kind].product : Object.keys(MACHINES[row.kind].recipes[row.recipe].out)[0];
      const got = 2 + Math.round(Math.random());
      invAdd(me.user_id, product, got);
      recordTheft(owner, me.user_id, product, got);
      grant(me.user_id, { xp: POACH_EXP * got });
      if (kind === 'animal') row.ready_at = null;
      else row.poached = 1;
      markLootGuard.run(ownerId, kind, now);
      bumpPoached(me.user_id, got);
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
      return reply.code(400).send({ error: 'caught_by_dog', fine: caught.paid, streak: caught.nth, message: barkAt(ownerName, caught) });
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

  return { activeVisitors };
}
