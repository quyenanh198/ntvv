import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import compressPlugin from '@fastify/compress';
import staticPlugin from '@fastify/static';
import { registerFarm } from './core.js';
import { readPages } from './pages.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '../../public');

export function buildApp({ config, db, logger = true }) {
  const app = Fastify({ logger, trustProxy: true });

  app.register(compressPlugin);
  app.register(staticPlugin, { root: PUBLIC_DIR, prefix: '/farm/', index: false });

  return registerFarm(app, { config, db, pages: readPages(PUBLIC_DIR, config.release || process.env.APP_RELEASE) });
}
