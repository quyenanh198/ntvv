// Turns the painting into what the scene shader reads: relief, water flow and the ground behind every object.
// Run after changing asset/scene/: npm run art:scene
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { bakedVersion } from './baked-version.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(ROOT + file);
const inline = (file) => `data:image/webp;base64,${read(file).toString('base64')}`;
const OUT = `${ROOT}public/assets/scene/`;

const browser = await chromium.launch({ channel: process.env.NTVV_CHANNEL || undefined });
const page = await browser.newPage();
page.on('pageerror', (error) => { throw error; });
await page.setContent('<!doctype html>');
for (const file of ['shapes.js', 'snap.js', 'bake.js']) await page.addScriptTag({ content: read(`asset/scene/${file}`).toString() });
const files = await page.evaluate(
  ([map, sprites]) => bake(map, sprites),
  [inline('asset/scene/map.webp'), inline('public/assets/scene/sprites.webp')],
);
mkdirSync(OUT, { recursive: true });
for (const [name, url] of Object.entries(files)) {
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  writeFileSync(OUT + name, bytes);
  console.log(name, `${Math.round(bytes.length / 1024)} KB`);
}
await browser.close();
const scene = `${ROOT}public/game/scene.js`;
writeFileSync(scene, readFileSync(scene, 'utf8').replace(/const BAKED = '\w*'/, `const BAKED = '${bakedVersion(OUT)}'`));
