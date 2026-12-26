// Lays out what Cloudflare serves: the client under /farm/ in cloud/dist, and its page, which the Worker answers
// itself, in cloud/pages.json.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readPages } from '../server/src/pages.js';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));

rmSync(path('dist'), { recursive: true, force: true });
mkdirSync(path('dist/farm'), { recursive: true });
cpSync(path('../public'), path('dist/farm'), { recursive: true });
rmSync(path('dist/farm/game/index.html'));
cpSync(path('_headers'), path('dist/_headers'));

// Cloudflare sets cache headers by path, not by ?v=, and modules import each other without it. So the client is
// served from a folder named after its version, which browsers may keep for good (_headers).
const pages = readPages(path('../public'), process.env.APP_RELEASE);
cpSync(path('dist/farm/game'), path(`dist/farm/game-${pages.version}`), { recursive: true });
pages.html = pages.html.replaceAll('"game/', `"game-${pages.version}/`);
writeFileSync(path('pages.json'), JSON.stringify(pages));
