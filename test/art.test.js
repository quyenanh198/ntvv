import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GOODS, CROPS, TREES, ANIMALS, LUXURY, MACHINES } from '../server/src/game.js';
import { animalSprite, cropSprite, itemSprite, luxurySprite, machineSprite } from '../public/game/art.js';
import { ORCHARD } from '../public/game/field.js';
import { bakedVersion } from '../scripts/baked-version.mjs';

test('the game has a picture for every catalog item, crop in the field, animal, workshop, decoration, and pet', () => {
  for (const [catalog, ids, sprite] of [
    ['goods', Object.keys(GOODS), itemSprite],
    ['crops', Object.keys(CROPS), itemSprite],
    ['growing crops', Object.keys(CROPS), (id) => cropSprite(id, 'grow')],
    ['ripe crops', Object.keys(CROPS), (id) => cropSprite(id, 'ripe')],
    ['fruit', Object.keys(TREES), itemSprite],
    // the other trees are painted from the orchard of the scene
    ['trees', Object.keys(TREES).filter((id) => !ORCHARD[id]), (id) => `assets/art/trees/${id}.png`],
    ['animals', Object.keys(ANIMALS), animalSprite],
    ['workshops', Object.keys(MACHINES), machineSprite],
    ['luxury', Object.values(LUXURY).filter((x) => x.kind === 'decor' || x.kind === 'pet').map((x) => x.id), luxurySprite],
  ]) {
    for (const id of ids) {
      const path = sprite(id);
      assert.ok(path, `${catalog}.${id} has no picture`);
      assert.ok(existsSync(new URL(`../public/${path}`, import.meta.url)), `${catalog}.${id} picture is missing: ${path}`);
    }
  }
});

test('every picture of the painted scene is there', () => {
  for (const name of ['farm', 'water', 'depth', 'lift', 'masks', 'flow', 'stream', 'sprites']) {
    assert.ok(existsSync(new URL(`../public/assets/scene/${name}.webp`, import.meta.url)), `scene/${name}.webp is missing: run npm run art:scene`);
  }
});

test('the scene asks for the pictures under their current version', () => {
  const scene = readFileSync(new URL('../public/game/scene.js', import.meta.url), 'utf8');
  const version = bakedVersion(fileURLToPath(new URL('../public/assets/scene/', import.meta.url)));
  assert.ok(scene.includes(`const BAKED = '${version}'`), 'run npm run art:scene');
});
