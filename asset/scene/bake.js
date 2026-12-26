// Runs in a browser page (scripts/bake-scene.mjs) after shapes.js and snap.js.
// The results are pictures without transparency, because browsers may change colours under transparent pixels:
//   farm.webp    the painting with the whole windmill in it
//   ground.webp  the painting with everything that stands on the ground taken away
//   water.webp   the water alone, spread under its banks
//   depth.webp    R height above the ground in pixels, G how much wind moves it, B thickness
//   masks.webp    R object or ground, G water, B distance down from the bank above
//   flow.webp    half size: R, G direction of the water (128 = still), B water with a wide soft edge
//   stream.webp   half size: R * 256 + G = 8 * way along the stream, B = way across it / 3 + 128
//   near.webp     1/8 size: tallest height that can shift over this place on screen
const W = 1586, H = 992, REACH = 40;
const limit = (v, a, b) => Math.max(a, Math.min(b, v));
const sheet = (w = W, h = H) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; };
const trace = (g, points) => { g.beginPath(); points.forEach((q) => g.lineTo(q[0], q[1])); g.closePath(); };

// Where an object touches the ground at column x: `base` is one y, or a line of points.
function baseAt(base, x) {
  if (typeof base === 'number') return base;
  const line = base[0][0] <= base.at(-1)[0] ? base : [...base].reverse();
  if (x <= line[0][0]) return line[0][1];
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = line[i], [bx, by] = line[i + 1];
    if (x <= bx) return ay + (by - ay) * (x - ax) / Math.max(0.001, bx - ax);
  }
  return line.at(-1)[1];
}

// Fills the transparent parts of a picture from what surrounds them: average down to 2 pixels, then back up.
function fill(canvas) {
  const g = canvas.getContext('2d'), image = g.getImageData(0, 0, canvas.width, canvas.height);
  const first = new Float32Array(canvas.width * canvas.height * 4);
  for (let k = 0; k < first.length; k += 4) {
    const solid = image.data[k + 3] > 250 ? 1 : 0;
    for (let q = 0; q < 3; q++) first[k + q] = image.data[k + q] * solid;
    first[k + 3] = solid;
  }
  const levels = [{ w: canvas.width, h: canvas.height, a: first }];
  while (Math.min(levels.at(-1).w, levels.at(-1).h) > 2) {
    const p = levels.at(-1), w = Math.ceil(p.w / 2), h = Math.ceil(p.h / 2), a = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0, 0];
      for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const k = (Math.min(p.h - 1, y * 2 + j) * p.w + Math.min(p.w - 1, x * 2 + i)) * 4;
        for (let q = 0; q < 4; q++) sum[q] += p.a[k + q];
      }
      const m = sum[3] > 1 ? 1 / sum[3] : 1;
      for (let q = 0; q < 4; q++) a[(y * w + x) * 4 + q] = sum[q] * m;
    }
    levels.push({ w, h, a });
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const p = levels[l], u = levels[l + 1];
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const k = (y * p.w + x) * 4, have = p.a[k + 3];
      if (have >= 1) continue;
      const fx = Math.max(0, (x - 0.5) / 2), fy = Math.max(0, (y - 0.5) / 2), i = Math.min(u.w - 1, fx | 0), j = Math.min(u.h - 1, fy | 0);
      const i1 = Math.min(u.w - 1, i + 1), j1 = Math.min(u.h - 1, j + 1), a = fx - i, b = fy - j;
      for (let q = 0; q < 3; q++) {
        const top = u.a[(j * u.w + i) * 4 + q] * (1 - a) + u.a[(j * u.w + i1) * 4 + q] * a;
        const low = u.a[(j1 * u.w + i) * 4 + q] * (1 - a) + u.a[(j1 * u.w + i1) * 4 + q] * a;
        p.a[k + q] += (top * (1 - b) + low * b) * (1 - have);
      }
      p.a[k + 3] = 1;
    }
  }
  for (let k = 0; k < first.length; k += 4) { for (let q = 0; q < 3; q++) image.data[k + q] = first[k + q]; image.data[k + 3] = 255; }
  g.globalCompositeOperation = 'source-over'; g.putImageData(image, 0, 0);
  return canvas;
}

