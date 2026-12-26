// The rules and content the client shows, fixed while the server runs.
import {
  ANIMALS, BARN_UPGRADE_GOLD, CANSA, CHICKEN, CROPS, DOG, ENERGY, FISHING, FISH_FARM, FISH_STOCK_BY_LEVEL,
  GEM_PACKS, GOLD_MULT, GOODS, HARVEST_YIELD, LOTTERY, LUXURY, MACHINES, MACHINE_QUEUE_MAX,
  MACHINE_UPGRADE_GOLD, MARKET_SAT, MILL, ORDER_UNLOCK_LEVEL, SKILLS, STAR_MILESTONES, TAX_PER_PLOT, TREES,
  scaleMs,
} from '../game.js';
import { createHash } from 'node:crypto';

export function farmCatalog(app, { config }) {
  // Catalog: luật và nội dung chơi, không đổi trong suốt một lần chạy server.
  // Client tải một lần (GET /farm/api/catalog, có ETag) rồi giữ ở bộ nhớ.
  const catalogConfig = {
    crops: Object.fromEntries(Object.entries(CROPS).map(([k, c]) => [k, { ...c, sell: c.sell * GOLD_MULT, growMs: scaleMs(c.growMs, config.fast) }])),
    harvestYield: HARVEST_YIELD,
    goods: Object.fromEntries(Object.entries(GOODS).map(([k, x]) => [k, { ...x, sell: x.sell * GOLD_MULT }])),
    chicken: { ...CHICKEN, produceMs: scaleMs(CHICKEN.produceMs, config.fast) },
    animals: Object.fromEntries(Object.entries(ANIMALS).map(([k, a]) => [k, { ...a, produceMs: scaleMs(a.produceMs, config.fast) }])),
    barnUpgradeGold: BARN_UPGRADE_GOLD,
    mill: {
      ...MILL,
      recipes: Object.fromEntries(
        Object.entries(MILL.recipes).map(([k, r]) => [k, { ...r, ms: scaleMs(r.ms, config.fast) }]),
      ),
    },
    machines: Object.fromEntries(Object.entries(MACHINES).map(([mk, m2]) => [mk, {
      ...m2,
      recipes: Object.fromEntries(Object.entries(m2.recipes).map(([rk, r]) => [rk, { ...r, ms: scaleMs(r.ms, config.fast) }])),
    }])),
    orderUnlockLevel: ORDER_UNLOCK_LEVEL,
    fishFarm: Object.fromEntries(Object.entries(FISH_FARM).map(([k, sp]) => [k, { ...sp, growMs: scaleMs(sp.growMs, config.fast) }])),
    fishStockByLevel: FISH_STOCK_BY_LEVEL,
    fishing: {
      ...FISHING,
      loot: FISHING.loot.map((l) => ({ ...l, pct: Math.round((l.weight / FISHING.loot.reduce((a, x) => a + x.weight, 0)) * 100) })),
    },
    energy: ENERGY,
    machineQueueMax: MACHINE_QUEUE_MAX,
    dog: DOG,
    skillTree: SKILLS,
    trees: Object.fromEntries(Object.entries(TREES).map(([k, t]) => [k, { ...t, sell: t.sell * GOLD_MULT, growMs: scaleMs(t.growMs, config.fast), cycleMs: scaleMs(t.cycleMs, config.fast), lifeMs: scaleMs(t.lifeMs, config.fast) }])),
    starMilestones: STAR_MILESTONES.map((m2) => ({ ...m2, gold: (m2.gold || 0) * GOLD_MULT })),
      luxury: LUXURY,
    machineUpgradeGold: MACHINE_UPGRADE_GOLD,
    speedupStepMs: 5 * 60 * 1000, // one gem per started step of remaining time; the server charges, the client only shows an estimate
    lottery: LOTTERY,
    taxPerPlot: TAX_PER_PLOT,
    cansa: CANSA,
    gemPacks: GEM_PACKS,
    marketSat: MARKET_SAT,
    fast: config.fast,
  };
  const catalogJson = JSON.stringify(catalogConfig);
  const catalog = {
    config: catalogConfig,
    json: catalogJson,
    version: createHash('sha256').update(catalogJson).digest('hex').slice(0, 16),
  };
  app.get('/farm/api/catalog', async (request, reply) => {
    const etag = `"${catalog.version}"`;
    reply.header('etag', etag).header('cache-control', 'private, max-age=86400');
    if (request.headers['if-none-match'] === etag) return reply.code(304).send();
    return reply.type('application/json').send(catalog.json);
  });

  return { catalog };
}
