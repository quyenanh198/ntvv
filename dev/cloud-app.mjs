// buildApp() on the router the Cloudflare version uses, with the same interface, so the whole test suite runs on
// both: npm run test:cloud. The Durable Object itself is not part of this.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../cloud/http.js';
import { registerFarm } from '../server/src/core.js';
import { readPages } from '../server/src/pages.js';

const PUBLIC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../public');

export function buildApp({ config, db }) {
  const app = createApp();
  registerFarm(app, { config, db, pages: readPages(PUBLIC_DIR, config.release) });
  app.ready = async () => app;
  app.close = async () => {};
  app.inject = async (options) => {
    const { method = 'GET', url, headers = {}, payload } = typeof options === 'string' ? { url: options } : options;
    const sent = new Headers(headers);
    const { host = 'localhost', 'x-forwarded-proto': proto = 'http' } = headers;
    let body = payload;
    if (payload !== undefined && typeof payload !== 'string') {
      body = JSON.stringify(payload);
      sent.set('content-type', 'application/json');
    }
    const res = await app.handle(new Request(new URL(url, `${proto}://${host}`), { method, headers: sent, body }));
    const rawPayload = Buffer.from(await res.arrayBuffer());
    const text = rawPayload.toString();
    return { statusCode: res.status, headers: Object.fromEntries(res.headers), rawPayload, body: text, payload: text, json: () => JSON.parse(text) };
  };
  return app;
}
