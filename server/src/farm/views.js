// What a farmer sees: orders, trees, plots, prices and the whole farm, brought up to date on the way.
import {
  COLLECTIONS, ANIMALS, ANIMAL_PRODUCTS, CRITTER, DAILY_CHEST, DAILY_QUESTS, EXPANSIONS, FEED_ITEM, FESTIVAL,
  FISH_STOCK_BY_LEVEL, GOLD_MULT, LAND_TAX_UNLOCK_LEVEL, LUXURY, MACHINES, MACHINE_PRODUCTS, MARKET_SAT,
  MAX_PLOTS, ORDER_BOARD_REFRESH_MS, ORDER_SLOTS, ORDER_UNLOCK_LEVEL, POND_LEVELS, POND_UPGRADE_GOLD,
  SKILLS, SKILL_MAX_RANK, START_PLOTS, STAR_MILESTONES, TAX_PER_PLOT, TREES, critterKindFor, generateOrder,
  itemInfo, levelFor, levelInfo, machineQueueProgress, scaleMs,
} from '../game.js';
import { jobsOf } from './store.js';

export function farmViews({
  skillRank, db, config, cropTime, logEvent, getFarmer, getDaily, invAll, machineTime, skillPointsLeft,
  skillsOf, energyView, barnView, getFest, invQty, animalTime, invAdd, invTake, grant, bumpQuest,
  machineLevels, debtView, farmOf, treeFell,
}) {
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
  // (tới lúc tàn thì thôi). Trả trạng thái hiện tại.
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
      plot.fruit_stock = stock;
      plot.ready_at = readyAt;
    }
    const dead = now >= endsAt;
    if (dead && stock <= 0) {
      // Cây tàn mà không còn quả: dọn luôn, khỏi treo "Hái quả ×0" mãi.
      delete farmOf(owner.user_id).plots[plot.idx];
      treeFell(owner, tree);
      return { stock: 0, readyAt, endsAt, dead, gone: true };
    }
    return { stock, readyAt, endsAt, dead };
  }

  function plotViews(ownerId, plotsCount) {
    const { plots } = farmOf(ownerId);
    const owner = getFarmer.get(ownerId);
    const now = Date.now();
    const out = [];
    for (let i = 0; i < plotsCount; i += 1) {
      const r = plots[i];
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
    const farm = farmOf(f.user_id);
    const { animals, found } = farm;
    const jobs = jobsOf(farm);
    const mill = jobs.filter((job) => job.kind === 'coixay').sort((a, b) => a.ready_at - b.ready_at)[0];
    const herd = {};
    for (const a of animals) herd[a.kind] = (herd[a.kind] || 0) + 1;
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
        const claimed = new Set(db.prepare('SELECT collection_id FROM collection_claims WHERE owner_id = ?').all(f.user_id).map((r) => r.collection_id));
        return COLLECTIONS.map((collection) => ({ ...collection, gold: collection.gold * GOLD_MULT, items: collection.items.map((id) => ({ id, found: id in found })), claimed: claimed.has(collection.id) }));
      })(),
      animals: animals.map((a) => ({ ...a, ready: a.ready_at != null && Date.now() >= a.ready_at })),
      mill: mill && mill.recipe
        ? { recipe: mill.recipe, readyAt: mill.ready_at, ready: Date.now() >= mill.ready_at }
        : null,
      // machines: { kind: { recipe: job } } — mỗi món trong máy chạy độc lập.
      machines: (() => {
        const out = {};
        const now = Date.now();
        for (const row of jobs) {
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
      coop: barnView(f0, 'ga', herd.ga || 0),
      barns: Object.fromEntries(Object.keys(ANIMALS).map((k) => [k, barnView(f0, k, herd[k] || 0)])),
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

  const getPlot = (ownerId, idx) => farmOf(ownerId).plots[idx];

  // ---- Bể hút vàng: thuế, xa xỉ phẩm, nâng cấp nhà máy, giá bão hoà -------
  const taxView = (f) => ({
    perPlot: TAX_PER_PLOT,
    today: levelFor(f.xp) < LAND_TAX_UNLOCK_LEVEL ? 0 : (f.plots_count || 0) * TAX_PER_PLOT,
    owed: f.tax_owed || 0,
    unlockLevel: LAND_TAX_UNLOCK_LEVEL,
  });
  // Giá trị kho theo giá bán hệ thống hiện tại (chưa tính bão hoà) → tài sản ước tính = vàng + kho.
  function inventoryValue(items) {
    let total = 0;
    for (const [id, qty] of Object.entries(items)) total += (itemInfo(id)?.sell || 0) * GOLD_MULT * qty;
    return Math.round(total);
  }
  function saleQuote(farmer, item, now = Date.now(), marketMult = priceMult(item, now)) {
    let skillMult = 1;
    if (ANIMAL_PRODUCTS.has(item)) skillMult = 1 + 0.08 * skillRank(farmer, 'spcaocap');
    if (MACHINE_PRODUCTS.has(item)) skillMult = 1 + 0.05 * skillRank(farmer, 'donggoidep');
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
  // Giá bão hoà: mỗi mặt hàng có "độ ngấy" = giá trị đã bán gần đây (giảm nửa mỗi
  // MARKET_SAT.halfMs). Giá hệ thống = giá gốc × max(floor, 1 − ngấy / cap).
  // Đơn hàng và thu mua bạn bè không bị ảnh hưởng.
  const marketRow = db.prepare("SELECT value FROM village WHERE key = 'market'");
  const saveMarket = db.prepare("INSERT INTO village (key, value) VALUES ('market', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  const marketNow = () => JSON.parse(marketRow.get()?.value ?? '{}');
  const satNow = (r, now) => (r ? r.sat * Math.pow(0.5, (now - r.at) / MARKET_SAT.halfMs) : 0);
  const satMult = (sat) => Math.max(MARKET_SAT.floor, 1 - sat / MARKET_SAT.cap);
  const saturation = (item, now = Date.now()) => satNow(marketNow()[item], now);
  const priceMult = (item, now = Date.now()) => satMult(saturation(item, now));
  function bumpSaturation(item, value, now = Date.now()) {
    const market = marketNow();
    market[item] = { sat: satNow(market[item], now) + value, at: now };
    saveMarket.run(JSON.stringify(market));
  }
  function saturationView(market, now) {
    const out = {};
    const half = scaleMs(MARKET_SAT.halfMs, config.fast);
    for (const [item, r] of Object.entries(market)) {
      const sat = satNow(r, now);
      const m = satMult(sat);
      if (m < 0.995) {
        // Số giờ để giá hồi về ≥ 95% (ngấy giảm nửa mỗi halfMs).
        const hours = Math.max(0.1, (half * Math.log2(Math.max(1, sat / (0.05 * MARKET_SAT.cap)))) / 3600000);
        out[item] = { mult: Math.round(m * 100) / 100, hours: Math.round(hours * 10) / 10 };
      }
    }
    return out;
  }

  // Chuồng tự vận hành (yêu cầu nhà mình): tới giờ là sản phẩm TỰ vào kho,
  // con vật tự ăn tiếp (chu kỳ nối từ mốc cũ nên offline lâu vẫn tích đủ);
  // chỉ dừng khi hết thức ăn. Chạy mỗi lần chính chủ hành động/đọc state.
  function autoTend(userId) {
    const { animals } = farmOf(userId);
    if (animals.length === 0) return;
    const f = getFarmer.get(userId);
    const now = Date.now();
    const feedAtStart = invQty(userId, FEED_ITEM);
    let feed = feedAtStart;
    const products = {};
    let xp = 0;
    let fed = 0;
    const eatFeed = (a) => {
      if (Math.random() >= 0.05 * skillRank(f, 'mangantot')) { // trúng thì không tốn
        if (feed < a.feedQty) return false;
        feed -= a.feedQty;
      }
      fed += 1;
      return true;
    };
    const expMult = 1 + 0.1 * skillRank(f, 'chamsoc');
    for (const animal of animals) {
      const a = ANIMALS[animal.kind];
      if (!a) continue;
      const cycle = animalTime(f, scaleMs(a.produceMs, config.fast));
      let readyAt = animal.ready_at;
      let guard = 0;
      while (readyAt != null && readyAt <= now && guard < 24) {
        products[a.product] = (products[a.product] || 0) + 1;
        xp += Math.round(a.expCollect * expMult);
        readyAt = eatFeed(a) ? readyAt + cycle : null;
        guard += 1;
      }
      if (readyAt == null && eatFeed(a)) readyAt = now + cycle;
      animal.ready_at = readyAt;
    }
    for (const [item, qty] of Object.entries(products)) invAdd(userId, item, qty);
    if (feed < feedAtStart) invTake(userId, FEED_ITEM, feedAtStart - feed);
    if (xp) grant(userId, { xp });
    if (fed) bumpQuest(userId, 'feed', fed);
  }

  const fresh = db.transaction((userId) => {
    autoTend(userId);
    const f = getFarmer.get(userId);
    let awayReport = null;
    try { awayReport = f.away_report_json ? JSON.parse(f.away_report_json) : null; } catch { awayReport = null; }
    const goldRequests = { incoming: db.prepare("SELECT COUNT(*) n FROM gold_requests WHERE to_id = ? AND status = 'open'").get(userId).n };
    const view = farmerView(f);
    const inventoryValueNow = inventoryValue(view.inventory);
    const quoteAt = Date.now();
    const market = marketNow();
    const salePrices = Object.fromEntries(Object.keys(view.inventory).map((item) => [item, saleQuote(f, item, quoteAt, satMult(satNow(market[item], quoteAt)))]));
    return { ...view, tax: taxView(f), luxury: luxuryView(f), machineLevels: machineLevels(f), market: saturationView(market, quoteAt), salePrices, awayReport, debts: debtView(userId), goldRequests, inventoryValue: inventoryValueNow, netWorth: (f.gold || 0) + inventoryValueNow };
  });

  return {
    getPlot, fresh, treeSettle, luxuryView, plotViews,
    ensureOrders, inventoryValue, saleQuote, bumpSaturation,
  };
}
