// Lays out what Cloudflare serves: the client and three.js under /farm/ in cloud/dist, and the two index pages, which
// the Worker answers itself, in cloud/pages.json.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readPages } from '../server/src/pages.js';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const { version: three } = JSON.parse(readFileSync(path('../node_modules/three/package.json'), 'utf8'));

rmSync(path('dist'), { recursive: true, force: true });
mkdirSync(path('dist/farm/vendor'), { recursive: true });
cpSync(path('../public'), path('dist/farm'), { recursive: true });
rmSync(path('dist/farm/index.html'));
rmSync(path('dist/farm/3d/index.html'));
cpSync(path('../node_modules/three/build'), path(`dist/farm/vendor/${three}`), { recursive: true });
cpSync(path('_headers'), path('dist/_headers'));
writeFileSync(path('pages.json'), JSON.stringify(readPages(path('../public'), process.env.APP_RELEASE)));
