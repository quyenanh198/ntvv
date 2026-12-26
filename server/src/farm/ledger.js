// What a farmer owns and has done: the mutation journal, inventory, gold, quests, debts, thefts, skills, energy, festival.
import { createHash } from 'node:crypto';
import {
  ANIMALS, ANIMAL_PRODUCTS, BARN_UPGRADE_GOLD, CROPS, DAILY_QUESTS, DOG, ENERGY, FISHING, FISH_FARM,
  GOLD_MULT, LOTTERY, MACHINE_PRODUCTS, SKILLS, SKILL_NODES, THIEF_REWARDS, TREES, festivalCycle, levelFor,
  scaleMs, skillCost, thiefDayKey, thiefEconomyMult, todayVN,
} from '../game.js';

const FUNNEL_DAY_MS = 86_400_000;
const canonicalBody = (value) => {
  if (Array.isArray(value)) return value.map(canonicalBody);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalBody(value[key])]));
  }
  return value;
};

export function farmLedger(app, { config, db, farmOf, total, apiMetrics, clockNow }) {
  const upstreamTimeoutMs = config.upstreamTimeoutMs || 5_000;

  function chatFetch(path, options = {}) {
    return (config.fetch ?? fetch)(`${config.chatApiUrl}${path}`, {
      ...options,
      signal: options.signal || AbortSignal.timeout(upstreamTimeoutMs),
    });
  }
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
  const getFarmer = db.prepare('SELECT * FROM farmers WHERE user_id = ?');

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
  const lastEvents = db.prepare('SELECT at, text FROM events ORDER BY id DESC LIMIT 80');
  let recent = null; // đọc lại bảng chỉ khi có tin mới, không phải mỗi lần có người xem
  const recentEvents = () => (recent ??= lastEvents.all());
  function logEvent(text) {
    recent = null;
    const { lastInsertRowid } = insertEvent.run(Date.now(), text);
    if (Number(lastInsertRowid) % 50 === 0) {
      db.prepare('DELETE FROM events WHERE id <= ?').run(Number(lastInsertRowid) - 500);
    }
  }

  // Cây tàn: nhiều cây tàn cùng lúc thì báo một tin.
  function treeFell(owner, tree, note = '') {
    const fallen = total(`fell:${owner.user_id}:${tree.id}:${note}`, { count: 0 }, ({ count }) =>
      logEvent(`🍂 ${count > 1 ? `${count} cây` : 'Cây'} ${tree.name} nhà ${owner.name} đã tàn${note}`));
    fallen.count += 1;
  }

  // ---- Kho ----------------------------------------------------------------
  function invAdd(userId, item, qty) {
    const { items } = farmOf(userId);
    items[item] = (items[item] || 0) + qty;
  }
  const invQty = (userId, item) => farmOf(userId).items[item] || 0;
  function invTake(userId, item, qty) {
    if (invQty(userId, item) < qty) return false;
    const { items } = farmOf(userId);
    items[item] -= qty;
    if (items[item] <= 0) delete items[item];
    return true;
  }
  function invAll(userId) {
    const { items } = farmOf(userId);
    return Object.fromEntries(Object.keys(items).sort().filter((item) => items[item] > 0).map((item) => [item, items[item]]));
  }

  // ---- EXP / vàng / sao ---------------------------------------------------
  function grant(userId, { gold = 0, gems = 0, xp = 0, stars = 0 }) {
    db.prepare('UPDATE farmers SET gold = gold + ?, gems = gems + ?, xp = xp + ?, stars = stars + ? WHERE user_id = ?')
      .run(gold, gems, xp, stars, userId);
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

  // Sổ mất trộm nằm trong vườn của chủ, chỉ giữ phần xảy ra sau lần cuối chủ ghé: phần cũ hơn đã tổng kết rồi.
  function recordTheft(owner, thiefId, item, qty, times = 1) {
    const farm = farmOf(owner.user_id);
    const at = Date.now();
    farm.thefts = farm.thefts.filter((t) => t.at > (owner.last_seen_at || 0));
    farm.thefts.push({ thief: thiefId, item, qty, times, at });
  }
  const SEEN_WRITE_GAP_MS = 60_000; // chỉ ghi last_seen_at khi đã cũ hơn 1 phút
  const AWAY_GAP_MS = 10 * 60 * 1000; // vắng quá 10 phút = phiên mới
  function buildAwayReport(userId, since, until) {
    const taken = farmOf(userId).thefts.filter((t) => t.at > since && t.at <= until);
    if (!taken.length) return null;
    const items = new Map();
    const thieves = new Map();
    for (const t of taken) {
      items.set(t.item, (items.get(t.item) || 0) + t.qty);
      const thief = thieves.get(t.thief) ?? { id: t.thief, name: getFarmer.get(t.thief)?.name, qty: 0, times: 0 };
      thief.qty += t.qty;
      thief.times += t.times;
      thieves.set(t.thief, thief);
    }
    const most = (a, b) => b.qty - a.qty;
    return { since, until, total: taken.reduce((a, t) => a + t.qty, 0),
      items: [...items].map(([id, qty]) => ({ id, qty })).sort(most), thieves: [...thieves.values()].sort(most) };
  }
  // Mỗi request cập nhật last_seen_at; nếu vắng lâu thì chốt "sổ mất trộm" của
  // khoảng vắng để client hiện một lần (xoá khi bấm Đã biết).
  function touchSeen(userId, now = clockNow()) {
    const f = db.prepare('SELECT last_seen_at, funnel_enrolled_at, day2_return_at FROM farmers WHERE user_id = ?').get(userId);
    if (f?.funnel_enrolled_at && !f.day2_return_at && now - f.funnel_enrolled_at >= FUNNEL_DAY_MS && now - f.funnel_enrolled_at < 2 * FUNNEL_DAY_MS) {
      db.prepare('UPDATE farmers SET day2_return_at = ? WHERE user_id = ? AND day2_return_at = 0').run(now, userId);
    }
    if (f && f.last_seen_at && now - f.last_seen_at > AWAY_GAP_MS) {
      const report = db.transaction(() => buildAwayReport(userId, f.last_seen_at, now))();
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
  function barnView(f, kind, count) {
    const a = ANIMALS[kind];
    const lv = barnLevel(f, kind);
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
  const machineLevels = (f) => { try { return JSON.parse(f.machine_levels_json || '{}'); } catch { return {}; } };
  const machineLevel = (f, id) => machineLevels(f)[id] || 0;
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

  return {
    skillRank, cropTime, logEvent, recentEvents, treeFell, getFarmer, getDaily, invAll, machineTime, skillPointsLeft, skillsOf,
    energyView, barnView, getFest, invQty, animalTime, invAdd, invTake, grant, bumpQuest, machineLevels,
    debtView, chatFetch, settleDebts, touchSeen, runJournaledMutation, markFirstPlant, markFirstHarvest,
    bumpFest, pushTo, recordTheft, bumpPoached, settleThiefBoard, thiefRows, villageGold, addSold,
    recordEconomySale, saleCategory, markFirstSale, barnLevel, bumpBarnLevel, currentEnergy, setEnergy,
    machineLevel,
  };
}
