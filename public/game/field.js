// The plots: tilled earth, what grows on it, and the small labels above. A plot object mirrors one plot of the server.
import { LIFT } from './map.js';
import { cropSprite } from './art.js';
import { easeOutBack, rand, random, rgb } from './stage.js';

const PLOT = [68, 45], SEEDLING = 'assets/crops-v3/seedling.png';
const DRY = [1.06, 1.02, 0.98, 1], WET = [0.62, 0.6, 0.66, 1];
// Fruit trees drawn from the two orchard trees of the scene, with their fruit in another colour; the rest have a file of
// their own. Before there is fruit, the fruit takes the colour of the leaves.
export const ORCHARD = { tao: ['apple', null], cam: ['apple', [255, 150, 30]], dao: ['apple', [255, 160, 140]], anhdao: ['apple', [200, 24, 60]], thanhlong: ['apple', [236, 70, 130]], chanh: ['pear', [214, 226, 60]], xoai: ['pear', [255, 178, 46]] };
const LEAF = [122, 150, 48];

export function createField({ stage, tagsEl, place, sfx, serverNow, catalog, fmtClock }) {
  const { pictures, emit } = stage, plots = [];

  // Earth made of the crumbs that the seedling is painted on, so that it matches every crop.
  const earth = [1, 2, 3].map((seed) => pictures.drawn(`earth${seed}`, 252, 168, async (g, w, h, image) => {
    const rnd = random(seed * 91), from = await image(SEEDLING), [c, cg] = canvasOf(from.naturalWidth, from.naturalHeight);
    cg.drawImage(from, 0, 0); const px = cg.getImageData(0, 0, c.width, c.height), d = px.data;
    let x0 = c.width, x1 = 0, y0 = c.height, y1 = 0;
    for (let i = 0; i < d.length; i += 4) { // keep the brown crumbs only
      if (d[i + 3] < 200 || d[i] < d[i + 1] * 1.12) { d[i + 3] = 0; continue; }
      const x = i / 4 % c.width, y = Math.floor(i / 4 / c.width); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    cg.putImageData(px, 0, 0);
    const box = (inset, r) => { g.beginPath(); g.roundRect(inset, inset, w - inset * 2, h - inset * 2, r); };
    g.save(); box(5, 30); g.clip(); g.fillStyle = '#6b3d1f'; g.fillRect(0, 0, w, h);
    const mw = 78, mh = mw * (y1 - y0) / (x1 - x0);
    for (let row = 0; row < 6; row++) {
      for (let i = -1; i < 5; i++) { const x = (i + (row % 2) * 0.5) * 56 + rnd() * 14 - 10, y = row * 31 - 8 + rnd() * 5, flip = rnd() < 0.5; g.save(); g.translate(x + mw / 2, y); g.scale(flip ? -1 : 1, 1); g.drawImage(c, x0, y0, x1 - x0, y1 - y0, -mw / 2, 0, mw, mh); g.restore(); }
      const s = g.createLinearGradient(0, row * 31 + 12, 0, row * 31 + 27); s.addColorStop(0, 'rgba(60,30,12,0)'); s.addColorStop(0.6, 'rgba(60,30,12,.26)'); s.addColorStop(1, 'rgba(60,30,12,0)'); g.fillStyle = s; g.fillRect(0, row * 31 + 12, w, 15); // furrow
    }
    g.fillStyle = 'rgba(122,74,40,.34)'; g.fillRect(0, 0, w, h); // calms the crumbs, so that what grows stands out
    g.restore(); for (const [wide, dark] of [[16, 0.12], [9, 0.18], [4, 0.25]]) { g.lineWidth = wide; g.strokeStyle = `rgba(62,30,12,${dark})`; box(7, 28); g.stroke(); }
    for (let i = 0; i < 110; i++) { // grass leaning over the edge
      const side = i % 4, t = rnd(), x = side < 2 ? 14 + t * (w - 28) : side === 2 ? 8 : w - 8, y = side === 0 ? 10 : side === 1 ? h - 3 : 14 + t * (h - 24), l = 7 + rnd() * 9;
      g.strokeStyle = ['#7f9b2b', '#9db438', '#6b8a24', '#b3c446'][i % 4]; g.lineWidth = 2 + rnd() * 1.6; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 9, y - l); g.stroke();
    }
  }));

  const orchardTree = (id, ripe) => pictures.drawn(`${id}:${ripe}`, 230, 241, async (g, w, h, image) => {
    const [frame, color] = ORCHARD[id], sheet = await image('assets/scene/sprites.webp'); g.drawImage(sheet, ...(frame === 'apple' ? [720, 6, 230, 241] : [956, 6, 226, 239]), 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h), d = px.data, to = ripe ? color : LEAF; if (!to) return;
    for (let i = 0; i < w * h * 4 * 0.76; i += 4) {
      const r = d[i], gr = d[i + 1], b = d[i + 2], fruit = frame === 'apple' ? r - gr > 62 && gr < 130 && r > 120 && gr - b < 34 : r > 150 && gr > 125 && r > gr * 1.02 && b < 120;
      if (!fruit) continue;
      const light = frame === 'apple' ? (r * 0.6 + gr * 0.4) / 135 : (r * 0.5 + gr * 0.5) / 195; for (let q = 0; q < 3; q++) d[i + q] = Math.min(255, to[q] * light);
    }
    g.putImageData(px, 0, 0);
  });
  /** The drawing of a crop: stage is 'seed', 'grow' or 'ripe'. */
  function drawingOf(id, tree, stageName) {
    if (stageName === 'seed') return pictures.file(SEEDLING);
    if (!tree) return pictures.file(cropSprite(id, stageName));
    return ORCHARD[id] ? orchardTree(id, stageName === 'ripe') : pictures.file(`assets/art/trees/${id}.png`);
  }

  function make(i, [x, z]) {
    const tag = document.createElement('div'); tag.className = 'tag'; tag.hidden = true; tagsEl.appendChild(tag);
    const plot = { i, x, z, tag, visible: true, marker: null, state: 'empty', stage: null, cropKey: null, isTree: false, fruits: 0, serverReady: false, watered: false, plantedAt: 0, readyAt: 0, dur: 1, pending: null, busy: false, pop: 1, out: 0, gone: null, birth: 1, wet: 0 };
    plots.push(plot); return plot;
  }

  /** Takes over what the server says about a plot; `first` skips the show. */
  function apply(p, v, first) {
    const had = p.cropKey, wasWatered = p.watered;
    if (v.crop) {
      p.cropKey = v.crop; p.isTree = !!v.tree; p.plantedAt = v.plantedAt / 1000;
      p.readyAt = (v.readyAt ?? v.plantedAt) / 1000; p.dur = Math.max(1, p.readyAt - p.plantedAt);
      p.serverReady = !!v.ready; p.watered = !!v.watered; p.fruits = v.fruits || 0;
      if (p.state === 'empty') { p.state = 'growing'; p.stage = null; p.out = 0; }
      else if (p.state === 'ripe' && !p.serverReady && p.isTree) { p.state = 'growing'; p.stage = null; }
      if (!first && !had) { emit(p.x, 0.4, p.z, 0x8a5a32, 22, { speed: 2.2, up: 3, size: 0.16, spread: 0.8 }); sfx.plant(); }
      if (!first && had && !wasWatered && p.watered) { emit(p.x, 0.6, p.z, 0x9fe0ff, 20, { speed: 1.2, up: 2.5, grav: -1, life: 1, size: 0.14, spread: 0.9 }); sfx.water(); }
    } else if (had) {
      if (!first) {
        emit(p.x, 0.8, p.z, 0xffc23a, 20, { speed: 2.5, up: 4, size: 0.18, spread: 0.7 }); emit(p.x, 0.8, p.z, 0x7fc44a, 14, { speed: 2, up: 3, size: 0.14, spread: 0.7 });
        p.out = 1; p.gone = drawingOf(had, p.isTree, 'ripe'); sfx.harvest();
      }
      Object.assign(p, { state: 'empty', stage: null, cropKey: null, watered: false, isTree: false, fruits: 0, serverReady: false });
    }
    if (first) p.wet = p.watered ? 1 : 0;
  }

  function grow(p, n, dt, hover) {
    // Cây thường chín khi đồng hồ tới readyAt; cây ăn quả chỉ chín khi server báo còn quả.
    const part = (n - p.plantedAt) / p.dur, ripe = p.serverReady || (!p.isTree && n >= p.readyAt), stageName = ripe ? 'ripe' : part < 0.3 ? 'seed' : 'grow';
    if (stageName !== p.stage) {
      p.stage = stageName; p.pop = 0;
      if (ripe && p.state !== 'ripe') { p.state = 'ripe'; sfx.ripe(); emit(p.x, 1, p.z, 0xfff2a0, 14, { speed: 1, up: 2, grav: -0.5, life: 1.2, size: 0.15, spread: 0.8 }); }
    }
    p.pop = Math.min(1, p.pop + dt * 2.6);
    const pic = drawingOf(p.cropKey, p.isTree, p.stage), full = p.isTree ? 78 : 62, size = p.stage === 'seed' ? 30 : p.stage === 'grow' ? full * (0.62 + 0.3 * Math.min(1, (part - 0.3) / 0.7)) : full;
    const w = Math.min(size, size * 1.02 * pic.w / pic.h) * (0.55 + 0.45 * easeOutBack(p.pop)), h = w * pic.h / pic.w, bright = hover ? 1.18 : 1;
    stage.contact(p.x, p.z + 0.35, w * 0.42, 0.42);
    stage.stand(pic, p.x, p.z + (p.isTree ? 0.35 : 0.62), w, { sway: p.stage === 'seed' ? 0.3 : 0.75, tint: hover ? [bright, bright, bright, 1] : undefined });
    if (p.state === 'ripe' && Math.random() < dt * 1.2) emit(p.x + rand(-0.9, 0.9), rand(0.8, 1.8), p.z + 0.7, 0xfff6b0, 1, { speed: 0.1, up: 0.6, grav: -0.3, life: 1, size: 0.13, spread: 0 });
    return h;
  }

  function label(p, n) {
    let text = '', cls = 'tag';
    if (p.state === 'growing') { text = fmtClock(Math.max(0, Math.ceil(p.readyAt - n))); cls = p.watered ? 'tag wet' : 'tag'; }
    else if (p.state === 'ripe' && p.isTree) { text = `${catalog().trees[p.cropKey]?.emoji || '🍎'} ×${p.fruits}`; cls = 'tag fruit'; } // ô chín: lấp lánh, không cần nhãn
    if (!text) { if (!p.tag.hidden) { p.tag.hidden = true; p.tag.dataset.t = ''; } return; }
    p.tag.hidden = false;
    if (p.tag.dataset.t !== text + cls) { p.tag.className = cls; p.tag.textContent = text; if (p.state === 'growing') p.tag.insertAdjacentHTML('afterbegin', '<span class="drop"></span>'); p.tag.dataset.t = text + cls; }
    place(p.tag, stage.toScreen(p.x, 0, p.z + 1.05)); // on the front edge, where it covers nothing of the row behind
  }

  function update(dt, time, hovered) {
    const n = serverNow() / 1000, soak = 1 - Math.exp(-2.6 * dt); // watered earth darkens gradually, then dries out the same way
    for (const p of plots) {
      if (!p.visible) { if (!p.tag.hidden) p.tag.hidden = true; continue; }
      p.birth = Math.min(1, p.birth + dt * 2); p.wet += ((p.watered ? 1 : 0) - p.wet) * soak;
      const k = p.birth < 1 ? Math.max(0.01, easeOutBack(p.birth)) : 1, light = hovered === p ? 1.16 : 1, tint = DRY.map((v, i) => (i < 3 ? (v + (WET[i] - v) * p.wet) * light : 1));
      stage.lay(earth[(p.i * 7) % 3], p.x, p.z, PLOT[0] * k, PLOT[1] * k, tint, p.i % 2 ? Math.PI : 0);
      stage.touch(p.x, p.z, PLOT[0] + 2, PLOT[1] + 1, { plot: p }, true);
      let h = 0;
      if (p.state !== 'empty') h = grow(p, n, dt, hovered === p);
      else if (p.out > 0) { p.out -= dt * 4.5; const s = Math.max(0.01, p.out); if (p.gone) stage.stand(p.gone, p.x, p.z + 0.62, 58 * s, { lift: (1 - s) * 18 }); } // the harvested crop pops up and shrinks away
      if (p.marker) { const y = (Math.max(h, 26) + 10 + Math.abs(Math.sin(time * 4)) * 6) / LIFT; stage.float(pointer, p.x, y, p.z + 0.3, 15, 0, rgb(p.marker)); }
      label(p, n);
    }
  }
  const pointer = pictures.drawn('pointer', 40, 44, (g) => { g.fillStyle = '#fff'; g.strokeStyle = 'rgba(70,45,20,.75)'; g.lineWidth = 4; g.lineJoin = 'round'; g.beginPath(); g.moveTo(5, 6); g.lineTo(35, 6); g.lineTo(20, 38); g.closePath(); g.fill(); g.stroke(); });
  return { plots, make, apply, update };
}

function canvasOf(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; }
