import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import compressPlugin from '@fastify/compress';
import staticPlugin from '@fastify/static';
import { registerFarm } from './core.js';
import { readPages } from './pages.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '../../public');
const THREE_DIR = resolve(__dirname, '../../node_modules/three/build');
const THREE_VERSION = JSON.parse(readFileSync(resolve(__dirname, '../../node_modules/three/package.json'), 'utf8')).version;

export function buildApp({ config, db, logger = true }) {
  const app = Fastify({ logger, trustProxy: true });

  app.register(compressPlugin);
  app.register(staticPlugin, { root: PUBLIC_DIR, prefix: '/farm/', index: false });
  // three.js phục vụ từ chính gói npm đã ghim phiên bản, không qua CDN (CSP chỉ cho 'self').
  app.register(staticPlugin, { root: THREE_DIR, prefix: `/farm/vendor/${THREE_VERSION}/`, index: false, decorateReply: false });


  return registerFarm(app, { config, db, pages: readPages(PUBLIC_DIR, config.release || process.env.APP_RELEASE) });
}
