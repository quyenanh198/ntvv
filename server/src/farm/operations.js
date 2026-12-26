// Request metrics, and the internal endpoints that report them, the new-player funnel and the economy.
import { timingSafeEqual } from 'node:crypto';

const FUNNEL_DAY_MS = 86_400_000;

export function farmOperations(app, { config, db, clockNow }) {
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

  return { apiMetrics };
}
