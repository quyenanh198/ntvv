// The herd in the scene follows store.me.animals: how many of each kind the server says you own,
// which are hungry (no feed yet) and which have a product ready. Nothing here changes any state.
import { LIFT, PASTURE, POND_WATER, YARD } from './map.js';
import { animalSprite, itemSprite } from './art.js';
import { KIND } from './scene.js';
import { clamp, easeOutBack, rand } from './stage.js';

const CAP = { ga: 6, cuu: 3, heo: 3 }, DEFAULT_CAP = 2; // a huge herd stays cheap to draw and easy to read
// Legs as parts of the whole picture: left, right, hip, foot. Neighbours in the list step in turn.
const LEGS = {
  cow: [[0.15, 0.34, 0.8, 0.94], [0.37, 0.56, 0.78, 1], [0.685, 0.87, 0.74, 0.88]],
  sheep: [[0.22, 0.4, 0.83, 0.94], [0.42, 0.62, 0.84, 1], [0.68, 0.88, 0.75, 0.89]],
  pig: [[0.16, 0.37, 0.82, 0.93], [0.4, 0.63, 0.81, 1], [0.7, 0.92, 0.75, 0.9]],
  hen: [[0.15, 0.43, 0.86, 0.96], [0.43, 0.73, 0.86, 1]],
  cut: [[0.4, 0.53, 0.75, 0.87], [0.53, 0.68, 0.74, 0.84]],
  ngong: [[0.41, 0.55, 0.79, 0.96], [0.55, 0.72, 0.79, 0.94]],
  gatay: [[0.4, 0.59, 0.78, 0.98], [0.62, 0.84, 0.77, 0.97]],
  de: [[0.32, 0.46, 0.72, 0.91], [0.11, 0.26, 0.68, 0.93], [0.65, 0.79, 0.7, 0.94], [0.525, 0.65, 0.71, 0.98]],
  trau: [[0.235, 0.4, 0.68, 0.89], [0.11, 0.235, 0.68, 0.89], [0.595, 0.76, 0.69, 0.92], [0.42, 0.585, 0.7, 0.96]],
  alpaca: [[0.355, 0.47, 0.72, 0.92], [0.23, 0.355, 0.7, 0.95], [0.63, 0.76, 0.73, 0.96], [0.51, 0.63, 0.74, 1]],
  huou: [[0.35, 0.53, 0.66, 0.94], [0.2, 0.35, 0.66, 0.98], [0.69, 0.84, 0.64, 0.99], [0.59, 0.69, 0.64, 1]],
};
// kind: [drawing in the sprite sheet or null, width, units per second, where they live, looks right]
const LOOK = {
  ga: ['hen', 27, 0.75, YARD, false], bo: ['cow', 60, 0.5, YARD, false], cuu: ['sheep', 44, 0.45, YARD, false], heo: ['pig', 44, 0.5, PASTURE, false],
  vit: ['duck', 40, 0.4, POND_WATER, false], cut: [null, 21, 0.6, PASTURE, true], ngong: [null, 34, 0.6, PASTURE, true], gatay: [null, 48, 0.6, PASTURE, true],
  de: [null, 50, 0.6, PASTURE, true], trau: [null, 80, 0.5, PASTURE, true], alpaca: [null, 48, 0.55, PASTURE, true], huou: [null, 58, 0.7, PASTURE, true],
  tho: [null, 28, 0, PASTURE, true], tam: [null, 32, 0, PASTURE, true], ong: [null, 17, 0, PASTURE, true], // these stay where they are
};
export const buffalo = (pictures) => pictures.file(animalSprite('trau'), LEGS.trau);