// Height, wind and thickness of every pixel. Pieces in front overwrite those behind.
function relief(mill) {
  const height = new Float32Array(W * H), wind = new Float32Array(W * H), thick = new Float32Array(W * H), id = new Uint16Array(W * H);
  const [, og] = sheet(), [solid, sg] = sheet();
  const front = (o) => (typeof o.base === 'number' ? (o.top ? -1 : o.base) : Math.max(...o.base.map((q) => q[1])));
  const order = OBJECTS.map((o, i) => [front(o), i, o]).sort((a, b) => a[0] - b[0]);
  for (const [, i, o] of order) {
    const xs = o.box ? [o.box[0], o.box[2]] : o.p.map((q) => q[0]), ys = o.box ? [o.box[1], o.box[3]] : o.p.map((q) => q[1]);
    const x0 = limit(Math.floor(Math.min(...xs)) - 1, 0, W - 1), y0 = limit(Math.floor(Math.min(...ys)) - 1, 0, H - 1);
    const w = limit(Math.ceil(Math.max(...xs)) + 2, 1, W) - x0, h = limit(Math.ceil(Math.max(...ys)) + 2, 1, H) - y0;
    if (w < 1 || h < 1) continue;
    og.clearRect(x0, y0, w, h);
    if (o.mask) og.drawImage(o.mask, 0, 0);
    else { trace(og, o.p); og.fillStyle = '#fff'; og.fill(); trace(sg, o.p); sg.fill(); }
    const d = og.getImageData(x0, y0, w, h).data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] < 128) continue;
      const k = (y + y0) * W + x + x0, v = o.top || Math.max(1, baseAt(o.base, x + x0) - y - y0);
      height[k] = v; wind[k] = (o.sway || 0) * limit(v / 60, 0.1, 1); thick[k] = o.d; id[k] = i + 1;
    }
  }
  sg.drawImage(mill, 0, 0);
  const inside = id.slice(), before = height.slice();
  // one more pixel around each object, so its soft edge moves with it
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    if (inside[k]) continue;
    for (const d of [1, -1, W, -W]) if (inside[k + d]) {
      height[k] = before[k + d] + (d === W ? 1 : d === -W ? -1 : 0); wind[k] = wind[k + d]; thick[k] = thick[k + d];
      break;
    }
  }
  return { height, wind, thick, id, solid };
}

// Blue-green pixels inside the river, the fall and the pond.
function findWater(px, id) {
  const [, zg] = sheet();
  zg.strokeStyle = zg.fillStyle = '#fff'; zg.lineWidth = 74; zg.lineJoin = zg.lineCap = 'round';
  zg.beginPath(); WATER.river.forEach((q) => zg.lineTo(...q)); zg.stroke();
  trace(zg, WATER.pond); zg.fill(); zg.lineWidth = 26; zg.stroke(); zg.fillRect(56, 596, 58, 70);
  const zone = zg.getImageData(0, 0, W, H).data, wet = new Uint8Array(W * H);
  for (let k = 0; k < W * H; k++) {
    const r = px[k * 4], g = px[k * 4 + 1], b = px[k * 4 + 2];
    wet[k] = zone[k * 4 + 3] > 127 && id[k] === 0 && b - r > 22 && g - r > 22 && b > g * 0.74 ? 1 : 0;
  }
  for (let y = 598; y < 682; y++) for (let x = 36; x < 130; x++) { // the white of the fall
    const k = y * W + x, r = px[k * 4], b = px[k * 4 + 2];
    if (id[k] === 0 && b > 150 && b >= r - 4 && (y > 650 || (x > 60 && x < 108))) wet[k] = 1;
  }
  for (let n = 0; n < 2; n++) {
    const s = wet.slice();
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const k = y * W + x;
      if (!zone[k * 4 + 3] || id[k]) continue;
      let count = 0;
      for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) count += s[k + j * W + i];
      wet[k] = count >= 5 ? 1 : 0;
    }
  }
  return { zone, wet };
}

// How far each water pixel lies below the bank above it, smoothed sideways.
function bankDistance(wet) {
  const down = new Float32Array(W * H), up = new Int16Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = y * W + x; up[x] = wet[k] ? Math.min(250, up[x] + 1) : 0; down[k] = up[x]; }
  for (let n = 0; n < 3; n++) for (let y = 0; y < H; y++) {
    const row = down.slice(y * W, y * W + W);
    for (let x = 0; x < W; x++) {
      const k = y * W + x;
      if (!wet[k]) continue;
      let sum = 0, count = 0;
      for (let i = -7; i <= 7; i++) if (x + i >= 0 && x + i < W && wet[k + i]) { sum += row[x + i]; count++; }
      down[k] = sum / count;
    }
  }
  return down;
}

// Direction of the water at a point, and the point's place along and across the stream.
function current(x, y) {
  if (y > 652 && x < 400 && x > 34) { // the pond: away from the fall
    const dx = x - 86, dy = (y - 640) * 1.6, l = Math.hypot(dx, dy) || 1, speed = limit(1 - l / 420, 0.12, 1) * 0.55;
    return [dx / l * speed, dy / l * speed, l, Math.atan2(dy, dx) * 90];
  }
  if (y > 600 && x < 130) return [0, 1, 0, 0];
  const river = WATER.river;
  let fx = 0, fy = 0, run = 0, along = 0, across = 0, weight = 0;
  for (let i = 0; i < river.length - 1; i++) {
    const [a, b] = river[i], [c, d] = river[i + 1], l = Math.hypot(c - a, d - b);
    const t = limit(((x - a) * (c - a) + (y - b) * (d - b)) / l ** 2, 0, 1), q = Math.hypot(x - a - (c - a) * t, y - b - (d - b) * t);
    const near = 1 / (q * q + 30), close = near * near;
    fx += (c - a) / l * near; fy += (d - b) / l * near;
    along += (run + t * l) * close; across += ((x - a) * -(d - b) + (y - b) * (c - a)) / l * close; weight += close; run += l;
  }
  const l = Math.hypot(fx, fy) || 1;
  return [fx / l * 0.8, fy / l * 0.8, along / weight, across / weight];
}

