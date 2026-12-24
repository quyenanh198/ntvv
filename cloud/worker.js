// The farm on Cloudflare: one Durable Object holds the database and runs the game's server (server/src/core.js).
// A single object, as on the Mac, because farmers trade with and steal from each other in one transaction.
import { DurableObject } from 'cloudflare:workers';
import { registerFarm } from '../server/src/core.js';
import { migrate } from '../server/src/schema.js';
import { openDb } from './db.js';
import { createApp } from './http.js';
import pages from './pages.json';

export class Farm extends DurableObject {
  constructor(state, env) {
    super(state, env);
    const db = openDb({ sql: state.storage.sql, transactionSync: (run) => state.storage.transactionSync(run) });
    migrate(db);
    this.app = createApp();
    registerFarm(this.app, {
      db,
      pages,
      config: {
        chatApiUrl: 'https://chat.lazybutts.com',
        // Straight to the Chat Worker: a plain fetch within the zone would skip it and reach the Mac.
        fetch: (url, options) => env.CHAT.fetch(url, options),
        internalSecret: env.FARM_INTERNAL_SECRET || null,
        fast: env.FARM_FAST === '1',
        defaultView: env.FARM_DEFAULT_VIEW === '2d' ? '2d' : '3d',
      },
    });
  }

  fetch(request) {
    return this.app.handle(request);
  }
}

export default {
  fetch: (request, env) => env.FARM.get(env.FARM.idFromName('farm')).fetch(request),
};