export function createHerd({ stage, cat }) {
  const { pictures } = stage, animals = new Map(); // server animal id -> how it stands in the scene

  // of some random spots in an area, the one farthest from the animals already there
  function roomiest([x0, z0, x1, z1]) {
    let spot = [x0, z0], best = -1;
    for (let attempt = 0; attempt < 40; attempt++) {
      const x = rand(x0, x1), z = rand(z0, z1), gap = Math.min(Infinity, ...[...animals.values()].map((a) => Math.hypot(x - a.x, z - a.z)));
      if (gap > best) { spot = [x, z]; best = gap; }
    }
    return spot;
  }
  function spawn(kind, index) {
    const [frame, width, speed, area, right] = LOOK[kind], [x, z] = roomiest(area);
    const pic = frame ? pictures.frame(frame, LEGS[frame]) : pictures.file(animalSprite(kind), LEGS[kind]);
    return { kind, pic, w: width * (index % 2 ? 1 : 0.92), speed, area, right, x, z, tx: x, tz: z, wait: rand(0, 3), left: Math.random() < 0.5, walk: { phase: rand(0, 6), stride: 0 }, grow: 0, status: 'fed', needs: null };
  }

  function sync(me) {
    const want = new Map(), seen = {};
    for (const an of me.animals || []) { seen[an.kind] = (seen[an.kind] || 0) + 1; if (LOOK[an.kind] && seen[an.kind] <= (CAP[an.kind] ?? DEFAULT_CAP)) want.set(an.id, an); }
    for (const id of animals.keys()) if (!want.has(id)) animals.delete(id);
    const index = {};
    for (const [id, an] of want) {
      if (!animals.has(id)) { index[an.kind] = (index[an.kind] || 0) + 1; animals.set(id, spawn(an.kind, index[an.kind])); }
      const a = animals.get(id); a.status = an.ready_at == null ? 'hungry' : an.ready ? 'ready' : 'fed';
      a.needs = a.status === 'hungry' ? 'thucan' : a.status === 'ready' ? cat().animals[an.kind]?.product : null;
    }
  }

  function move(a, dt) {
    const dx = a.tx - a.x, dz = a.tz - a.z, d = Math.hypot(dx, dz);
    if (a.wait > 0) { a.wait -= dt; if (a.wait <= 0) { const [x0, z0, x1, z1] = a.area; a.tx = rand(x0, x1); a.tz = rand(z0, z1); } return 0; }
    if (d < 0.1) { a.wait = rand(2, 7); return 0; }
    const s = Math.min(d, a.speed * dt); a.x += dx / d * s; a.z += dz / d * s;
    if (Math.abs(dx) > 0.15 * d) a.left = dx < 0;
    return s;
  }
  // grown animals keep a body's width apart (less when their field is crowded), and stay inside it
  function spread() {
    const list = [...animals.values()].filter((a) => a.speed), crowd = new Map();
    for (const a of list) crowd.set(a.area, (crowd.get(a.area) || 0) + 1);
    for (const [area, count] of crowd) crowd.set(area, clamp(Math.sqrt((area[2] - area[0]) * (area[3] - area[1]) / count) * 0.8, 0.9, 1.8));
    list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), min = crowd.get(a.area);
      if (a.area !== b.area || d >= min || d < 1e-4) return;
      const k = (min - d) / d * 0.04; a.x -= dx * k; a.z -= dz * k; b.x += dx * k; b.z += dz * k;
    }));
    for (const a of list) { const [x0, z0, x1, z1] = a.area; a.x = clamp(a.x, x0, x1); a.z = clamp(a.z, z0, z1); }
  }

  function draw(a, w, h, time) {
    const flip = a.left === a.right;
    if (a.kind === 'ong') { // bees around their flowers
      stage.stand(pictures.frame('wildflowers'), a.x, a.z, 40, { sway: 0.5 });
      for (let i = 0; i < 3; i++) { const turn = time * 1.1 + i * 2.1; stage.float(a.pic, a.x + Math.cos(turn) * 0.8, 1.2 + Math.sin(time * 1.7 + i) * 0.25, a.z + Math.sin(turn) * 0.6, w); }
    } else if (a.kind === 'vit') { // swims
      for (let r = 0; r < 2; r++) { const q = (time * 0.4 + r / 2 + a.w) % 1; stage.mark(KIND.ring, a.x, a.z, w * (0.8 + q), w * (0.3 + q * 0.4), [0.85, 1, 1, 0.3 * (1 - q)]); }
      stage.stand(a.pic, a.x, a.z, w, { flip, shadow: 0 });
    } else stage.walker(a.pic, a.x, a.z, w, { flip, right: a.right, walk: a.walk });
    stage.touch(a.x, a.z, w + 6, h + 6, { animal: a });
    const url = a.needs && itemSprite(a.needs);
    if (url) stage.float(pictures.badge(url), a.x, (h + 14) / LIFT, a.z, 19);
  }
  function update(dt, time) {
    spread();
    for (const a of animals.values()) {
      const moved = a.speed ? move(a, dt) : 0; a.grow = Math.min(1, a.grow + dt * 1.6);
      const w = a.w * Math.max(0.01, easeOutBack(a.grow));
      stage.step(a.walk, a.pic, w, moved, dt); draw(a, w, w * a.pic.h / a.pic.w, time);
    }
  }
  return { sync, update, animals };
}
