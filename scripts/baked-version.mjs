// One short name for the pictures that npm run art:scene writes, made from what is in them.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BAKED_FILES = ['farm', 'water', 'depth', 'lift', 'masks', 'flow', 'stream'];

export function bakedVersion(folder) {
  const hash = createHash('sha256');
  for (const name of BAKED_FILES) hash.update(readFileSync(`${folder}${name}.webp`));
  return hash.digest('hex').slice(0, 10);
}
