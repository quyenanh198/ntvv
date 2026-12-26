import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The game's page with the version in its asset URLs. Without `release`, the version is a hash of every file of the
// client, so that an open tab reloads itself when any of them changes.
export function readPages(publicDir, release) {
  const dir = join(publicDir, 'game');
  const files = readdirSync(dir).filter((f) => /\.(js|css|html)$/.test(f)).sort();
  const hash = createHash('sha256').update(Buffer.concat(files.map((f) => readFileSync(join(dir, f))))).digest('hex').slice(0, 12);
  const version = release || hash;
  return { version, html: readFileSync(join(dir, 'index.html'), 'utf8').replaceAll('__BOOT__', version) };
}
