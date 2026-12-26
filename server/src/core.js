import { animalRoutes } from './farm/animals.js';
import { farmAuth } from './farm/auth.js';
import { farmCatalog } from './farm/catalog.js';
import { fieldRoutes } from './farm/fields.js';
import { farmLedger } from './farm/ledger.js';
import { machineRoutes } from './farm/machines.js';
import { farmOperations } from './farm/operations.js';
import { overviewRoutes } from './farm/overview.js';
import { rewardRoutes } from './farm/rewards.js';
import { spendingRoutes } from './farm/spending.js';
import { farmStore } from './farm/store.js';
import { tradeRoutes } from './farm/trade.js';
import { farmViews } from './farm/views.js';
import { visitingRoutes } from './farm/visiting.js';

// The game's server without the machinery around it: `app` is Fastify on the Mac (app.js) and the small router in
// cloud/http.js on Cloudflare. `pages` is what pages.js makes of public/: the version and the game's page.
export function registerFarm(app, { config, db, pages }) {
  const { version: BOOT_VERSION, html: INDEX_HTML } = pages;
  const clockNow = () => config.now?.() ?? Date.now();

  // Each part receives what the earlier ones share and adds its own. So the order matters.
  const farm = { config, ...farmStore(db), clockNow, BOOT_VERSION };
  Object.assign(farm, farmOperations(app, farm));
  Object.assign(farm, farmCatalog(app, farm));
  Object.assign(farm, farmLedger(app, farm));
  Object.assign(farm, farmViews(farm));
  const { requireSameOriginMutation, requireMutationTargets, requireFarmer } = farmAuth(farm);

  app.register(
    async (api) => {
      api.addHook('preHandler', requireSameOriginMutation);
      api.addHook('preHandler', requireMutationTargets);
      api.addHook('preHandler', requireFarmer);

      Object.assign(farm, fieldRoutes(api, farm));
      Object.assign(farm, visitingRoutes(api, farm));
      overviewRoutes(api, farm);
      tradeRoutes(api, farm);
      animalRoutes(api, farm);
      machineRoutes(api, farm);
      rewardRoutes(api, farm);
      spendingRoutes(api, farm);
    },
    { prefix: '/farm/api' },
  );

  app.addHook('onSend', async (request, reply, payload) => {
    const url = request.raw.url || '';
    // Mọi phản hồi API mang phiên bản boot — client lệch bản là tự tải lại
    // ngay ở thao tác kế tiếp, kể cả khi tab đang ẩn không chạy vòng refresh.
    if (url.startsWith('/farm/api/')) {
      reply.header('x-farm-boot', BOOT_VERSION);
      reply.header('x-request-id', request.id);
    }
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'SAMEORIGIN');
    reply.header('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'");
    const isAsset =
      url.startsWith('/farm/') && !url.startsWith('/farm/api/') && url.split('?')[0] !== '/farm/' && !url.startsWith('/farm/index.html');
    if (isAsset) {
      reply.header('cache-control', url.includes('?v=') ? 'public, max-age=31536000, immutable' : 'no-cache');
    }
    return payload;
  });

  const serveIndex = async (request, reply) => reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(INDEX_HTML);
  app.get('/farm/', serveIndex);
  app.get('/farm/index.html', serveIndex);
  app.get('/farm', async (request, reply) => reply.redirect('/farm/'));
  app.get('/', async (request, reply) => reply.redirect('/farm/'));
  app.get('/healthz', async () => ({ ok: true }));

  return app;
}