const opaque = (w, h, at) => {
  const [c, g] = sheet(w, h), image = g.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = (y * w + x) * 4, v = at(x, y);
    image.data[k] = v[0]; image.data[k + 1] = v[1]; image.data[k + 2] = v[2]; image.data[k + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  return c.toDataURL('image/webp', 1); // quality 1 keeps every number exact, and is a third smaller than PNG
};

async function bake(mapUrl, spritesUrl) {
  const load = async (src) => { const image = new Image(); image.src = src; await image.decode(); return image; };
  const [map, sprites] = await Promise.all([load(mapUrl), load(spritesUrl)]);
  const [art, ag] = sheet(); ag.drawImage(map, 0, 0);
  snapOutlines(OBJECTS, ag.getImageData(0, 0, W, H).data, W, H);
  // a whole windmill body stands in for the one whose sails are painted on: the game turns its own sails
  const k = 176 / 223, mw = 223 * k, mh = 270 * k, mx = 1415 - mw / 2, my = 210 - mh, [mill, mg] = sheet();
  for (const g of [ag, mg]) g.drawImage(sprites, 6, 6, 223, 270, mx, my, mw, mh);
  OBJECTS.push({ mask: mill, base: 206, d: 60, box: [mx, my, mx + mw, my + mh] });

  const { height, wind, thick, id, solid } = relief(mill);
  const [ground, bg] = sheet();
  bg.drawImage(art, 0, 0); bg.globalCompositeOperation = 'destination-out';
  for (const [a, b] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) bg.drawImage(solid, a, b);
  fill(ground);

  const { zone, wet } = findWater(ag.getImageData(0, 0, W, H).data, id), down = bankDistance(wet);
  const [wetMask, wg] = sheet(), wi = wg.createImageData(W, H);
  for (let i = 0; i < W * H; i++) { wi.data[i * 4] = wi.data[i * 4 + 1] = wi.data[i * 4 + 2] = 255; wi.data[i * 4 + 3] = wet[i] * 255; }
  wg.putImageData(wi, 0, 0);
  const soft = (radius) => { const [, g] = sheet(); g.filter = `blur(${radius}px)`; g.drawImage(wetMask, 0, 0); return g.getImageData(0, 0, W, H).data; };
  const edge = soft(0.8), wide = soft(5);
  const [water, pg] = sheet();
  pg.drawImage(art, 0, 0); pg.globalCompositeOperation = 'destination-in'; pg.drawImage(wetMask, 0, 0);
  fill(water);

  const byte = (v) => limit(Math.round(v), 0, 255), at = (x, y) => y * W + x;
  const flowAt = (x, y) => (zone[at(x, y) * 4 + 3] ? current(x, y) : [0, 0, 0, 0]);
  const nw = Math.ceil(W / 8), nh = Math.ceil(H / 8), tall = new Float32Array(nw * nh);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const n = (y >> 3) * nw + (x >> 3); tall[n] = Math.max(tall[n], height[at(x, y)]); }
  const reach = Math.ceil(REACH / 8);
  return {
    'farm.webp': art.toDataURL('image/webp', 0.93),
    'ground.webp': ground.toDataURL('image/webp', 0.8),
    'water.webp': water.toDataURL('image/webp', 0.8),
    'depth.webp': opaque(W, H, (x, y) => [byte(height[at(x, y)]), byte(wind[at(x, y)] * 255), byte(thick[at(x, y)])]),
    'masks.webp': opaque(W, H, (x, y) => [id[at(x, y)] ? 255 : 0, edge[at(x, y) * 4 + 3], down[at(x, y)]]),
    'flow.webp': opaque(W / 2, H / 2, (x, y) => { const f = flowAt(x * 2 + 1, y * 2 + 1); return [byte(128 + f[0] * 120), byte(128 + f[1] * 120), wide[at(x * 2 + 1, y * 2 + 1) * 4 + 3]]; }),
    'stream.webp': opaque(W / 2, H / 2, (x, y) => { const f = flowAt(x * 2 + 1, y * 2 + 1), v = Math.round(f[2] * 8); return [v >> 8, v & 255, byte(f[3] / 3 + 128)]; }),
    'near.webp': opaque(nw, nh, (x, y) => {
      let most = 0;
      for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) if (x + i >= 0 && x + i < nw && y + j >= 0 && y + j < nh) most = Math.max(most, tall[(y + j) * nw + x + i]);
      return [byte(most), 0, 0];
    }),
  };
}
