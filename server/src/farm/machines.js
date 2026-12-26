// Workshops: queueing recipes, collecting, upgrades.
import { FEED_ITEM, MACHINES, MACHINE_QUEUE_MAX, MACHINE_UPGRADE_GOLD, levelFor, scaleMs } from '../game.js';
import { jobKey, jobsOf } from './store.js';

export function machineRoutes(api, {
  db, farmOf, invQty, invTake, machineTime, config, runJournaledMutation, getFarmer, fresh, invAdd, grant,
  bumpQuest, bumpFest, logEvent, machineLevel, machineLevels,
}) {
  // ---- Cối xay ----
  // Xếp `count` mẻ công thức vào máy (mỗi món một job riêng, chạy song song).
  // Trả { n, total } hoặc { error }. Không tự trả lời HTTP.
  function queueRecipe(me, machineId, recipeId, count = 1) {
    const machine = Object.hasOwn(MACHINES, machineId) ? MACHINES[machineId] : null;
    const recipe = machine && Object.hasOwn(machine.recipes, recipeId) ? machine.recipes[recipeId] : null;
    if (!machine || !recipe) return { error: 'bad_request' };
    if (levelFor(me.xp) < machine.level) return { error: 'level_too_low' };
    const { jobs } = farmOf(me.user_id);
    const cur = jobs[jobKey(machineId, recipeId)];
    const queued = cur ? (cur.queue_count || 1) : 0;
    // Số mẻ xếp được: theo yêu cầu, chỗ trống trong hàng đợi và nguyên liệu trong kho.
    let n = Math.max(0, Math.min(MACHINE_QUEUE_MAX - queued, Math.floor(Number(count) || 1)));
    for (const [item, qty] of Object.entries(recipe.in)) {
      n = Math.min(n, Math.floor(invQty(me.user_id, item) / qty));
    }
    if (n < 1) return { error: queued >= MACHINE_QUEUE_MAX ? 'queue_full' : 'not_enough_items' };
    for (const [item, qty] of Object.entries(recipe.in)) invTake(me.user_id, item, qty * n);
    if (cur) cur.queue_count = queued + n;
    else {
      jobs[jobKey(machineId, recipeId)] = { kind: machineId, recipe: recipeId,
        ready_at: Date.now() + machineTime(me, scaleMs(recipe.ms, config.fast), machineId), queue_count: n, poached: 0 };
    }
    return { n, total: queued + n };
  }
  async function machineRun(request, reply, machineId, recipeId, count = 1, route = 'machine-run') {
    if (!Number.isSafeInteger(count) || count < 1 || count > MACHINE_QUEUE_MAX) return reply.code(400).send({ error: 'bad_request' });
    const run = runJournaledMutation(request, route, () => queueRecipe(getFarmer.get(request.farmer.user_id), machineId, recipeId, count));
    if (run.error) return reply.code(run.error === 'idempotency_conflict' ? 409 : 400).send({ error: run.error });
    return { me: fresh(request.farmer.user_id), queued: run.outcome.n, total: run.outcome.total };
  }

  // Lấy một món (recipeId) hoặc mọi món đã chín của máy (recipeId bỏ trống).
  // Thu các job đã chín — cộng dồn vào got/collected.
  function collectJobs(me, ripe, now, got, counter) {
    const { jobs } = farmOf(me.user_id);
    let xp = 0;
    for (const cur of ripe) {
      const recipe = MACHINES[cur.kind]?.recipes[cur.recipe];
      if (!recipe) { delete jobs[jobKey(cur.kind, cur.recipe)]; continue; }
      const cycle = machineTime(me, scaleMs(recipe.ms, config.fast), cur.kind);
      const total = cur.queue_count || 1;
      const done = Math.min(total, 1 + Math.floor((now - cur.ready_at) / cycle));
      for (const [item, qty] of Object.entries(recipe.out)) {
        const q = Math.max(0, qty * done - (cur.poached ? 1 : 0));
        invAdd(me.user_id, item, q);
        got[item] = (got[item] || 0) + q;
      }
      xp += recipe.exp * done;
      if (done >= total) delete jobs[jobKey(cur.kind, cur.recipe)];
      else Object.assign(cur, { ready_at: cur.ready_at + done * cycle, queue_count: total - done, poached: 0 });
      counter.n += done;
    }
    if (xp) grant(me.user_id, { xp });
    if (counter.n) { bumpQuest(me.user_id, 'process', counter.n); bumpFest(me.user_id, 'process', counter.n); }
  }
  async function machineCollect(request, reply, machineId, recipeId, route = 'machine-collect') {
    const machine = Object.hasOwn(MACHINES, machineId) ? MACHINES[machineId] : null;
    const me = request.farmer;
    if (!machine) return reply.code(400).send({ error: 'bad_request' });
    const collect = runJournaledMutation(request, route, () => {
      const me = getFarmer.get(request.farmer.user_id);
      const now = Date.now();
      const jobs = recipeId
        ? [farmOf(me.user_id).jobs[jobKey(machineId, recipeId)]].filter(Boolean)
        : jobsOf(farmOf(me.user_id)).filter((job) => job.kind === machineId && job.ready_at <= now);
      if (!jobs.length) return { error: recipeId ? 'mill_empty' : 'not_ready' };
      if (recipeId && now < jobs[0].ready_at) return { error: 'not_ready' };
      const got = {}; const counter = { n: 0 };
      collectJobs(me, jobs, now, got, counter);
      return { product: Object.keys(got)[0], items: got, collected: counter.n };
    });
    if (collect.error) return reply.code(collect.error === 'idempotency_conflict' ? 409 : 400).send({ error: collect.error });
    return { me: fresh(me.user_id), ...collect.outcome };
  }

  api.post('/machine-run', async (request, reply) => machineRun(request, reply, request.body?.machine, request.body?.recipe, request.body?.count));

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
  api.post('/machine-collect', async (request, reply) => machineCollect(request, reply, request.body?.machine, request.body?.recipe));
  // Thu hết: mọi job đã chín ở mọi máy.
  api.post('/machine-collect-all', async (request, reply) => {
    const me = request.farmer;
    const collect = runJournaledMutation(request, 'machine-collect-all', () => {
      const me = getFarmer.get(request.farmer.user_id);
      const now = Date.now();
      const jobs = jobsOf(farmOf(me.user_id)).filter((job) => job.ready_at <= now);
      if (!jobs.length) return { error: 'not_ready' };
      const got = {}; const counter = { n: 0 };
      collectJobs(me, jobs, now, got, counter);
      return { product: Object.keys(got)[0], items: got, collected: counter.n };
    });
    if (collect.error) return reply.code(collect.error === 'idempotency_conflict' ? 409 : 400).send({ error: collect.error });
    return { me: fresh(me.user_id), ...collect.outcome };
  });
  api.post('/mill', async (request, reply) => machineRun(request, reply, 'coixay', request.body?.recipe, 1, 'mill'));
  api.post('/mill-collect', async (request, reply) => machineCollect(request, reply, 'coixay', undefined, 'mill-collect'));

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
}
