import * as THREE from '../vendor/0.149.0/three.module.js';
import { net, serverNow, api } from './net.js';
import { store, refresh, act as doAct, subscribe } from './store.js';
import { itemSprite, animalSprite, luxurySprite } from './art.js';
import { createSoil, DRY, WET } from './soil.js';
import { createPaint } from './paint.js';
import { createProps } from './props.js';
import { createPicture } from './picture.js';
import { BED_PLOTS, CART, GALLERY, GATE, HOME, LANE, MILL_X, MILL_Z, PICTURE, PLOT_SCALE, POND, POND_WATER, ROAD_W, ROAD_X, STALL, STOP_Z, bedPlot, occupied, pixelAt, pixels } from './map.js';
import { renderExtra } from './sheets.js';
import { createStations } from './stations.js';
import { GRID, ROWS, STREET_PATHS, createLayout, inDistrict, isLand, spanCenter } from './layout.js';
import { createHerd } from './herd.js';
const $ = s => document.querySelector(s);
function showDialog(overlay, focus) {
  if (overlay.hidden) overlay._returnFocus = document.activeElement;
  overlay.hidden = false;
  focus.focus();
}
function hideDialog(overlay, fallback) {
  if (overlay.hidden) return;
  overlay.hidden = true;
  const target = overlay._returnFocus;
  (target?.isConnected && target !== document.body && !target.closest('[hidden]') ? target : $(fallback))?.focus();
}
window.addEventListener('keydown', e => {
  const overlay = [$('#prodSheet'), $('#store')].find(el => !el.hidden);
  if (!overlay) return;
  if (e.key === 'Escape') { e.preventDefault(); hideDialog(overlay, overlay.id === 'store' ? '#khoBtn' : '#bMore'); return; }
  if (e.key !== 'Tab') return;
  const controls = [...overlay.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]')].filter(el => el.getClientRects().length);
  if (!controls.length) return;
  const first = controls[0], last = controls.at(-1);
  if (e.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
});
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
if (THREE.ColorManagement) THREE.ColorManagement.legacyMode = false;

// ================= Layout constants and crop looks (rules live on the server) =================
let MILL_LEVEL = 10; // đọc lại từ catalog (coixay.level) khi tải xong
const FAR = 62; // how far down the road the truck starts
const PLOT_CAP = 96; // every plot the server can grant (MAX_PLOTS): 36 in the four beds, then farm blocks of 12
// 36 cây trồng dùng 10 họ mô hình (+ cây ăn quả); mỗi cây có màu quả riêng.
const FAMILY = {
  luami: ['wheat'], gao: ['wheat', 0xe8d98a], me: ['wheat', 0xc9b27a],
  ngo: ['corn'], mia: ['corn', 0x8dbf4a], huongduong: ['corn', 0xf6c21c],
  carot: ['carrot'], khoaitay: ['carrot', 0xd9b26f], hanhtay: ['carrot', 0xd9a0c8], toi: ['carrot', 0xf3efe6], gung: ['carrot', 0xd9b872],
  khoailang: ['carrot', 0xb0486e], dauphong: ['carrot', 0xd9b078], bapcai: ['brassica', 0x9ccf6a], bongcai: ['brassica', 0xf1eedc],
  tra: ['leafy', 0x6fa84a], rauthom: ['leafy', 0x5faa4a], sa: ['leafy', 0x9cc86a], cansa: ['leafy', 0x5a9a3c], hoahong: ['flower', 0xe0405a],
  bongvai: ['flower', 0xf6f2ea], nam: ['mushroom', 0xe8dcc0],
  bingo: ['pumpkin'], duahau: ['pumpkin', 0x4f9d4a], dualeo: ['vine', 0x6fb84a], cachua: ['berry', 0xe23b2e], catim: ['berry', 0x6a3a8c],
  ot: ['berry', 0xd93a2a], dautay: ['berry', 0xe0405a], nho: ['vine', 0x7a4aa0], caphe: ['berry', 0xc23b3b], cacao: ['berry', 0xb8742e],
  oliu: ['berry', 0x7c8a3c], dauxanh: ['berry', 0x7aa84a], thom: ['special', 0xe0b030], vani: ['vine', 0xd8d0a0],
};
const TREE_COL = { cam: 0xf28a1c, tao: 0xe0402e, xoai: 0xf2b532, thanhlong: 0xe0405a, chanh: 0xc8d84a, dua: 0x8a6a3a, saurieng: 0xc8b84a,
  quabo: 0x4f7a3a, dao: 0xf4a8a0, anhdao: 0xd93a6a, coc: 0x9cc84a, chuoi: 0xf2d230, quame: 0x8a5a2a };
const TROPICAL_TREES = new Set(['dua', 'chuoi']);
const DENSE_TREES = new Set(['xoai', 'saurieng', 'thanhlong']);
const cropColor = (id) => (FAMILY[id] && FAMILY[id][1]) ?? TREE_COL[id] ?? 0xf2b532;
const G = { seed: null, holdGold: null }; // seed: hạt đang chọn; holdGold: vàng hiển thị chờ xe tải đi khỏi

// ================= Renderer =================
const canvas = $('#c');
// Without WebGL there is no scene to draw: say so and offer the classic client instead of hanging on the loading card.
if (!(document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl'))) {
  $('#bootTitle').textContent = 'Thiết bị chưa hỗ trợ đồ họa 3D';
  const msg = $('#bootMsg'); msg.textContent = 'Bạn vẫn chơi được bằng bản cổ điển. ';
  const a = document.createElement('a'); a.href = '?view=2d'; a.textContent = 'Mở bản cổ điển'; msg.appendChild(a);
  throw new Error('webgl-unavailable');
}
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputEncoding = THREE.sRGBEncoding;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(18, 1, 5, 520);

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}
scene.background = canvasTex(4, 256, (g, w, h) => {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#5cb6ec'); gr.addColorStop(0.55, '#a6dcf6'); gr.addColorStop(1, '#e4f5fb');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
scene.fog = new THREE.Fog(0xd6eef8, 60, 150);

// Toon shading: three soft bands, like painted light and shade
const grad = new THREE.DataTexture(new Uint8Array([120, 195, 255]), 3, 1, THREE.RedFormat);
grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true;
const matCache = new Map();
function toon(color, extra) {
  if (!extra && matCache.has(color)) return matCache.get(color);
  const m = new THREE.MeshToonMaterial(Object.assign({ color, gradientMap: grad }, extra || {}));
  if (!extra) matCache.set(color, m);
  return m;
}
function mesh(geo, mat, x = 0, y = 0, z = 0, parent = scene, shadow = true) {
  const m = new THREE.Mesh(geo, typeof mat === 'number' ? toon(mat) : mat);
  m.position.set(x, y, z); m.castShadow = m.receiveShadow = shadow; parent.add(m); return m;
}
const box = (w, h, d, mat, x, y, z, parent) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent);
const toonFlat = c => { const k = 'flat' + c; if (!matCache.has(k)) matCache.set(k, toon(c, { flatShading: true })); return matCache.get(k); };

// ================= Lights =================
scene.add(new THREE.HemisphereLight(0xdcefff, 0x6f7f45, 0.5));
const sun = new THREE.DirectionalLight(0xffeccc, 1.15);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 90 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ================= Painted textures =================
const paint = createPaint({ THREE, canvasTex, toon });
const { planks } = paint;
const plaid = canvasTex(64, 64, (g, w, h) => {
  g.fillStyle = '#c8433a'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(120,20,20,.45)'; for (let i = 0; i < 64; i += 16) { g.fillRect(i, 0, 6, h); g.fillRect(0, i, w, 6); }
  g.fillStyle = 'rgba(255,255,255,.25)'; for (let i = 8; i < 64; i += 16) { g.fillRect(i, 0, 2, h); g.fillRect(0, i, w, 2); }
}, [2, 2]);
const windU = { value: 0 }; // seconds since start, shared by everything that sways or ripples
const sailTex = canvasTex(64, 128, (g, w, h) => {
  g.fillStyle = '#f5ecd9'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#a07a4e'; g.lineWidth = 3;
  for (let y = 0; y <= h; y += 21) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke(); g.strokeRect(1, 1, w - 2, h - 2);
});

// ================= Ground: the painted farm, and plain grass around it =================
const GS = 120;
const groundTex = canvasTex(1536, 1536, (g, w, h) => {
  const X = x => (x + GS / 2) / GS * w, Z = z => (z + GS / 2) / GS * h, U = w / GS;
  g.fillStyle = '#8a9b24'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) { // broad meadow colours: sunny yellow-green next to cooler shade
    const r = rand(30, 90), x = rand(0, w), y = rand(0, h), gr = g.createRadialGradient(x, y, 0, x, y, r), c = pick(['191,181,45', '120,144,32', '169,169,41', '109,134,35']);
    gr.addColorStop(0, `rgba(${c},.34)`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 900; i++) { // soft, low-contrast variation (no dark stains)
    const r = rand(10, 40), x = rand(0, w), y = rand(0, h);
    g.fillStyle = pick(['rgba(120,148,28,.12)', 'rgba(167,179,37,.12)', 'rgba(109,140,28,.1)']);
    g.beginPath(); g.ellipse(x, y, r, r * 0.7, rand(0, 3), 0, Math.PI * 2); g.fill();
  }
  g.lineCap = 'round';
  for (let i = 0; i < 34000; i++) { // painted blade strokes: yellow-green tips over darker roots, like a lush lawn
    const x = rand(0, w), y = rand(0, h), a = rand(-0.45, 0.45), l = rand(2.5, 6);
    g.strokeStyle = pick(['rgba(175,189,38,.55)', 'rgba(200,201,46,.45)', 'rgba(111,138,26,.5)', 'rgba(87,114,21,.4)', 'rgba(153,173,34,.5)']);
    g.lineWidth = rand(0.8, 1.4); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(a) * l, y - Math.cos(a) * l); g.stroke();
  }
  // the building meadow keeps its grass: only faint trails show where the lots are
  g.strokeStyle = 'rgba(190,160,98,.34)';
  STREET_PATHS.forEach(p => { g.lineWidth = 0.55 * U; g.beginPath(); p.pts.forEach(([x, z], i) => i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))); g.stroke(); });
  // the sandy lane that leaves the picture through the gate
  const x0 = X(ROAD_X - ROAD_W / 2), laneTop = Z(PICTURE[3] - 1.5);
  g.fillStyle = '#dba06c'; g.beginPath(); g.moveTo(x0, laneTop);
  for (let y = laneTop; y <= h; y += 6) g.lineTo(x0 + rand(-2, 2), y);
  for (let y = h; y >= laneTop; y -= 6) g.lineTo(x0 + ROAD_W * U + rand(-2, 2), y);
  g.fill();
  for (let i = 0; i < 900; i++) { g.fillStyle = pick(['rgba(204,150,84,.5)', 'rgba(238,186,130,.55)']); g.beginPath(); g.ellipse(x0 + rand(4, ROAD_W * U - 4), rand(laneTop, h), rand(1, 3), rand(0.8, 2), 0, 0, 7); g.fill(); }
});
const ground = mesh(new THREE.PlaneGeometry(GS, GS), paint.detailGround(toon(0xffffff, { map: groundTex }), GS / 5), 0, 0, 0, scene, false);
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
mesh(new THREE.PlaneGeometry(400, 300), 0x7f9f3c, 0, -0.06, 0, scene, false).rotation.x = -Math.PI / 2; // under the forest, past the painted ground

const picture = createPicture({ THREE, scene, time: windU, bounds: PICTURE, ground: 0xa8bc2a, lane: { x: ROAD_X, w: ROAD_W, color: 0xfbc076 } });

// ================= Pictures that stand or move, and invisible touch areas =================
const solids = []; // circles that scattered plants keep clear of {x,z,r}
const props = createProps({ THREE, scene, time: windU });
const stand = (name, x, z, w, r = 0, opts) => { props.add(name, x, z, w, opts); if (r) solids.push({ x, z: z - r * 0.6, r }); };
const MILL_AT = pixelAt(1415, 208), MILL_W = pixels(176); // covers the painted windmill, so that its sails can turn
stand('mill', ...MILL_AT, MILL_W);
const sails = props.sails(...MILL_AT, MILL_W);
const cart = props.actor('cart', pixels(96)); cart.position.set(CART[0], 0, CART[1]);
const ducks = [['duck', pixels(50), 0, 0], ['duckling', pixels(24), 1.5, 0.25], ['duckling', pixels(24), 2.3, 0]].map(([name, w, dx, dz]) => ({ m: props.actor(name, w), dx, dz }));
const touch = (geo, x, y, z, key) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ visible: false })); m.position.set(x, y, z); m.userData[key] = true; scene.add(m); return m; };
const stallHit = touch(new THREE.BoxGeometry(7, 4.4, 4), STALL[0], 2.2, STALL[1] - 2, 'stall');
const pondHit = touch(new THREE.CircleGeometry(1, 32), POND.x, 0.05, POND.z, 'pond');
pondHit.rotation.x = -Math.PI / 2; pondHit.scale.set(POND.rx, POND.rz, 1);

// Vertex-coloured toon material that sways above `base` height (trees, grass)
function swayMat(amp, base, tipShade = false) {
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad });
  m.onBeforeCompile = sh => {
    sh.uniforms.uTime = windU;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 wq = modelMatrix * vec4(position, 1.0);
      #ifdef USE_INSTANCING
        wq = modelMatrix * instanceMatrix * vec4(position, 1.0);
      #endif
      float sw = sin(uTime * 1.4 + wq.x * 0.45 + wq.z * 0.3) * ${amp.toFixed(3)} * max(position.y - ${base.toFixed(2)}, 0.0);
      transformed.x += sw; transformed.z += sw * 0.5;`);
    // grass: darker at the root, lighter at the tip
    if (tipShade) sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\n  vColor.rgb *= mix(0.52, 1.32, clamp(position.y * 2.2, 0.0, 1.0));');
  };
  m.customProgramCacheKey = () => `sway-${amp}-${base}-${tipShade}`; // otherwise tree and grass share one compiled shader
  return m;
}
const vcPlain = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad });

// ================= Delivery truck =================
const truck = (() => {
  const g = new THREE.Group(); g.position.set(ROAD_X, 0.03, FAR); g.rotation.y = Math.PI / 2; g.visible = false; scene.add(g); // drives up to the gate, then backs out
  const body = new THREE.Group(); g.add(body);
  const cab = 0x5aa9c9, white = 0xf6f1e6, wood = 0xa8743f, glass = 0x2f5466, steel = 0x8a9096;
  box(4.4, 0.25, 1.4, 0x3a3f47, 0.5, 0.55, 0, body);
  box(2.7, 0.15, 1.75, wood, -0.65, 0.75, 0, body);
  [-0.86, 0.86].forEach(z => box(2.7, 0.42, 0.08, wood, -0.65, 1.02, z, body));
  box(0.08, 0.42, 1.75, wood, -1.98, 1.02, 0, body);
  box(1.25, 1.1, 1.65, cab, 1.35, 1.3, 0, body);
  box(1.35, 0.12, 1.72, white, 1.35, 1.9, 0, body);
  box(0.95, 0.62, 1.55, cab, 2.42, 1.0, 0, body);
  box(0.05, 0.46, 1.32, glass, 1.99, 1.52, 0, body);
  [-0.83, 0.83].forEach(z => box(0.72, 0.42, 0.05, glass, 1.4, 1.5, z, body));
  box(0.06, 0.36, 1.1, steel, 2.91, 0.98, 0, body);
  box(0.16, 0.16, 1.7, steel, 2.95, 0.58, 0, body);
  [-0.55, 0.55].forEach(z => mesh(new THREE.SphereGeometry(0.11, 8, 6), 0xfff2b0, 2.92, 1.12, z, body));
  const wheels = [];
  [-1.15, 2.2].forEach(x => [-0.82, 0.82].forEach(z => {
    const pv = new THREE.Group(); pv.position.set(x, 0.4, z); g.add(pv);
    mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.3, 14), 0x2b2b2b, 0, 0, 0, pv).rotation.x = Math.PI / 2;
    box(0.36, 0.08, 0.32, 0xd9d9d9, 0, 0, 0, pv); // hub bar makes the spin visible
    wheels.push(pv);
  }));
  const hit = new THREE.Mesh(new THREE.BoxGeometry(5, 2.2, 2), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.set(0.5, 1.1, 0); hit.userData.truck = true; g.add(hit);
  return { g, body, wheels, state: 'away', t: 0, pay: 0, cargo: [], crates: [], bounce: 0 };
})();
const crateGeo = new THREE.BoxGeometry(0.5, 0.42, 0.5), crateTopGeo = new THREE.BoxGeometry(0.42, 0.06, 0.42);
function makeCrate(k) { const c = new THREE.Group(); mesh(crateGeo, 0x9a6a3e, 0, 0, 0, c); mesh(crateTopGeo, cropColor(k), 0, 0.22, 0, c); scene.add(c); return c; }

// ================= Flour mill (unlocks at MILL_LEVEL) =================
const MILL_POS = new THREE.Vector3(MILL_X, 0, MILL_Z);
const mill = (() => {
  const g = new THREE.Group(); g.position.copy(MILL_POS); g.rotation.y = -0.45; scene.add(g);
  const wood = 0x9a6a3e, dark = 0x6b4423;
  const frame = new THREE.Group(); g.add(frame);
  [[-0.9, -0.7], [0.9, -0.7], [-0.9, 0.7], [0.9, 0.7]].forEach(([x, z]) => box(0.22, 1.6, 0.22, wood, x, 0.8, z, frame));
  [-0.7, 0.7].forEach(z => box(2, 0.14, 0.14, dark, 0, 0.5, z, frame));
  box(2.3, 0.2, 1.9, toon(0xffffff, { map: planks('#a8743f', '#7d5228') }), 0, 1.68, 0, frame);
  [[-1.5, 1.1], [-1.75, 0.5]].forEach(([x, z]) => { mesh(new THREE.ConeGeometry(0.28, 0.9, 7), toon(0xe2b13c, { flatShading: true }), x, 0.45, z, frame); });
  const stones = new THREE.Group(); stones.position.y = 1.78; g.add(stones);
  mesh(new THREE.CylinderGeometry(0.88, 0.92, 0.32, 22), toon(0xb3ad9f, { flatShading: true }), 0, 0.16, 0, stones);
  const stone = new THREE.Group(); stone.position.y = 0.32; stones.add(stone);
  mesh(new THREE.CylinderGeometry(0.82, 0.84, 0.3, 22), toon(0xcbc5b7, { flatShading: true }), 0, 0.15, 0, stone);
  mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.32, 10), 0x5c564c, 0, 0.17, 0, stone);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; box(0.5, 0.04, 0.06, 0x9a9488, Math.cos(a) * 0.47, 0.31, Math.sin(a) * 0.47, stone).rotation.y = -a; }
  const hopper = new THREE.Group(); hopper.position.y = 2.75; g.add(hopper);
  [-0.7, 0.7].forEach(x => box(0.14, 1.3, 0.14, dark, x, -0.3, -0.55, hopper));
  const hop = mesh(new THREE.CylinderGeometry(0.85, 0.3, 0.85, 4, 1, true), toon(0xffffff, { map: planks('#b07a46', '#8a5a32'), side: THREE.DoubleSide }), 0, 0.45, 0, hopper);
  hop.rotation.y = Math.PI / 4;
  const grain = mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.06, 4), toon(0xf2b532, {}), 0, 0.1, 0, hopper);
  grain.rotation.y = Math.PI / 4; grain.visible = false;
  box(0.16, 0.4, 0.16, dark, 0, -0.1, 0, hopper);
  const crank = new THREE.Group(); crank.position.set(1.0, 2.25, 0); g.add(crank);
  mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 8), dark, 0.2, 0, 0, crank).rotation.z = Math.PI / 2;
  box(0.08, 0.6, 0.1, wood, 0.42, 0.25, 0, crank);
  mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.35, 8), 0x7a4a26, 0.55, 0.52, 0, crank).rotation.z = Math.PI / 2;
  const gear = new THREE.Group(); gear.position.set(0, 1.0, 0.98); g.add(gear);
  mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.12, 18), 0x8a6a40, 0, 0, 0, gear).rotation.x = Math.PI / 2;
  for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; box(0.14, 0.16, 0.12, 0x7a5a34, Math.cos(a) * 0.47, Math.sin(a) * 0.47, 0, gear).rotation.z = a; }
  mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.18, 8), 0x5c3a1e, 0, 0, 0, gear).rotation.x = Math.PI / 2;
  const chute = new THREE.Group(); g.add(chute);
  box(0.34, 0.08, 0.8, wood, 0, 1.75, 1.15, chute).rotation.x = 0.55;
  const sack = new THREE.Group(); sack.position.set(0, 0, 1.75); g.add(sack);
  mesh(new THREE.SphereGeometry(0.42, 14, 10), 0xefe3c4, 0, 0.45, 0, sack).scale.set(1, 1.15, 0.95);
  mesh(new THREE.CylinderGeometry(0.12, 0.18, 0.18, 10), 0xd8c8a0, 0, 0.95, 0, sack);
  sack.scale.setScalar(0.001);
  const crates = Array.from({ length: 5 }, (_, i) => {
    const crate = box(0.5, 0.28, 0.5, i % 2 ? 0x8a5a32 : 0xa87947, 1.75, 0.25 + i * 0.36, 1.25, g);
    crate.visible = false; return crate;
  });
  const groups = [frame, stones, hopper, gear, crank, chute];
  groups.forEach(o => { o.visible = false; o.scale.setScalar(0.001); });
  // construction site shown while locked: staked-out plot, lumber, stone blocks, wheelbarrow, painted sign
  const site = new THREE.Group(); site.position.copy(MILL_POS); scene.add(site);
  const stakes = [];
  for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; stakes.push([Math.cos(a) * 2.0, Math.sin(a) * 1.7]); }
  stakes.forEach(([x, z], i) => {
    box(0.09, 0.75, 0.09, wood, x, 0.37, z, site); box(0.11, 0.1, 0.11, 0xd9473b, x, 0.78, z, site);
    const [nx, nz] = stakes[(i + 1) % stakes.length];
    box(Math.hypot(nx - x, nz - z), 0.07, 0.02, i % 2 ? 0xf6f1e6 : 0xd9473b, (x + nx) / 2, 0.6, (z + nz) / 2, site).rotation.y = -Math.atan2(nz - z, nx - x);
  });
  [-0.25, 0, 0.25].forEach(dz => box(1.6, 0.1, 0.22, wood, -0.7, 0.06, -0.4 + dz, site));
  [-0.45, -0.7, -0.95].forEach(dx => box(0.22, 0.1, 1.2, 0xb07a46, dx, 0.17, -0.4, site));
  [[0.75, 0.24, -0.55], [1.2, 0.24, -0.25], [0.95, 0.7, -0.4]].forEach(([x, y, z]) => box(0.46, 0.46, 0.46, 0xc9c2b2, x, y, z, site));
  const wb = new THREE.Group(); wb.position.set(0.55, 0, 0.7); wb.rotation.y = 0.6; site.add(wb);
  box(0.8, 0.28, 0.55, 0x4f8a6a, 0, 0.42, 0, wb);
  mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 12), 0x3a3a3a, 0.48, 0.17, 0, wb).rotation.x = Math.PI / 2;
  [-0.2, 0.2].forEach(z => box(0.75, 0.05, 0.05, wood, -0.55, 0.36, z, wb));
  mesh(new THREE.SphereGeometry(0.24, 10, 8), 0xa47c4c, 0.02, 0.56, 0, wb).scale.y = 0.45;
  [[-1.3, 0.85], [1.45, 0.6]].forEach(([x, z]) => mesh(new THREE.SphereGeometry(0.5, 12, 8), 0xa47c4c, x, 0, z, site).scale.set(1, 0.45, 0.8));
  const signTex = canvasTex(256, 128, (c, w, h) => {
    c.fillStyle = '#d2ad74'; c.fillRect(0, 0, w, h); c.strokeStyle = '#8a5a32'; c.lineWidth = 8; c.strokeRect(4, 4, w - 8, h - 8);
    c.fillStyle = '#4a2f1a'; c.textAlign = 'center'; c.font = 'bold 34px sans-serif'; c.fillText('CỐI XAY BỘT', w / 2, 56);
    c.fillStyle = '#9c3f1c'; c.font = 'bold 26px sans-serif'; c.fillText('Mở ở cấp 2', w / 2, 96);
  });
  [-0.55, 0.55].forEach(x => box(0.1, 1.3, 0.1, dark, x, 0.65, 1.25, site));
  box(1.36, 0.7, 0.08, 0x8a5a32, 0, 1.15, 1.25, site);
  mesh(new THREE.PlaneGeometry(1.3, 0.65), toon(0xffffff, { map: signTex }), 0, 1.15, 1.295, site);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(3, 3.8, 3.4), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.set(MILL_X, 1.9, MILL_Z + 0.4); hit.userData.mill = true; scene.add(hit);
  solids.push({ x: MILL_X, z: MILL_Z, r: 1.8 });
  return { g, site, groups, stone, crank, gear, grain, hopper, sack, crates, hit, state: 'locked', buildT: -1, job: null, t: 0, loadN: 0, grindT: 0 };
})();

const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(), E = new THREE.Euler();
const blocked = (x, z) => inDistrict(x, z) || occupied(x, z) || solids.some(s => Math.hypot(x - s.x, z - s.z) < s.r + 0.4);
function buildFlora() {
  const jitter = (v, by) => v + rand(-by, by);
  const TREE = { oak: 4.8, apple: 4.2, pear: 4.2, pine: 4 };
  const tree = (name, x, z, s = 1) => { stand(name, x, z, TREE[name] * s, 0.9, { flip: Math.random() < 0.5, bend: 0.07 }); };
  const [west, north, east, south] = PICTURE;
  // forest around the painted farm: thick behind it, thinner at the sides
  for (let row = 0; row < 6; row++) for (let x = -56; x < 62; x += 2.9) tree(pick(row > 2 ? ['pine', 'oak', 'pine'] : ['oak', 'oak', 'pine']), jitter(x + row % 2 * 1.4, 0.6), jitter(north + 1.5 - row * 2.9, 0.4), rand(0.95, 1.3));
  for (let z = north; z < 54; z += 2.5) for (const x of [west - 1.3, west - 4.6, west - 8, west - 11.6, 59]) tree(pick(['oak', 'pine', 'oak']), jitter(x, 0.6), jitter(z, 0.7), rand(0.9, 1.2));
  for (let z = north + 4; z < south - 2; z += 3.4) tree(pick(['oak', 'pine', 'apple']), jitter(east - 0.3, 0.3), jitter(z, 0.6), rand(0.7, 0.9)); // the picture's right edge
  for (let x = west; x < 13; x += 3.4) for (const z of [51, 54.5]) if (Math.abs(x - ROAD_X) > 4.6) tree(pick(['oak', 'pine', 'pear']), jitter(x, 0.7), jitter(z, 0.6), rand(0.9, 1.2));
  for (const [n, x, z] of [['oak', -23, 32], ['pine', -19.4, 35.6], ['oak', -21.6, 42], ['pine', -16, 45], ['oak', -8, 46.4], ['apple', 8.6, 33.4], ['pear', 10.6, 38.6], ['oak', 9.4, 45], ['pine', 24, -14.5], ['oak', 35.6, -16.4], ['pine', 41, -15.8], ['oak', 47, -17]]) if (!occupied(x, z)) tree(n, x, z);
  // a hedge along the picture's lower edge, then loose bushes, flowers and stones on open grass
  for (let x = west; x < east; x += 1.25) if (Math.abs(x - ROAD_X) > 3.6) stand(pick(['berrybush', 'hydrangea', 'berrybush', 'wildflowers', 'rocks', 'sunflowers']), jitter(x, 0.3), jitter(south - 0.1, 0.5), rand(1.7, 2.3), 0, { flip: Math.random() < 0.5, bend: 0.03 });
  for (let i = 0; i < 56; i++) {
    let x, z, t = 0; do { x = rand(-26, 56); z = rand(-20, 50); t++; } while (blocked(x, z) && t < 40);
    if (t < 40) stand(pick(['berrybush', 'hydrangea', 'wildflowers', 'wildflowers', 'boulder', 'rocks', 'sunflowers', 'stump']), x, z, rand(1.4, 2), 0.8, { flip: Math.random() < 0.5, bend: 0.03 });
  }
  props.build();
  // grass: dense clumps of short blades, darker at the root, growing in patches like a real lawn
  const bp = [];
  const BLADE = new THREE.ConeGeometry(1, 1, 3, 1, true); // 3 triangles per blade keeps ~850 clumps cheap on phone GPUs
  for (let i = 0; i < 12; i++) limb(bp, BLADE, 0xffffff, rand(-0.1, 0.1), 0, rand(-0.1, 0.1), 0.045, rand(0.26, 0.5), rand(0.05, 0.45), i / 12 * 6.28 + rand(-0.3, 0.3), 0.3);
  patchScatter(merge(bp), swayMat(0.3, 0, true), 90, 7, 1.1, [0x93b948, 0xa3c455, 0x86ab3f, 0xb0cc60, 0x799c38], [0.8, 1.3]);
  // flowers: five petals around a golden centre, in small drifts
  const fp = [], DIAMOND = new THREE.OctahedronGeometry(1, 0);
  for (let i = 0; i < 5; i++) { const a = i / 5 * 6.28; part(fp, DIAMOND, 0xffffff, Math.cos(a) * 0.075, 0.15, Math.sin(a) * 0.075, 0.06, 0.02, 0.04, 0, -a); }
  part(fp, DIAMOND, 0xffd23f, 0, 0.16, 0, 0.04, 0.03, 0.04);
  patchScatter(merge(fp), vcPlain, 22, 4, 0.7, [0xffffff, 0xf7a8c4, 0xffe27a, 0xf59a7a, 0xd4b8f5], [0.9, 1.3]);
}
function patchScatter(geo, mat, patches, per, rad, colors, sy) {
  const pts = [];
  for (let k = 0; k < patches; k++) {
    let cx, cz, t = 0; do { cx = rand(-26, 56); cz = rand(-20, 50); t++; } while (blocked(cx, cz) && t < 40);
    const n = Math.round(per * rand(0.5, 1.5));
    for (let i = 0; i < n; i++) { const a = rand(0, 6.28), r = Math.sqrt(Math.random()) * rad, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; if (!blocked(x, z)) pts.push([x, z]); }
  }
  const im = new THREE.InstancedMesh(geo, mat, pts.length), c = new THREE.Color();
  pts.forEach(([x, z], i) => { const s = rand(...sy); M4.compose(V.set(x, 0, z), Q.setFromEuler(E.set(0, rand(0, 6), 0)), S.set(s, s, s)); im.setMatrixAt(i, M4); im.setColorAt(i, c.set(pick(colors))); });
  scene.add(im); return im;
}
// clouds
const clouds = [];
for (let i = 0; i < 7; i++) {
  const g = new THREE.Group(); g.position.set(rand(-60, 60), rand(16, 24), rand(-60, -25)); scene.add(g);
  for (let k = 0; k < 5; k++) mesh(new THREE.IcosahedronGeometry(rand(1.6, 2.8), 1), toon(0xffffff, { flatShading: true }), k * 2 - 4, rand(-0.5, 0.8), rand(-1, 1), g, false);
  g.userData.speed = rand(0.4, 0.9); clouds.push(g);
}

// ================= Crops: merged low-poly models =================
const UG = { cyl: new THREE.CylinderGeometry(1, 1, 1, 6), cone: new THREE.ConeGeometry(1, 1, 5), sph: new THREE.SphereGeometry(1, 7, 5), ico: new THREE.IcosahedronGeometry(1, 0) };
const flatCache = new Map();
const flat = g => { if (!flatCache.has(g)) flatCache.set(g, g.index ? g.toNonIndexed() : g); return flatCache.get(g); };
const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _m = new THREE.Matrix4();
function part(parts, geo, color, x, y, z, sx, sy, sz, tilt = 0, yaw = 0, roll = 0) {
  _e.set(tilt, yaw, roll, 'YXZ'); _q.setFromEuler(_e); _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
  parts.push([geo, _m.clone(), color]);
}
// a stalk/leaf from a base point, tilted and turned; returns its tip
function limb(parts, geo, color, x, y, z, w, len, tilt, yaw, thin = 1) {
  _e.set(tilt, yaw, 0, 'YXZ'); const d = new THREE.Vector3(0, 1, 0).applyEuler(_e);
  part(parts, geo, color, x + d.x * len / 2, y + d.y * len / 2, z + d.z * len / 2, w, len, w * thin, tilt, yaw);
  return new THREE.Vector3(x + d.x * len, y + d.y * len, z + d.z * len);
}
function merge(parts) {
  let n = 0; for (const [g] of parts) n += flat(g).attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3(), c = new THREE.Color(); let o = 0;
  for (const [g0, m, color] of parts) {
    const g = flat(g0), P = g.attributes.position, N = g.attributes.normal; nm.getNormalMatrix(m); c.set(color);
    for (let i = 0; i < P.count; i++, o++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m); pos[o * 3] = v.x; pos[o * 3 + 1] = v.y; pos[o * 3 + 2] = v.z;
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor[o * 3] = v.x; nor[o * 3 + 1] = v.y; nor[o * 3 + 2] = v.z;
      col[o * 3] = c.r; col[o * 3 + 1] = c.g; col[o * 3 + 2] = c.b;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere(); return geo;
}
const vary = (hex, h = 0.02, l = 0.05) => new THREE.Color(hex).offsetHSL(rand(-h, h), 0, rand(-l, l));
function grid(cols, rows, sx, sz, fn) {
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++)
    fn((i - (cols - 1) / 2) * sx + rand(-0.06, 0.06), (j - (rows - 1) / 2) * sz + rand(-0.06, 0.06), i, j);
}
const BUILD = {
  seed() {
    const p = [];
    grid(3, 4, 0.62, 0.5, (x, z) => {
      limb(p, UG.cyl, 0x6aa83a, x, 0, z, 0.02, 0.16, 0, 0);
      const y = rand(0, 3);
      [0, Math.PI].forEach(a => part(p, UG.sph, vary(0x9ad04a), x + Math.sin(y + a) * 0.08, 0.17, z + Math.cos(y + a) * 0.08, 0.1, 0.03, 0.055, 0.2, y + a));
    });
    return merge(p);
  },
  wheat(ripe) {
    const p = [];
    grid(4, 4, 0.5, 0.48, (x, z) => {
      const n = ripe ? 4 : 5;
      for (let k = 0; k < n; k++) {
        const yaw = k / n * Math.PI * 2 + rand(-0.3, 0.3), tilt = rand(0.08, 0.24);
        if (ripe) {
          const tip = limb(p, UG.cyl, vary(0xc99a2e), x, 0, z, 0.022, rand(0.75, 0.98), tilt, yaw);
          _e.set(tilt, yaw, 0, 'YXZ'); const d = new THREE.Vector3(0, 1, 0).applyEuler(_e);
          part(p, UG.sph, vary(0xf2b532, 0.02, 0.06), tip.x + d.x * 0.12, tip.y + d.y * 0.12, tip.z + d.z * 0.12, 0.075, 0.17, 0.075, tilt, yaw);
          if (k % 2) limb(p, UG.cone, vary(0x86a83a), x, 0.1, z, 0.06, 0.5, tilt + 0.45, yaw + 1.2, 0.25);
        } else limb(p, UG.cone, vary(0x8cc63f), x, 0, z, 0.045, rand(0.42, 0.6), tilt + 0.1, yaw, 0.4);
      }
    });
    return merge(p);
  },
  corn(ripe, id) {
    const p = [];
    grid(3, 3, 0.68, 0.66, (x, z) => {
      const h = ripe ? rand(1.45, 1.7) : rand(0.7, 0.9);
      limb(p, UG.cyl, vary(0x6ea83a), x, 0, z, 0.05, h, rand(0, 0.06), rand(0, 6));
      const nl = ripe ? 6 : 4;
      for (let k = 0; k < nl; k++) {
        const y = 0.15 + k / nl * h * 0.75;
        limb(p, UG.cone, vary(0x5f9e34), x, y, z, 0.08, (ripe ? 0.85 : 0.5) * (1 - k / nl * 0.4), rand(0.85, 1.15), k * 2.4 + rand(-0.3, 0.3), 0.22);
      }
      if (ripe && id === 'mia') {
        for (let k = 1; k < 6; k++) part(p, UG.cyl, 0xc3d77a, x, k * h / 6, z, 0.075, 0.035, 0.075);
        for (let k = 0; k < 3; k++) limb(p, UG.cone, 0x82b954, x, h * 0.88, z, 0.035, 0.4, 0.55, k * 2.1, 0.3);
      } else if (ripe && id === 'huongduong') {
        const y = h + 0.08;
        part(p, UG.sph, 0x6b3f1c, x, y, z, 0.2, 0.08, 0.2, -0.35);
        for (let k = 0; k < 10; k++) {
          const a = k / 10 * Math.PI * 2;
          part(p, UG.sph, k % 2 ? 0xffd23f : 0xf6b91c, x + Math.cos(a) * 0.26, y, z + Math.sin(a) * 0.26, 0.16, 0.055, 0.08, -0.35, a);
        }
      } else if (ripe) {
        const yaw = rand(0, 6), y = h * 0.55;
        const sx = x + Math.sin(yaw) * 0.08, sz = z + Math.cos(yaw) * 0.08;
        part(p, UG.sph, vary(0xf7c844), sx + Math.sin(yaw) * 0.06, y + 0.12, sz + Math.cos(yaw) * 0.06, 0.09, 0.2, 0.09, 0.35, yaw);
        limb(p, UG.cone, 0x7fb34a, sx, y - 0.06, sz, 0.1, 0.32, 0.4, yaw + 0.3, 0.6);
        for (let k = 0; k < 3; k++) limb(p, UG.cone, 0xd8b56a, x, h, z, 0.03, 0.22, 0.5, k * 2.1, 1);
      }
    });
    return merge(p);
  },
  carrot(ripe, id) {
    const p = [];
    grid(3, 4, 0.62, 0.5, (x, z) => {
      if (ripe) {
        const root = vary(0xf07c1e, 0.015, 0.05);
        if (id === 'khoaitay') part(p, UG.sph, root, x, 0.12, z, 0.2, 0.14, 0.24, 0, rand(0, 6));
        else if (id === 'hanhtay') {
          part(p, UG.sph, root, x, 0.14, z, 0.2, 0.2, 0.2);
          part(p, UG.cone, root, x, 0.35, z, 0.08, 0.17, 0.08);
        } else if (id === 'toi') {
          for (let k = 0; k < 5; k++) {
            const a = k / 5 * Math.PI * 2;
            part(p, UG.sph, root, x + Math.sin(a) * 0.09, 0.12, z + Math.cos(a) * 0.09, 0.1, 0.15, 0.1);
          }
        } else part(p, UG.cone, root, x, 0.13, z, 0.16, 0.42, 0.16, Math.PI, 0);
      }
      const n = ripe ? 6 : 4, base = ripe ? 0.14 : 0.02;
      for (let k = 0; k < n; k++) {
        const tip = limb(p, UG.cone, vary(0x4f9d2f), x, base, z, 0.035, ripe ? rand(0.4, 0.55) : rand(0.22, 0.3), rand(0.25, 0.6), k / n * 6.28 + rand(-0.2, 0.2), 0.4);
        part(p, UG.ico, vary(0x5aae35), tip.x, tip.y, tip.z, ripe ? 0.09 : 0.06, ripe ? 0.07 : 0.05, ripe ? 0.09 : 0.06, 0, rand(0, 3));
      }
    });
    return merge(p);
  },
  pumpkin(ripe, id) {
    const p = [];
    const leaf = (x, z, s) => part(p, UG.ico, vary(0x5f9e3c), x, 0.12, z, 0.42 * s, 0.07, 0.34 * s, rand(-0.15, 0.15), rand(0, 6));
    [[-0.75, -0.7], [0.75, -0.65], [-0.8, 0.7], [0.8, 0.75], [0, -0.85], [0.05, 0.85]].forEach(([x, z]) => leaf(x, z, ripe ? 1 : 0.75));
    limb(p, UG.cyl, 0x6c9a3a, -0.8, 0.05, -0.6, 0.03, 1.6, Math.PI / 2, 1.7);
    const pk = (x, z, r, col) => {
      if (id === 'duahau') {
        part(p, UG.sph, vary(0x4f9d4a), x, r * 0.72, z, r, r * 0.72, r * 0.83);
        for (let k = 0; k < 8; k++) {
          const a = k / 8 * Math.PI * 2;
          part(p, UG.sph, 0x286c39, x + Math.cos(a) * r * 0.83, r * 0.75, z + Math.sin(a) * r * 0.69, r * 0.08, r * 0.56, r * 0.07, 0.1, a);
        }
        return;
      }
      for (let k = 0; k < 8; k++) {
        const a = k / 8 * Math.PI * 2;
        part(p, UG.sph, vary(col, 0.01, 0.04), x + Math.cos(a) * r * 0.42, r * 0.62, z + Math.sin(a) * r * 0.42, r * 0.56, r * 0.6, r * 0.56, 0, -a);
      }
      limb(p, UG.cyl, 0x6b6a2a, x, r * 1.1, z, r * 0.09, r * 0.4, 0.4, rand(0, 6));
    };
    if (ripe) { pk(0.15, 0.1, 0.62, 0xf28a1c); pk(-0.6, -0.45, 0.36, 0xee7e16); }
    else pk(0.1, 0.05, 0.3, 0x9cc24a);
    return merge(p);
  },
  vine(ripe, id) {
    const p = [];
    for (const x of [-0.65, 0.65]) {
      limb(p, UG.cyl, 0xa67845, x, 0, -0.7, 0.045, 1.6, 0, 0);
      limb(p, UG.cyl, 0xa67845, x, 0, 0.7, 0.045, 1.6, 0, 0);
      for (const y of [0.55, 1.1, 1.55]) limb(p, UG.cyl, 0xb78b55, x, y, -0.7, 0.026, 1.4, Math.PI / 2, 0);
    }
    for (let i = 0; i < 12; i++) {
      const x = (i % 4 - 1.5) * 0.42, z = (Math.floor(i / 4) - 1) * 0.5, y = id === 'nho' ? 0.85 + i % 3 * 0.25 : 0.55 + i % 3 * 0.35;
      part(p, UG.ico, vary(0x4d9a42), x, y, z, id === 'nho' ? 0.34 : 0.25, id === 'nho' ? 0.09 : 0.06, id === 'nho' ? 0.25 : 0.18, 0, i);
      if (ripe && id === 'nho' && i % 2 === 0) {
        for (let k = 0; k < 8; k++) {
          const row = Math.floor(k / 3), col = k % 3;
          part(p, UG.sph, 0xe44435, x + (col - 1) * 0.12 + row * 0.03, y - 0.17 - row * 0.13, z + 0.1, 0.095, 0.11, 0.095);
        }
      } else if (ripe && id === 'dualeo' && i % 2 === 0) {
        part(p, UG.sph, 0x2f7e36, x, y - 0.34, z + 0.28, 0.1, 0.39, 0.1, 0.14);
        part(p, UG.sph, 0x3b8a3c, x + 0.18, y - 0.39, z - 0.26, 0.09, 0.35, 0.09, -0.12);
      } else if (ripe && i % 2 === 0) for (let k = 0; k < 3; k++) part(p, UG.sph, 0xe44435, x + k * 0.09, y - 0.17 - k * 0.08, z, 0.09, 0.11, 0.09);
    }
    return merge(p);
  },
  berry(ripe, id) {
    const p = [];
    if (id === 'cacao') {
      grid(2, 2, 0.95, 0.9, (x, z) => {
        const h = ripe ? 0.95 : 0.52;
        limb(p, UG.cyl, 0x76502e, x, 0, z, 0.065, h, 0, 0);
        for (let k = 0; k < 7; k++) {
          const a = k * Math.PI * 2 / 7;
          part(p, UG.ico, vary(0x5baa42), x + Math.sin(a) * 0.27, h * (0.78 + k % 2 * 0.15), z + Math.cos(a) * 0.27, 0.27, 0.08, 0.16, 0.3, a);
        }
        if (ripe) for (let k = 0; k < 3; k++) {
          const a = k * Math.PI * 2 / 3;
          part(p, UG.sph, 0xe23b2e, x + Math.sin(a) * 0.34, h * 0.59, z + Math.cos(a) * 0.34, 0.13, 0.22, 0.13, 0.2, a);
        }
      });
      return merge(p);
    }
    grid(3, 3, 0.65, 0.62, (x, z) => {
      for (let k = 0; k < 5; k++) {
        const a = k * Math.PI * 2 / 5, h = ripe ? 0.65 : 0.38;
        limb(p, UG.cone, vary(0x4b9b38), x, 0, z, 0.08, h, 0.35, a, 0.5);
        part(p, UG.ico, vary(0x5baa42), x + Math.sin(a) * 0.25, h * 0.8, z + Math.cos(a) * 0.25, 0.23, 0.15, 0.2);
        if (ripe && k % 2 === 0) {
          const fx = x + Math.sin(a) * 0.31, fz = z + Math.cos(a) * 0.31;
          if (id === 'catim') {
            part(p, UG.sph, 0xe23b2e, fx, h * 0.55, fz, 0.13, 0.22, 0.13, 0.3, a);
            part(p, UG.cone, 0x4b9b38, fx, h * 0.85, fz, 0.12, 0.1, 0.12, Math.PI, a);
          } else if (id === 'ot') part(p, UG.cone, 0xe23b2e, x + Math.sin(a) * 0.44, h * 0.82, z + Math.cos(a) * 0.44, 0.075, 0.3, 0.075, Math.PI - 0.25, a);
          else if (id === 'dautay') {
            const sx = x + Math.sin(a) * 0.42, sz = z + Math.cos(a) * 0.42;
            part(p, UG.cone, 0xe23b2e, sx, h * 0.8, sz, 0.15, 0.23, 0.15, Math.PI, a);
            part(p, UG.ico, 0x3d8e36, sx, h, sz, 0.12, 0.035, 0.12);
          }
          else part(p, UG.sph, 0xe23b2e, fx, h * 0.65, fz, 0.11, 0.12, 0.11);
        }
      }
    });
    return merge(p);
  },
  leafy(ripe, id) {
    const p = [];
    grid(3, 3, 0.62, 0.58, (x, z) => {
      if (id === 'sa') {
        for (let k = 0; k < 9; k++) {
          const a = k * Math.PI * 2 / 9;
          limb(p, UG.cone, k % 2 ? 0x9cc86a : 0x6fa84a, x, 0, z, 0.045, ripe ? 0.9 : 0.48, 0.25 + k % 3 * 0.12, a, 0.24);
        }
        return;
      }
      if (id === 'cansa') {
        limb(p, UG.cyl, 0x5a9a3c, x, 0, z, 0.035, ripe ? 0.67 : 0.38, 0, 0);
        for (let k = 0; k < 7; k++) {
          const a = k * Math.PI * 2 / 7;
          limb(p, UG.cone, k % 2 ? 0x4b8f38 : 0x6bac45, x, ripe ? 0.49 : 0.29, z, 0.075, ripe ? 0.42 : 0.25, 1.1, a, 0.3);
        }
        return;
      }
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI * 2 / 8, h = ripe ? 0.6 : 0.36;
        part(p, UG.ico, vary(k % 2 ? 0x4f9d35 : 0x79b84b), x + Math.sin(a) * 0.17, h * 0.55 + k % 3 * 0.06, z + Math.cos(a) * 0.17, 0.22, 0.09, 0.12, 0.45, a);
      }
    });
    return merge(p);
  },
  brassica(ripe, id) {
    const p = [];
    grid(3, 3, 0.65, 0.62, (x, z) => {
      const r = ripe ? 0.3 : 0.19;
      for (let k = 0; k < 7; k++) {
        const a = k * Math.PI * 2 / 7;
        part(p, UG.ico, vary(0x5ca83b), x + Math.sin(a) * r, 0.15, z + Math.cos(a) * r, 0.21, 0.12, 0.16, 0.4, a);
      }
      part(p, UG.sph, ripe ? (id === 'bapcai' ? 0x9ccf6a : 0xf1eedc) : 0x8fca68, x, ripe ? 0.28 : 0.18, z, r * 0.8, r * 0.7, r * 0.8);
    });
    return merge(p);
  },
  flower(ripe) {
    const p = [];
    grid(3, 3, 0.63, 0.6, (x, z) => {
      const h = ripe ? 0.85 : 0.48;
      limb(p, UG.cyl, 0x4f9d38, x, 0, z, 0.035, h, 0, 0);
      for (let k = 0; k < 5; k++) {
        const a = k * Math.PI * 2 / 5;
        part(p, UG.ico, 0x5eaa42, x + Math.sin(a) * 0.18, h * 0.5, z + Math.cos(a) * 0.18, 0.14, 0.05, 0.11, 0.4, a);
        if (ripe) part(p, UG.sph, 0xe54b65, x + Math.sin(a) * 0.12, h, z + Math.cos(a) * 0.12, 0.12, 0.06, 0.08);
      }
      if (ripe) part(p, UG.sph, 0xf2c950, x, h, z, 0.08, 0.07, 0.08);
    });
    return merge(p);
  },
  special(ripe) {
    const p = [];
    grid(3, 3, 0.65, 0.6, (x, z) => {
      for (let k = 0; k < 5; k++) {
        const a = k * Math.PI * 2 / 5, h = ripe ? 0.6 : 0.35;
        limb(p, UG.cone, 0x5ca33b, x, 0, z, 0.08, h, 0.65, a, 0.3);
      }
      if (ripe) {
        part(p, UG.sph, 0xe8a83c, x, 0.45, z, 0.19, 0.33, 0.19);
        for (let k = 0; k < 5; k++) part(p, UG.cone, 0x4b9d3e, x, 0.8, z, 0.08, 0.26, 0.6, k * Math.PI * 2 / 5);
      }
    });
    return merge(p);
  },
  mushroom(ripe) {
    const p = [];
    grid(4, 3, 0.5, 0.58, (x, z) => {
      const h = ripe ? rand(0.35, 0.55) : 0.2;
      part(p, UG.cyl, 0xf1e5c5, x, h * 0.45, z, 0.055, h * 0.9, 0.055);
      part(p, UG.sph, ripe ? vary(0xb87347, 0.01, 0.04) : 0x9ab671, x, h, z, ripe ? 0.24 : 0.13, ripe ? 0.13 : 0.1, ripe ? 0.24 : 0.13);
    });
    return merge(p);
  },
};
BUILD.tree = function (ripe, id, fruits = 7) {
  const p = [];
  const tropical = TROPICAL_TREES.has(id), dense = DENSE_TREES.has(id);
  part(p, UG.cyl, 0x7a5230, 0, tropical ? 0.75 : 0.45, 0, tropical ? 0.075 : 0.1, tropical ? 1.5 : 0.9, tropical ? 0.075 : 0.1);
  if (tropical) for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    part(p, UG.sph, vary(i % 2 ? 0x4f9d3d : 0x6aad47), Math.sin(a) * 0.57, 1.53, Math.cos(a) * 0.57, 0.24, 0.07, 0.7, -0.25, a);
  } else {
    const crown = dense
      ? [[0, 1.15, 0, 0.7], [0.48, 1.05, 0.16, 0.5], [-0.48, 1.06, -0.13, 0.5], [0, 1.55, 0, 0.53]]
      : [[0, 1.15, 0, 0.6], [0.35, 0.95, 0.1, 0.4], [-0.35, 1, -0.1, 0.42], [0, 1.5, 0, 0.4]];
    crown.forEach(([x, y, z, r], i) => part(p, UG.sph, vary(i % 2 ? 0x4f9431 : 0x6db542, 0.01, 0.03), x, y, z, r, r * 0.9, r));
  }
  if (ripe) for (let i = 0; i < fruits; i++) {
    const a = i * 2.4, radius = tropical ? 0.27 : dense ? 0.69 : 0.52;
    const y = tropical ? 1.35 - i % 3 * 0.09 : 1.02 + (i % 4) * 0.14;
    part(p, UG.ico, 0xe0402e, Math.cos(a) * radius, y, Math.sin(a) * radius, 0.1, 0.12, 0.1);
  }
  return merge(p).scale(1.25, 1.3, 1.25);
};
// Quả/củ (màu ấm) được nhuộm theo từng loại cây; lá giữ nguyên màu xanh.
function recolor(geo, tint) {
  const col = geo.attributes.color, t = new THREE.Color(tint), tl = t.r * 0.3 + t.g * 0.59 + t.b * 0.11;
  for (let i = 0; i < col.count; i++) {
    const r = col.getX(i), g = col.getY(i), b = col.getZ(i);
    if (r <= g * 1.05) continue;
    const k = (r * 0.3 + g * 0.59 + b * 0.11) / Math.max(tl, 0.05);
    col.setXYZ(i, Math.min(1, t.r * k), Math.min(1, t.g * k), Math.min(1, t.b * k));
  }
  col.needsUpdate = true;
}
const templates = {};
function template(id, stage, fruits = 7) {
  // shortcut: draw at most 12 fruits per tree; the label shows the full stock when fruit counts grow large.
  const tree = TREE_COL[id] !== undefined, visibleFruits = Math.min(12, Math.max(0, fruits));
  const key = stage === 'seed' ? 'seed' : id + stage + (tree && stage === 'ripe' ? visibleFruits : '');
  if (!templates[key]) {
    if (stage === 'seed') templates[key] = BUILD.seed();
    else {
      const [fam, tint] = FAMILY[id] || (TREE_COL[id] !== undefined ? ['tree', TREE_COL[id]] : ['wheat']);
      const g = BUILD[fam](stage === 'ripe', id, visibleFruits);
      if (tint != null && stage === 'ripe' && id !== 'huongduong' && fam !== 'mushroom' && fam !== 'brassica') recolor(g, tint);
      templates[key] = g;
    }
  }
  return templates[key];
}
const cropMat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad, flatShading: true });
cropMat.onBeforeCompile = sh => {
  sh.uniforms.uTime = windU;
  sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>',
    `#include <begin_vertex>
     vec4 wp = modelMatrix * vec4(position, 1.0);
     float gust = 0.5 + 0.5 * sin(uTime * 0.8 - wp.x * 0.42 - wp.z * 0.2); // slow waves that cross the whole field
     float sway = (sin(uTime * 2.1 + wp.x * 1.3 + wp.z * 0.9) * 0.035 + gust * 0.12) * max(position.y, 0.0);
     transformed.x += sway; transformed.z += sway * 0.35;`)
    // darker near the soil, brighter at the tips, with a sheen where a gust passes
    .replace('#include <color_vertex>', `#include <color_vertex>
     float lift = clamp(position.y * 1.25, 0.0, 1.0);
     float sheen = 0.5 + 0.5 * sin(uTime * 0.8 - (modelMatrix * vec4(position, 1.0)).x * 0.42 - (modelMatrix * vec4(position, 1.0)).z * 0.2);
     vColor.rgb *= mix(0.55, 1.08, lift) + 0.12 * sheen * lift;`);
};

// ================= Plots (built on demand as the server grants land) =================
const plots = [];
const soilArt = createSoil({ THREE, scene, canvasTex, grad, merge, limb, swayMat });
const markerGeo = new THREE.ConeGeometry(0.22, 0.45, 4); markerGeo.rotateX(Math.PI);
const tagsEl = $('#tags');
// Land plan: farm blocks and workshops share one grid east of the mill (layout.js); blocks get lots in the order they appear.
let layout = null;
const layoutKey = (me) => 'ntvv3d-layout-' + me.id;
function initLayout(me) {
  if (layout) return;
  let saved = null; try { saved = JSON.parse(localStorage.getItem(layoutKey(me))); } catch { saved = null; }
  layout = createLayout(saved);
}
function saveLayout(me) { if (layout && layout.takeDirty()) { try { localStorage.setItem(layoutKey(me), JSON.stringify(layout.toJSON())); } catch { /* private mode: layout lasts for this visit */ } } }
function syncLayout(me) {
  initLayout(me);
  const blocks = Math.max(0, Math.ceil((Math.min(me.plotsCount, PLOT_CAP) - BED_PLOTS) / 12));
  layout.keepBlocks(blocks);
  for (let b = 0; b < blocks; b += 1) layout.place('block:' + b, 3);
  const ms = Object.values(cat().machines).filter(m => m.id !== 'coixay').sort((a, b) => a.level - b.level);
  let upcoming = 2; // unlocked workshops, plus the next two as construction sites
  for (const m of ms) { if (m.level <= me.level) layout.place('station:' + m.id, 1); else if (upcoming > 0) { upcoming -= 1; layout.place('station:' + m.id, 1); } }
  saveLayout(me);
}
function plotPos(i) {
  if (i < BED_PLOTS) return bedPlot(i);
  const j = i - BED_PLOTS, b = Math.floor(j / 12), k = j % 12; // 6 x 2 plots in a block, three lots wide
  layout.place('block:' + b, 3);
  const [cx, cz] = layout.center('block:' + b) || [60, 0];
  return [cx + ((k % 6) - 2.5) * 2.6, cz + (Math.floor(k / 6) - 0.5) * 2.6];
}
const hitTargets = [];
const SAND = { base: '#cfa66b', strokes: ['rgba(232,200,146,.45)', 'rgba(180,136,82,.32)', 'rgba(242,214,162,.4)', 'rgba(160,116,68,.26)', 'rgba(214,176,118,.45)'], stones: 60, tufts: 46 };
soilArt.yard(MILL_X - 2.5, MILL_Z - 2.1, MILL_X + 2.5, MILL_Z + 2.7, [], SAND);   // mill yard
function makePlot(i) {
  const [x, z] = plotPos(i);
  const mat = soilArt.material();
  const soil = new THREE.Mesh(soilArt.geometry(i), mat); soil.position.set(x, 0.02, z); soil.scale.set(PLOT_SCALE, 1, PLOT_SCALE); soil.castShadow = soil.receiveShadow = true; scene.add(soil);
  const crop = new THREE.Mesh(template('luami', 'seed'), cropMat); crop.position.set(x, 0.3, z); crop.visible = false; crop.castShadow = true; scene.add(crop);
  const marker = mesh(markerGeo, toon(0xff9a2e, {}), x, 2.2, z); marker.visible = false;
  const tag = document.createElement('div'); tag.className = 'tag'; tag.hidden = true; tagsEl.appendChild(tag);
  const plot = { i, x, z, soil, mat, crop, marker, tag, state: 'empty', stage: null, cropKey: null, isTree: false, fruits: 0, serverReady: false, watered: false, plantedAt: 0, readyAt: 0, dur: 1, pending: null, busy: false, pop: 1, out: 0, birth: 1, tint: new THREE.Color(DRY) };
  soil.userData.plot = plot; plots.push(plot); hitTargets.push(soil);
  return plot;
}
const stallTag = document.createElement('div'); stallTag.className = 'tag sign'; stallTag.textContent = 'Chợ · bán hàng'; tagsEl.appendChild(stallTag);

// ================= Characters =================
const skin = 0xf7d3b0;
function makeFarmer() {
  const root = new THREE.Group(); scene.add(root);
  const blue = 0x3f6fb5, boot = 0x6b4423;
  const legs = [-0.13, 0.13].map(lx => {
    const pv = new THREE.Group(); pv.position.set(lx, 0.55, 0); root.add(pv);
    mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.42, 8), blue, 0, -0.22, 0, pv);
    box(0.17, 0.14, 0.26, boot, 0, -0.48, 0.04, pv);
    return pv;
  });
  const upper = new THREE.Group(); upper.position.y = 0.6; root.add(upper);
  mesh(new THREE.CylinderGeometry(0.29, 0.31, 0.26, 12), blue, 0, 0.06, 0, upper);
  mesh(new THREE.CylinderGeometry(0.26, 0.29, 0.46, 12), toon(0xffffff, { map: plaid }), 0, 0.38, 0, upper);
  box(0.34, 0.3, 0.06, blue, 0, 0.3, 0.27, upper);
  [-0.12, 0.12].forEach(sx => box(0.06, 0.34, 0.05, blue, sx, 0.47, 0.25, upper));
  [-0.12, 0.12].forEach(sx => mesh(new THREE.SphereGeometry(0.035, 6, 4), 0xf2d27a, sx, 0.42, 0.29, upper));
  const arms = [-1, 1].map(sx => {
    const pv = new THREE.Group(); pv.position.set(sx * 0.33, 0.56, 0); upper.add(pv);
    mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.42, 8), toon(0xffffff, { map: plaid }), 0, -0.2, 0, pv);
    mesh(new THREE.SphereGeometry(0.085, 8, 6), skin, 0, -0.44, 0, pv);
    return pv;
  });
  const head = new THREE.Group(); head.position.y = 1.02; head.scale.setScalar(1.3); upper.add(head); // chibi: big head reads at phone size
  mesh(new THREE.SphereGeometry(0.36, 18, 14), skin, 0, 0, 0, head);
  const hair = mesh(new THREE.SphereGeometry(0.385, 18, 14), 0x3b2416, 0, 0.05, -0.07, head); hair.scale.set(1, 0.98, 0.95);
  const bang = mesh(new THREE.SphereGeometry(0.3, 12, 8), 0x3b2416, 0, 0.2, 0.15, head); bang.scale.set(1.15, 0.45, 0.8);
  const tail = new THREE.Group(); tail.position.set(0, -0.05, -0.36); head.add(tail);
  mesh(new THREE.SphereGeometry(0.13, 10, 8), 0x3b2416, 0, -0.08, -0.02, tail).scale.set(1, 1.7, 1);
  mesh(new THREE.SphereGeometry(0.05, 6, 4), 0xd9473b, 0, 0.12, 0, tail);
  const eyes = [], glints = [];
  [-0.13, 0.13].forEach(ex => {
    const e = mesh(new THREE.SphereGeometry(0.05, 8, 6), 0x2a1a10, ex, -0.02, 0.33, head); e.scale.set(1, 1.3, 0.6); eyes.push(e);
    glints.push(mesh(new THREE.SphereGeometry(0.018, 4, 4), 0xffffff, ex + 0.015, 0.01, 0.36, head));
    mesh(new THREE.SphereGeometry(0.055, 8, 6), 0xf3a1a1, ex * 1.5, -0.12, 0.29, head).scale.set(1, 0.6, 0.4);
  });
  const mouth = mesh(new THREE.TorusGeometry(0.055, 0.014, 4, 10, Math.PI), 0x8a3b2a, 0, -0.14, 0.335, head, false); mouth.rotation.z = Math.PI;
  const hat = new THREE.Group(); hat.position.set(0, 0.38, -0.08); hat.rotation.x = -0.4; hat.scale.setScalar(0.82); head.add(hat); // tipped back so the face shows from above
  mesh(new THREE.ConeGeometry(0.78, 0.46, 28), 0xe9c77b, 0, 0.12, 0, hat);
  const rim = mesh(new THREE.TorusGeometry(0.76, 0.025, 4, 28), 0xc9a75a, 0, -0.1, 0, hat); rim.rotation.x = Math.PI / 2;
  [0.3, 0.6].forEach(f => { const l = mesh(new THREE.TorusGeometry(0.78 * (1 - f) + 0.006, 0.012, 3, 24), 0xc9a75a, 0, -0.11 + f * 0.46, 0, hat); l.rotation.x = Math.PI / 2; });
  // tools held in the right hand
  const hoe = new THREE.Group(); hoe.position.set(0, -0.44, 0); arms[1].add(hoe);
  mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.2, 6), 0x9a6a3e, 0, 0, 0.3, hoe).rotation.x = Math.PI / 2;
  box(0.26, 0.04, 0.2, 0x9aa3a8, 0, -0.08, 0.88, hoe).rotation.x = 0.9;
  const can = new THREE.Group(); can.position.set(0, -0.5, 0.05); arms[1].add(can);
  mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.3, 12), 0x4fa36a, 0, -0.06, 0.08, can);
  const spout = mesh(new THREE.CylinderGeometry(0.025, 0.04, 0.4, 6), 0x4fa36a, 0, 0.0, 0.3, can); spout.rotation.x = 1.1;
  const spoutTip = new THREE.Object3D(); spoutTip.position.set(0, 0.08, 0.48); can.add(spoutTip);
  const basket = new THREE.Group(); basket.position.set(0, -0.5, 0.06); arms[0].add(basket);
  mesh(new THREE.CylinderGeometry(0.2, 0.15, 0.2, 10), 0xc99a5c, 0, -0.05, 0, basket);
  const handle = mesh(new THREE.TorusGeometry(0.17, 0.02, 4, 12, Math.PI), 0xa8743f, 0, 0.05, 0, basket);
  hoe.visible = can.visible = false;
  root.position.set(HOME.x, 0, HOME.z + 0.3); root.scale.setScalar(1.15);
  return { root, upper, legs, arms, head, tail, hoe, can, spoutTip, basket, eyes, glints, phase: 0, state: 'idle', t: 0, task: null, facing: 0, lookT: 0, blinkT: 2, blink: 0 };
}
const farmer = makeFarmer(); farmer.queue = [];
const guest = (() => {
  const root = new THREE.Group(); scene.add(root);
  const legs = [-0.13, 0.13].map(x => { const leg = new THREE.Group(); leg.position.set(x, 0.56, 0); root.add(leg); box(0.15, 0.45, 0.18, 0x5a477f, 0, -0.22, 0, leg); return leg; });
  box(0.48, 0.55, 0.3, 0xaa6b45, 0, 0.82, 0, root);
  [-0.3, 0.3].forEach(x => box(0.14, 0.45, 0.16, 0xaa6b45, x, 0.83, 0, root));
  mesh(new THREE.SphereGeometry(0.4, 12, 10), skin, 0, 1.46, 0.06, root);
  [-0.14, 0.14].forEach(x => mesh(new THREE.SphereGeometry(0.035, 6, 4), 0x2a1a10, x, 1.49, 0.41, root));
  mesh(new THREE.ConeGeometry(0.64, 0.38, 16), 0xe9c77b, 0, 1.91, 0, root);
  const tag = document.createElement('div'); tag.className = 'tag sign'; tag.hidden = true; tagsEl.appendChild(tag);
  root.position.set(GATE[0], 0, 36); root.scale.setScalar(1.05); root.visible = false;
  return { root, legs, tag, id: null, phase: 0 };
})();
function syncGuest() {
  const current = !VISIT && store.visitors?.[0];
  guest.root.visible = !!current; guest.tag.hidden = !current;
  if (!current) { guest.id = null; return; }
  if (guest.id !== current.id) { guest.id = current.id; guest.root.position.set(GATE[0], 0, 36); }
  guest.tag.textContent = current.name;
}
function updateGuest(dt) {
  if (!guest.root.visible) return;
  const p = guest.root.position, [tx, tz] = GATE;
  const dx = tx - p.x, dz = tz - p.z, distance = Math.hypot(dx, dz);
  if (distance > 0.05) {
    const step = Math.min(distance, dt * 3.2); p.x += dx / distance * step; p.z += dz / distance * step;
    guest.root.rotation.y = Math.atan2(dx, dz); guest.phase += dt * 12;
    guest.legs[0].rotation.x = Math.sin(guest.phase) * 0.6; guest.legs[1].rotation.x = -guest.legs[0].rotation.x;
  } else guest.legs.forEach(leg => { leg.rotation.x *= Math.max(0, 1 - dt * 8); });
  place(guest.tag, toScreen(p.x, 2.5, p.z), 70);
}

const animals = [];
// butterflies
const flies = [];
for (let i = 0; i < 4; i++) {
  const g = new THREE.Group(); scene.add(g);
  const col = pick([0xffffff, 0xffd94a, 0xf7a8c4, 0x9fd3ff]);
  const wings = [-1, 1].map(s => { const w = mesh(new THREE.CircleGeometry(0.13, 6), toon(col, { side: THREE.DoubleSide }), 0, 0, 0, g, false); w.geometry.translate(s * 0.13, 0, 0); return w; });
  flies.push({ g, wings, cx: rand(-8, 10), cz: rand(-2, 10), r: rand(1.5, 3), sp: rand(0.4, 0.8), ph: rand(0, 6) });
}

// ================= Particles =================
const PMAX = 1200;
const pPos = new Float32Array(PMAX * 3), pVel = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 4), pSize = new Float32Array(PMAX);
const pLife = new Float32Array(PMAX), pMax = new Float32Array(PMAX), pGrav = new Float32Array(PMAX), pBase = new Float32Array(PMAX);
for (let i = 0; i < PMAX; i++) pPos[i * 3 + 1] = -999;
let pNext = 0;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('aColor', new THREE.BufferAttribute(pCol, 4));
pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
const pScale = { value: 400 };
const pMat = new THREE.ShaderMaterial({
  uniforms: { uScale: pScale }, transparent: true, depthWrite: false,
  vertexShader: `attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vC;
    void main(){ vC = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aSize * uScale / -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `varying vec4 vC; void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); if (d > 0.5) discard; gl_FragColor = vec4(vC.rgb, vC.a * smoothstep(0.5, 0.32, d)); }`,
});
const points = new THREE.Points(pGeo, pMat); points.frustumCulled = false; scene.add(points);
function emit(x, y, z, hex, n, { speed = 2, up = 3, life = 0.8, grav = 9, size = 0.18, spread = 0.2, dir = null } = {}) {
  const r = (hex >> 16 & 255) / 255, g = (hex >> 8 & 255) / 255, b = (hex & 255) / 255;
  for (let k = 0; k < n; k++) {
    const i = pNext; pNext = (pNext + 1) % PMAX;
    const a = rand(0, Math.PI * 2), s = speed * rand(0.3, 1);
    pPos[i * 3] = x + rand(-spread, spread); pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z + rand(-spread, spread);
    if (dir) { pVel[i * 3] = dir.x + rand(-0.4, 0.4); pVel[i * 3 + 1] = dir.y + rand(-0.3, 0.3); pVel[i * 3 + 2] = dir.z + rand(-0.4, 0.4); }
    else { pVel[i * 3] = Math.cos(a) * s; pVel[i * 3 + 1] = up * rand(0.5, 1.1); pVel[i * 3 + 2] = Math.sin(a) * s; }
    pCol[i * 4] = r; pCol[i * 4 + 1] = g; pCol[i * 4 + 2] = b; pCol[i * 4 + 3] = 1;
    pLife[i] = pMax[i] = life * rand(0.6, 1.2); pGrav[i] = grav; pSize[i] = pBase[i] = size * rand(0.7, 1.3);
  }
}
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    if (pLife[i] <= 0) continue;
    pLife[i] -= dt; const j = i * 3;
    if (pLife[i] <= 0) { pPos[j + 1] = -999; continue; }
    pVel[j + 1] -= pGrav[i] * dt;
    pPos[j] += pVel[j] * dt; pPos[j + 1] += pVel[j + 1] * dt; pPos[j + 2] += pVel[j + 2] * dt;
    if (pPos[j + 1] < 0.3 && pVel[j + 1] < 0) { pPos[j + 1] = 0.3; pVel[j] *= 0.5; pVel[j + 2] *= 0.5; pVel[j + 1] = 0; }
    const f = pLife[i] / pMax[i];
    pCol[i * 4 + 3] = Math.min(1, f * 2.2); pSize[i] = pBase[i] * (0.4 + 0.6 * f);
  }
  pGeo.attributes.position.needsUpdate = pGeo.attributes.aColor.needsUpdate = pGeo.attributes.aSize.needsUpdate = true;
}

// ================= Audio (synthesized, in the style of NTVV's audio.js) =================
let ac = null, master = null, muted = false;
function initAudio() {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = 0.6; master.connect(ac.destination); } catch (e) { ac = null; }
}
function tone(f, dur, type = 'sine', vol = 0.15, slide, delay = 0) {
  if (!ac || muted) return;
  const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
let nbuf = null;
function noise(dur, vol, freq, q = 1, delay = 0) {
  if (!ac || muted) return;
  if (!nbuf) { nbuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = nbuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const t = ac.currentTime + delay, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = nbuf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur);
}
const sfx = {
  plant: () => { noise(0.12, 0.35, 400, 1.2); tone(160, 0.12, 'sine', 0.15, 90); },
  water: () => { for (let i = 0; i < 6; i++) tone(rand(700, 1300), 0.07, 'sine', 0.06, rand(1400, 2000), i * 0.07); },
  harvest: () => { noise(0.08, 0.3, 2500, 0.8); tone(520, 0.1, 'triangle', 0.12, 780, 0.03); tone(780, 0.14, 'triangle', 0.1, 1040, 0.1); },
  ripe: () => { tone(1320, 0.12, 'sine', 0.05); tone(1760, 0.16, 'sine', 0.04, null, 0.08); },
  coin: () => { [1568, 2093, 2637].forEach((f, i) => tone(f, 0.18, 'square', 0.035, null, i * 0.06)); },
  level: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'triangle', 0.12, null, i * 0.1)),
  error: () => tone(220, 0.18, 'square', 0.06, 160),
  cluck: () => { tone(900, 0.06, 'square', 0.04, 600); tone(1000, 0.08, 'square', 0.04, 650, 0.09); },
  peep: () => { tone(2200, 0.06, 'sine', 0.05, 2800); tone(2300, 0.06, 'sine', 0.05, 2900, 0.1); },
  baa: () => { if (!ac || muted) return; const t = ac.currentTime, o = ac.createOscillator(), l = ac.createOscillator(), lg = ac.createGain(), g = ac.createGain();
    o.type = 'sawtooth'; o.frequency.value = 330; l.frequency.value = 18; lg.gain.value = 25; l.connect(lg); lg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.connect(g); g.connect(master); o.start(t); l.start(t); o.stop(t + 0.65); l.stop(t + 0.65); },
  oink: () => { tone(180, 0.12, 'sawtooth', 0.07, 120); tone(170, 0.14, 'sawtooth', 0.07, 110, 0.16); },
  horn: () => { tone(440, 0.16, 'square', 0.05); tone(349, 0.24, 'square', 0.05, null, 0.2); },
  engine: () => { tone(60, 1.4, 'sawtooth', 0.05, 110); noise(1.2, 0.08, 180, 0.7); },
  grind: () => { noise(0.35, 0.07, 220, 0.8); tone(70, 0.3, 'triangle', 0.04, 60); },
  thunk: () => { noise(0.08, 0.3, 300, 1.5); tone(140, 0.08, 'sine', 0.1, 90); },
  bird: () => { const f = rand(2400, 3400); tone(f, 0.08, 'sine', 0.025, f * 1.3); tone(f * 1.1, 0.1, 'sine', 0.025, f * 0.9, 0.12); },
};

// ================= UI, driven by the server state =================
const now = () => serverNow() / 1000;
const fmtDur = (ms) => { const s = Math.round(ms / 1000); return s >= 3600 ? `${Math.round(s / 360) / 10} giờ` : s >= 60 ? `${Math.round(s / 60)} phút` : `${s} giây`; };
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
const nf = new Intl.NumberFormat('vi-VN');
const cat = () => store.catalog;
const info = (id) => cat().crops[id] || cat().trees?.[id] || cat().goods[id] || null;
const announce = (text) => { $('#farm-announcer').textContent = text; };
const seedsEl = $('#seeds');
const seedToggle = $('#seedToggle');
seedToggle.addEventListener('click', () => {
  const collapsed = seedToggle.closest('.tray').classList.toggle('seeds-collapsed');
  seedToggle.setAttribute('aria-expanded', String(!collapsed));
  seedToggle.querySelector('span').textContent = collapsed ? '⌄' : '⌃';
});
function tweenText(el, to) {
  const from = el._v ?? to; el._v = to;
  if (from === to) { el.textContent = to; return; }
  const t0 = performance.now();
  const step = t => { const k = Math.min(1, (t - t0) / 550); el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))); if (k < 1 && el._v === to) requestAnimationFrame(step); };
  requestAnimationFrame(step);
  const box = el.parentElement; box.classList.remove('bump'); void box.offsetWidth; box.classList.add('bump');
}
let toastT = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1600); }
const tmpV = new THREE.Vector3();
function toScreen(x, y, z) { tmpV.set(x, y, z).project(camera); return { x: (tmpV.x + 1) / 2 * innerWidth, y: (1 - tmpV.y) / 2 * innerHeight, behind: tmpV.z > 1 }; }
function floater(text, x, y, z, color) {
  const s = toScreen(x, y, z), el = document.createElement('div'); el.className = 'floater'; el.textContent = text; if (color) el.style.color = color;
  document.body.appendChild(el);
  el.animate([{ transform: `translate(${s.x}px, ${s.y}px) translate(-50%, 0) scale(.7)`, opacity: 0 }, { transform: `translate(${s.x}px, ${s.y - 30}px) translate(-50%, 0) scale(1.1)`, opacity: 1, offset: 0.2 }, { transform: `translate(${s.x}px, ${s.y - 70}px) translate(-50%, 0)`, opacity: 0 }], { duration: 1300, easing: 'ease-out' }).onfinish = () => el.remove();
}
function flyTo(fromX, fromY, target, make, delay = 0) {
  const r = target.getBoundingClientRect();
  flyBetween(fromX, fromY, r.left + r.width / 2, r.top + r.height / 2, make, delay, () => target.animate([{ transform: 'scale(1.15)' }, { transform: 'scale(1)' }], { duration: 200 }));
}
function flyBetween(fromX, fromY, tx, ty, make, delay = 0, done) {
  const el = make(); document.body.appendChild(el);
  const midX = (fromX + tx) / 2 + rand(-60, 60), midY = Math.min(fromY, ty) - 80;
  el.animate([
    { transform: `translate(${fromX}px, ${fromY}px) translate(-50%, -50%) scale(.4)`, opacity: 0 },
    { transform: `translate(${fromX}px, ${fromY - 40}px) translate(-50%, -50%) scale(1.1)`, opacity: 1, offset: 0.2 },
    { transform: `translate(${midX}px, ${midY}px) translate(-50%, -50%) scale(.9)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${tx}px, ${ty}px) translate(-50%, -50%) scale(.5)`, opacity: 0.6 },
  ], { duration: 900, delay, easing: 'ease-in-out', fill: 'backwards' }).onfinish = () => { el.remove(); if (done) done(); };
}

function renderHUD() {
  const me = store.me; if (!me) return;
  const gold = G.holdGold ?? me.gold, ge = $('#gold'); if (ge._v !== gold) tweenText(ge, gold);
  $('#lvl').textContent = $('#lvl2').textContent = me.level;
  $('#ring').style.setProperty('--p', Math.min(100, me.levelInto / Math.max(1, me.levelNeed) * 100));
  $('#xptext').textContent = `${nf.format(me.levelInto)} / ${nf.format(me.levelNeed)} EXP`;
  const n = Object.values(me.inventory).reduce((a, b) => a + b, 0);
  const bd = $('#khoBadge'); bd.hidden = n === 0; bd.textContent = n > 99 ? '99+' : n;
  renderBulk();
}
let seedsKey = '';
function renderSeeds() {
  const me = store.me, crops = Object.values(cat().crops).sort((a, b) => a.level - b.level || a.seed - b.seed);
  if (!G.seed || !crops.some(c => c.id === G.seed && c.level <= me.level)) G.seed = (crops.find(c => c.level <= me.level) || crops[0]).id;
  const key = me.level + '|' + G.seed + '|' + crops.length;
  if (key === seedsKey) return; seedsKey = key;
  seedsEl.innerHTML = '';
  crops.forEach(c => {
    const locked = c.level > me.level, sprite = itemSprite(c.id);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'seed' + (locked ? ' locked' : '');
    b.dataset.crop = c.id; b.setAttribute('aria-pressed', String(c.id === G.seed));
    b.setAttribute('aria-description', locked ? 'Chưa mở khóa' : `Giá ${c.seed} vàng một hạt`);
    b.innerHTML = (sprite ? `<img src="${sprite}" alt="" loading="lazy" decoding="async">` : `<span class="emo">${c.emoji}</span>`)
      + `<span><b>${c.name}</b>${locked ? `<span class="lock">Cấp ${c.level}</span>` : `<span class="meta"><span><i></i>${c.seed}</span><span><i class="clock"></i>${fmtDur(c.growMs)}</span></span>`}</span>`;
    b.addEventListener('click', () => {
      initAudio();
      if (locked) { toast(`${c.name} mở ở cấp ${c.level}`); return; }
      G.seed = c.id; seedsKey = ''; renderSeeds(); toast(`Đã chọn hạt ${c.name}`);
      seedToggle.closest('.tray').classList.add('seeds-collapsed'); seedToggle.setAttribute('aria-expanded', 'false'); seedToggle.querySelector('span').textContent = '⌄';
    });
    seedsEl.appendChild(b);
  });
  seedsEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
let busyBulk = false;
function renderBulk() {
  const me = store.me, ps = me.plots;
  const ripe = ps.some(p => p.crop && p.ready), dry = ps.some(p => p.crop && !p.ready && !p.watered && !p.tree), empty = ps.some(p => !p.crop);
  $('#bHarvest').disabled = !ripe || busyBulk; $('#bWater').disabled = !dry || busyBulk; $('#bPlant').disabled = !empty || busyBulk;
  const nx = me.expandNext, bx = $('#bExpand');
  bx.hidden = !nx;
  if (nx) { bx.textContent = `Mở đất · ${nf.format(nx.gold)}`; bx.setAttribute('aria-label', `Mở đất · ${nf.format(nx.gold)}, mở rộng thêm ${nx.plots} ô đất, cần cấp ${nx.level}`); bx.disabled = busyBulk || me.level < nx.level || me.gold < nx.gold; bx.title = me.level < nx.level ? `Cần cấp ${nx.level}` : ''; }
}

const ERR = {
  not_enough_gold: 'Không đủ vàng', level_too_low: 'Chưa đủ cấp để làm việc này', tax_due: 'Cần trả thuế đất trước khi gieo trồng',
  plot_busy: 'Ô đất đang có cây', not_ready: 'Cây chưa chín', already_ready: 'Cây đã chín, không cần tưới', already_watered: 'Ô này đã tưới rồi',
  no_plot: 'Không có cây ở ô này', nothing_ready: 'Chưa có cây nào chín', nothing_to_water: 'Không có ô nào cần tưới', no_empty_plot: 'Không còn ô trống',
  not_enough_items: 'Kho không đủ hàng', rate_limited: 'Bạn thao tác nhanh quá, đợi một chút nhé', max_plots: 'Đã mở hết đất',
  state_changed: 'Trang trại vừa thay đổi, đang cập nhật', not_logged_in: 'Bạn chưa đăng nhập. Hãy mở trang trại từ Chat.', offline: 'Mất kết nối, thử lại sau',
};
function fail(e) {
  const msg = ERR[e.code] || 'Có lỗi xảy ra, thử lại nhé';
  toast(msg); sfx.error(); announce(msg);
  if (['state_changed', 'no_plot', 'not_ready', 'already_ready'].includes(e.code)) refresh().catch(() => {});
}

// ---- server state -> scene ----
let lastMe = null;
function ensurePlots(n, first) {
  for (let i = plots.length; i < Math.min(n, PLOT_CAP); i += 1) {
    const p = makePlot(i);
    if (!first) { p.birth = 0; p.soil.scale.setScalar(0.01); }
  }
}
function applyView(p, v, first) {
  const hadCrop = p.cropKey, wasWatered = p.watered;
  if (v.crop) {
    p.cropKey = v.crop; p.isTree = !!v.tree; p.plantedAt = v.plantedAt / 1000;
    p.readyAt = (v.readyAt ?? v.plantedAt) / 1000; p.dur = Math.max(1, p.readyAt - p.plantedAt);
    p.serverReady = !!v.ready; p.watered = !!v.watered; p.fruits = v.fruits || 0;
    if (p.state === 'empty') { p.state = 'growing'; p.stage = null; p.out = 0; p.crop.position.y = 0.3; }
    else if (p.state === 'ripe' && !p.serverReady && p.isTree) { p.state = 'growing'; p.stage = null; }
    p.tint.set(p.watered ? WET : DRY); if (first) p.mat.color.copy(p.tint);
    if (!first && !hadCrop) { emit(p.x, 0.4, p.z, 0x8a5a32, 22, { speed: 2.2, up: 3, size: 0.16, spread: 0.8 }); sfx.plant(); }
    if (!first && hadCrop && !wasWatered && p.watered) { emit(p.x, 0.6, p.z, 0x9fe0ff, 20, { speed: 1.2, up: 2.5, grav: -1, life: 1, size: 0.14, spread: 0.9 }); sfx.water(); }
  } else if (hadCrop) {
    if (!first) {
      emit(p.x, 0.8, p.z, cropColor(hadCrop), 26, { speed: 2.5, up: 4, size: 0.18, spread: 0.7 });
      emit(p.x, 0.8, p.z, 0x7fc44a, 14, { speed: 2, up: 3, size: 0.14, spread: 0.7 });
      p.out = 1; sfx.harvest();
    } else p.crop.visible = false;
    Object.assign(p, { state: 'empty', stage: null, cropKey: null, watered: false, isTree: false, fruits: 0, serverReady: false });
    p.tint.set(DRY); if (first) p.mat.color.copy(p.tint);
  }
}
const luxuryScene = new Map(), luxuryLoader = new THREE.TextureLoader();
function syncLuxuryScene(luxury) {
  const decor = luxury?.decor || [], pets = luxury?.pets || [], ids = [...decor, ...pets];
  for (const [id, sprite] of luxuryScene) if (!ids.includes(id)) { scene.remove(sprite); sprite.material.map.dispose(); sprite.material.dispose(); luxuryScene.delete(id); }
  for (const [n, id] of ids.entries()) {
    let sprite = luxuryScene.get(id);
    if (!sprite) {
      const path = luxurySprite(id); if (!path) continue;
      const texture = luxuryLoader.load(path); texture.encoding = THREE.sRGBEncoding;
      sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
      scene.add(sprite); luxuryScene.set(id, sprite);
    }
    const row = Math.floor(n / 4), count = Math.min(4, ids.length - row * 4);
    sprite.position.set(GALLERY.x + (n % 4 - (count - 1) / 2) * 2.15,
      pets.includes(id) ? 0.95 : 1.15, GALLERY.z - 1 + (row - (Math.ceil(ids.length / 4) - 1) / 2) * 2.0);
    sprite.scale.set(pets.includes(id) ? 1.65 : 1.8, pets.includes(id) ? 1.65 : 1.8, 1);
  }
}
let guardDogSprite;
function syncGuardDog(active) {
  if (active && !guardDogSprite) {
    const dog = new THREE.Group(), fur = 0xb8743f, cream = 0xf4dcc0, dark = 0x392b26;
    const body = mesh(new THREE.SphereGeometry(0.48, 10, 8), fur, 0, 0.65, 0, dog); body.scale.set(0.78, 0.7, 1.35);
    const chest = mesh(new THREE.SphereGeometry(0.3, 8, 6), cream, 0, 0.64, 0.34, dog); chest.scale.set(0.9, 1.1, 0.48);
    const head = mesh(new THREE.SphereGeometry(0.32, 10, 8), fur, 0, 0.91, 0.52, dog); head.scale.set(0.95, 0.9, 1);
    const muzzle = mesh(new THREE.SphereGeometry(0.18, 8, 6), cream, 0, 0.81, 0.79, dog); muzzle.scale.set(1.2, 0.68, 1.1);
    mesh(new THREE.SphereGeometry(0.07, 6, 5), dark, 0, 0.85, 0.97, dog);
    [-1, 1].forEach(side => {
      const ear = mesh(new THREE.ConeGeometry(0.14, 0.31, 5), dark, side * 0.22, 1.23, 0.47, dog); ear.rotation.z = -side * 0.22;
      mesh(new THREE.SphereGeometry(0.045, 5, 4), dark, side * 0.14, 0.99, 0.77, dog);
      [-0.35, 0.35].forEach(z => box(0.16, 0.43, 0.18, fur, side * 0.29, 0.25, z, dog));
    });
    const tail = mesh(new THREE.ConeGeometry(0.12, 0.56, 6), fur, 0, 0.89, -0.63, dog); tail.rotation.x = -0.65;
    dog.userData.tail = tail; dog.position.set(LANE[0], 0, HOME.z); scene.add(dog); guardDogSprite = dog;
  }
  if (guardDogSprite) guardDogSprite.visible = !!active;
}
function onState() {
  const me = store.me, first = !lastMe;
  syncLayout(me);
  MILL_LEVEL = cat().machines?.coixay?.level ?? MILL_LEVEL;
  if (!VISIT) { // đang đi thăm: cảnh hiện nhà người khác, trạng thái của mình chỉ cập nhật HUD
    ensurePlots(me.plotsCount, first);
    for (const v of me.plots) if (v.idx < plots.length) applyView(plots[v.idx], v, first);
  }
  if (!first && me.level > lastMe.level) {
    const el = $('#lvlup'); el.textContent = `Lên cấp ${me.level}!`; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    sfx.level(); announce(`Lên cấp ${me.level}`);
    const fp = farmer.root.position;
    [0xff5d73, 0xffd23f, 0x5fd0ff, 0x7fe07a, 0xc58bff].forEach(c => emit(fp.x, 2.2, fp.z, c, 14, { speed: 3.5, up: 6, grav: 6, life: 1.4, size: 0.16 }));
  }
  if (me.level >= MILL_LEVEL && mill.state === 'locked') {
    if (first) { mill.state = 'idle'; mill.site.visible = false; mill.groups.forEach(o => { o.visible = true; o.scale.setScalar(1); }); }
    else if (lastMe.level < MILL_LEVEL) { mill.state = 'pending'; setTimeout(unlockMill, 1700); }
  }
  lastMe = me;
  renderSeeds(); renderHUD(); ensureStations(); ensureHerd(); syncGuest(); if (!VISIT) { herd.sync(me); syncLuxuryScene(me.luxury); syncGuardDog(me.dog?.active); }
}
subscribe(onState);

// ---- plot actions: animate at once, let the server decide ----
const ACT_COL = { plant: 0x7cc84a, water: 0x4aa3df, harvest: 0xffc23a };
const ripples = [];
const rippleGeo = new THREE.RingGeometry(0.55, 0.72, 40); rippleGeo.rotateX(-Math.PI / 2);
function ripple(x, y, z, color = 0xffffff) {
  const m = new THREE.Mesh(rippleGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }));
  m.position.set(x, y, z); scene.add(m); ripples.push({ m, t: 0 });
}
function plotAction(p) {
  if (p.pending || p.busy) return null;
  if (p.state === 'empty') return 'plant';
  if (p.state === 'ripe') return 'harvest';
  if (p.state === 'growing' && !p.watered && !p.isTree) return 'water';
  return null;
}
function tapPlot(p) {
  initAudio();
  if (VISIT) { visitTap(p); return; }
  const a = plotAction(p);
  ripple(p.x, 0.34, p.z, a ? ACT_COL[a] : 0xffffff);
  if (!a) {
    if (p.state === 'growing' && !p.busy && !p.pending) toast(`${info(p.cropKey)?.name || 'Cây'} chín sau ${fmtClock(Math.max(0, Math.ceil(p.readyAt - now())))}${p.watered ? ', đã tưới rồi' : ''}`);
    return;
  }
  if (a === 'plant') {
    const c = cat().crops[G.seed], me = store.me;
    if (me.level < c.level) { toast(`${c.name} mở ở cấp ${c.level}`); sfx.error(); return; }
    if (me.gold < c.seed) { toast(`Cần ${c.seed} vàng để gieo ${c.name}. Bán nông sản ở sạp chợ nhé.`); sfx.error(); return; }
    p.pendingCrop = G.seed;
  }
  p.pending = a; p.marker.material.color.set(ACT_COL[a]); p.marker.visible = true; farmer.queue.push(p);
}
const flyImg = (id) => () => { const sp = itemSprite(id), el = document.createElement(sp ? 'img' : 'div'); el.className = 'fly'; if (sp) { el.src = sp; el.alt = ''; } else el.textContent = info(id)?.emoji || '•'; return el; };
function flyToKho(id, n, fromX, fromY) {
  for (let i = 0; i < Math.min(n, 6); i++) flyTo(fromX + rand(-25, 25), fromY, $('#khoBtn'), flyImg(id), i * 120);
}
async function applyAction(p) {
  const a = p.pending, crop = p.pendingCrop;
  p.pending = null; p.marker.visible = false; p.busy = true;
  try {
    if (a === 'plant') {
      const c = cat().crops[crop];
      await doAct('/plant', { idx: p.i, crop });
      floater(`-${c.seed} vàng`, p.x, 1.4, p.z, '#ffe27a'); announce(`Đã gieo ${c.name}`);
    } else if (a === 'water') {
      await doAct('/water', { idx: p.i });
      floater('Tươi tốt', p.x, 1.4, p.z, '#bff0ff'); announce('Đã tưới nước');
    } else if (a === 'harvest') {
      const r = await doAct('/harvest', { idx: p.i }), q = r.reward || {}, s = toScreen(p.x, 1, p.z), name = info(q.item)?.name || 'nông sản';
      flyToKho(q.item, q.quantity || 1, s.x, s.y);
      floater(`+${q.quantity} ${name}${q.xp ? '  +' + q.xp + ' EXP' : ''}`, p.x, 1.6, p.z); announce(`Thu ${q.quantity} ${name}`);
    }
  } catch (e) { fail(e); } finally { p.busy = false; }
}

// ---- bulk actions ----
async function bulk(path, body, okText) {
  if (busyBulk) return; busyBulk = true; renderBulk(); initAudio();
  try { const r = await doAct(path, body); if (okText) { toast(okText(r)); announce(okText(r)); } return r; }
  catch (e) { fail(e); } finally { busyBulk = false; if (store.me) renderBulk(); }
}
$('#bHarvest').addEventListener('click', async () => {
  const r = await bulk('/harvest-all', {}, (x) => `Thu ${x.harvested} ô${x.reward?.xp ? ', +' + x.reward.xp + ' EXP' : ''}`);
  if (r?.reward?.items) { const s = toScreen(plots[0].x, 1, plots[0].z); Object.entries(r.reward.items).forEach(([id, q], i) => setTimeout(() => flyToKho(id, Math.min(q, 4), s.x, s.y), i * 150)); }
});
$('#bWater').addEventListener('click', () => bulk('/water-all', {}, (x) => `Đã tưới ${x.watered} ô`));
$('#bPlant').addEventListener('click', () => { const c = cat().crops[G.seed]; bulk('/plant-all', { crop: G.seed }, (x) => `Đã gieo ${x.planted} ô ${c.name}`); });
$('#bExpand').addEventListener('click', () => bulk('/expand', {}, () => 'Đã mở rộng thêm đất'));

// ---- storage + sell (the truck collects) ----
function openStore() {
  initAudio();
  const me = store.me, rows = $('#storeRows'); rows.innerHTML = ''; let total = 0, any = false;
  Object.entries(me.inventory).forEach(([id, n]) => {
    const it = info(id); if (!n) return; any = true;
    const price = it?.sell || 0; total += n * price;
    const sp = itemSprite(id), r = document.createElement('div'); r.className = 'row';
    r.innerHTML = (sp ? `<img src="${sp}" alt="" loading="lazy">` : `<span class="emo">${it?.emoji || '📦'}</span>`)
      + `<div><b>${it?.name || id}</b><small>${price ? 'khoảng ' + nf.format(price) + ' vàng mỗi cái' : 'không bán được'}</small></div><div class="qty">×${nf.format(n)}</div>`;
    rows.appendChild(r);
  });
  if (!any) rows.innerHTML = '<div class="empty">Kho đang trống. Thu hoạch cây chín để có hàng bán.</div>';
  const sb = $('#sellAll'); sb.disabled = !total; sb.textContent = total ? `Bán hết · khoảng ${nf.format(total)} vàng` : 'Bán hết';
  if (truck.state !== 'away') { sb.disabled = true; sb.textContent = 'Xe tải đang chở hàng…'; }
  showDialog($('#store'), sb.disabled ? $('#storeClose') : sb);
}
$('#khoBtn').addEventListener('click', openStore);
$('#storeClose').addEventListener('click', () => hideDialog($('#store'), '#khoBtn'));
$('#store').addEventListener('click', e => { if (e.target.id === 'store') hideDialog($('#store'), '#khoBtn'); });
$('#sellAll').addEventListener('click', async () => {
  if (truck.state !== 'away') return;
  const items = Object.entries(store.me.inventory).filter(([id, n]) => n > 0 && (info(id)?.sell || 0) > 0);
  if (!items.length) return;
  hideDialog($('#store'), '#khoBtn');
  G.holdGold = store.me.gold; // vàng chỉ nhảy lên khi xe tải rời đi
  let total = 0; const kinds = []; let units = 0;
  for (const [id, n] of items) {
    try { const r = await doAct('/sell', { item: id, qty: n }); total += r.gained || 0; kinds.push(id); units += n; }
    catch (e) { fail(e); if (e.code === 'rate_limited') break; }
  }
  if (!total) { G.holdGold = null; renderHUD(); return; }
  truck.pay = total; truck.cargo = Array.from({ length: Math.min(6, Math.ceil(units / 3)) }, (_, i) => kinds[i % kinds.length]);
  truck.state = 'arrive'; truck.t = 0; truck.g.position.set(ROAD_X, 0.03, FAR); truck.g.visible = true;
  toast('Đã gọi xe tải tới chở hàng'); sfx.engine(); announce(`Đã bán hàng, nhận ${nf.format(total)} vàng`); renderHUD();
});
$('#muteBtn').addEventListener('click', () => {
  muted = !muted; $('#muteBtn').classList.toggle('muted', muted);
  $('#muteBtn').setAttribute('aria-label', muted ? 'Bật âm thanh' : 'Tắt âm thanh');
  if (master) master.gain.value = muted ? 0 : 0.6;
});

// ================= Mill: building animation only (work comes with the machines phase) =================
let camFocus = null;
const millTag = document.createElement('div'); millTag.className = 'tag sign'; tagsEl.appendChild(millTag);
function unlockMill() {
  mill.state = 'building'; mill.buildT = 0;
  camFocus = { v: new THREE.Vector3(MILL_X - 3, 0, MILL_Z + 2.5), t: 2.6 };
  const el = $('#lvlup'); el.textContent = 'Mở khoá Cối xay bột!'; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
}
function tapMill() {
  initAudio();
  if (mill.state === 'locked' || mill.state === 'pending') { toast(`Cối xay bột mở khoá ở cấp ${MILL_LEVEL}`); return; }
  if (mill.state === 'building') return;
  openProd('machines', 'coixay');
}
// The other eleven machines live on the workshop street; they are built once the catalog (names, levels) is known.
let stations = null, stationsFirst = true, herd = null;
function ensureHerd() { if (!herd) herd = createHerd({ THREE, scene, mesh, box, animals, hitTargets, bakeVC, actor: props.actor, rand, easeOutBack, itemSprite, cat }); }
function ensureStations() {
  if (stations || !store.catalog) return;
  stations = createStations({ layout, THREE, scene, mesh, box, toon, canvasTex, emit, easeOutBack, bakeVC, hitTargets, sfx, tagsEl, toScreen, place, cat, itemSprite, fmtClock, serverNow, camPos: camTarget,
    onUnlock: s => { camFocus = { v: new THREE.Vector3(s.x - 3, 0, s.z + 3), t: 2.6 }; const el = $('#lvlup'); el.textContent = `Mở khoá ${s.name}!`; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); } });
}
function tapStation(id) {
  initAudio(); const s = stations && stations.byId(id); if (!s) return;
  if (s.state === 'locked') { toast(`${s.name} mở khoá ở cấp ${s.level}`); return; }
  if (s.state === 'building') return;
  openProd('machines', id);
}
const setGrain = lv => { mill.grain.visible = lv > 0.02; const s = 0.35 + 0.65 * lv; mill.grain.scale.set(s, 1, s); mill.grain.position.y = 0.1 + 0.7 * lv; };
const millV = new THREE.Vector3();
function updateMill(dt, time) {
  const M = mill;
  const jobs = Object.values(store.me?.machines?.coixay || {}), cur = jobs.find(j => j.processing) || jobs.find(j => !j.ready);
  const queued = jobs.reduce((n, j) => n + (j.queue || 0), 0);
  const cycle = cur && (cur.cycleMs || cat().machines.coixay.recipes[cur.recipe]?.ms || 1);
  const k = cur ? THREE.MathUtils.clamp(1 - ((cur.currentReadyAt || cur.readyAt) - serverNow()) / cycle, 0, 1) : 1;
  if (M.state === 'building') {
    M.buildT += dt;
    M.site.scale.setScalar(Math.max(0.001, 1 - M.buildT / 0.3)); if (M.buildT > 0.3) M.site.visible = false;
    M.groups.forEach((o, i) => {
      const k = (M.buildT - 0.35 - i * 0.2) / 0.45; if (k <= 0) return;
      if (!o.visible) { o.visible = true; sfx.thunk(); emit(MILL_X, 0.5 + i * 0.4, MILL_Z, 0xd8c8a8, 14, { speed: 2, up: 2, size: 0.22, spread: 0.8 }); }
      o.scale.setScalar(Math.max(0.001, easeOutBack(Math.min(1, k))));
    });
    if (M.buildT > 0.35 + M.groups.length * 0.2 + 0.6) {
      M.state = 'idle'; sfx.level();
      [0xffd23f, 0x7fe07a, 0x5fd0ff].forEach(c => emit(MILL_X, 3, MILL_Z, c, 16, { speed: 3, up: 5, grav: 6, life: 1.3, size: 0.16 }));
    }
  } else if (M.state === 'working' || (M.state === 'done' && cur)) {
    if (cur && M.grainFor !== cur.recipe) { M.grainFor = cur.recipe; M.grain.material.color.set(cropColor(Object.keys(cat().machines.coixay.recipes[cur.recipe].in)[0])); }
    M.stone.rotation.y += dt * 3.2; M.crank.rotation.x += dt * 3.2; M.gear.rotation.z -= dt * 2.4;
    M.g.position.x = MILL_X + Math.sin(time * 45) * 0.012;
    setGrain(1 - k);
    if (Math.random() < dt * 14) { const a = rand(0, 6.28); millV.set(Math.cos(a) * 0.9, 2.15, Math.sin(a) * 0.9); M.g.localToWorld(millV); emit(millV.x, millV.y, millV.z, 0xfaf6ea, 1, { speed: 0.5, up: 0.8, grav: -0.4, life: 1.1, size: 0.22, spread: 0.05 }); }
    M.grindT -= dt; if (M.grindT <= 0) { M.grindT = 0.55; sfx.grind(); }
    if (M.state === 'working') {
      M.sack.scale.setScalar(Math.max(0.001, 0.2 + 0.8 * k));
      if (k >= 1) { M.state = 'done'; M.g.position.x = MILL_X; sfx.ripe(); M.sack.getWorldPosition(millV); emit(millV.x, 1.4, millV.z, 0xfff6b0, 16, { speed: 1, up: 2, grav: -0.5, life: 1.2, size: 0.15 }); }
    } else { const b = Math.sin(time * 5) * 0.05; M.sack.scale.set(1 + b, 1 - b, 1 + b); }
  } else if (M.state === 'done') {
    const b = Math.sin(time * 5) * 0.05; M.sack.scale.set(1 + b, 1 - b, 1 + b);
    if (Math.random() < dt * 2) { M.sack.getWorldPosition(millV); emit(millV.x + rand(-0.5, 0.5), rand(1, 1.6), millV.z + rand(-0.5, 0.5), 0xfff6b0, 1, { speed: 0.1, up: 0.6, grav: -0.3, life: 1, size: 0.13, spread: 0 }); }
  } else if (M.state === 'collect') {
    M.t += dt; const k = Math.min(1, M.t / 0.5);
    M.sack.position.y = Math.sin(k * Math.PI) * 0.8; M.sack.scale.setScalar(Math.max(0.001, 1 - k));
    if (k >= 1) { M.state = jobs.some(j => j.ready) ? 'done' : cur ? 'working' : 'idle'; M.sack.position.y = 0; if (M.state === 'idle') setGrain(0); }
  }
  M.crates.forEach((crate, i) => { crate.visible = (M.state === 'working' || M.state === 'done') && i < Math.min(queued, 5); });
  // label over the mill
  let txt = 'Cối xay bột', cls = 'tag sign';
  if (M.state === 'locked' || M.state === 'pending') { txt = `Cối xay bột · cấp ${MILL_LEVEL}`; cls = 'tag sign locked'; }
  else if (M.state === 'working') {
    const left = cur ? Math.max(0, Math.ceil(((cur.currentReadyAt || cur.readyAt) - serverNow()) / 1000)) : 0;
    txt = `Đang xay · ${fmtClock(left)}`; cls = 'tag';
  }
  else if (M.state === 'done') { txt = 'Xong! Chạm để lấy'; cls = 'tag ready'; }
  if (queued > 1) txt += ` · 📦${queued}`;
  if (cur?.cycleMs) {
    const pct = Math.max(0, Math.min(100, Math.round(100 * (1 - ((cur.currentReadyAt || cur.readyAt) - serverNow()) / cur.cycleMs))));
    if (millTag.dataset.progress !== String(pct)) { millTag.style.setProperty('--progress', `${pct}%`); millTag.dataset.progress = String(pct); }
    cls += ' progress';
  }
  if (millTag.dataset.t !== txt) { millTag.textContent = txt; millTag.className = cls; millTag.dataset.t = txt; }
  place(millTag, toScreen(MILL_X, 4.3, MILL_Z), 70);
}

// ================= Farmer behaviour =================
const easeOutBack = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const angLerp = (a, b, t) => { const d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d * t; };
const ACT_DUR = { plant: 0.72, water: 0.95, harvest: 0.64 }, IMPACT = { plant: 0.42, water: 0.42, harvest: 0.34 };
const spoutW = new THREE.Vector3();
function updateFarmer(dt, time) {
  const F = farmer, pos = F.root.position;
  if (!F.task && F.queue.length) {
    // take the closest queued plot next
    let bi = 0, bd = 1e9; F.queue.forEach((p, i) => { const d = Math.hypot(p.x - pos.x, p.z + 1.2 - pos.z); if (d < bd) { bd = d; bi = i; } });
    F.task = F.queue.splice(bi, 1)[0]; F.act = F.task.pending; F.state = 'walk'; F.applied = false;
  }
  let walking = false;
  if (F.state === 'walk' && F.task) {
    const tx = F.task.x, tz = F.task.z + 1.2, dx = tx - pos.x, dz = tz - pos.z, d = Math.hypot(dx, dz);
    if (d < 0.06) { F.state = 'act'; F.t = 0; F.facing = Math.PI; }
    else { const sp = Math.min(d, 6.5 * dt); pos.x += dx / d * sp; pos.z += dz / d * sp; F.facing = Math.atan2(dx, dz); walking = true; }
  }
  F.root.rotation.y = angLerp(F.root.rotation.y, F.facing, 1 - Math.exp(-12 * dt));
  // legs and arms
  if (walking) F.phase += dt * 14;
  const sw = walking ? Math.sin(F.phase) : 0;
  F.legs[0].rotation.x = sw * 0.7; F.legs[1].rotation.x = -sw * 0.7;
  pos.y = walking ? Math.abs(Math.sin(F.phase)) * 0.07 : 0;
  F.tail.rotation.x = walking ? Math.sin(F.phase * 2) * 0.25 : Math.sin(time * 2) * 0.05;
  let armL = -sw * 0.6, armR = sw * 0.6, bend = 0;
  F.hoe.visible = F.can.visible = false; F.basket.visible = true;
  if (F.state === 'act' && F.task) {
    const p = F.task, act = F.act, T = ACT_DUR[act]; F.t += dt; const t = F.t / T;
    if (act === 'plant') {
      F.hoe.visible = true;
      const k = t < 0.5 ? t / 0.5 : 1 - (t - 0.5) / 0.5;
      armR = t < 0.5 ? -2.6 * Math.sin(k * Math.PI / 2) : -2.6 + (t - 0.5) / 0.15 * 2.2; armR = Math.max(-2.6, Math.min(armR, -0.4));
      armL = armR * 0.8; bend = t > 0.5 ? 0.3 * Math.sin(Math.min(1, (t - 0.5) / 0.5) * Math.PI) : 0;
    } else if (act === 'water') {
      F.can.visible = true; armR = -1.15; armL = -0.5; bend = 0.12;
      F.can.rotation.x = t > 0.15 && t < 0.85 ? 0.7 : 0;
      if (t > 0.18 && t < 0.85) {
        F.spoutTip.getWorldPosition(spoutW);
        _e.set(0, F.root.rotation.y, 0); const d = new THREE.Vector3(0, -0.5, 1.4).applyEuler(_e);
        emit(spoutW.x, spoutW.y, spoutW.z, 0x6cc4f5, 2, { dir: d, grav: 9, life: 0.5, size: 0.11, spread: 0.02 });
      }
    } else if (act === 'harvest') {
      bend = 0.55 * Math.sin(Math.min(1, t) * Math.PI); armL = armR = -1.3 * Math.sin(Math.min(1, t) * Math.PI);
    }
    if (!F.applied && F.t >= IMPACT[act]) { F.applied = true; applyAction(p); }
    if (F.t >= T) { if (!F.applied) applyAction(p); F.task = null; F.state = 'idle'; F.can.rotation.x = 0; }
  } else if (!walking) {
    armL = Math.sin(time * 1.6) * 0.05; armR = -armL;
    F.lookT -= dt; if (F.lookT <= 0) { F.lookT = rand(2, 5); F.lookTo = rand(-0.6, 0.6); }
    F.head.rotation.y += ((F.lookTo || 0) - F.head.rotation.y) * (1 - Math.exp(-4 * dt));
  }
  if (walking || F.state === 'act') F.head.rotation.y += (0 - F.head.rotation.y) * (1 - Math.exp(-8 * dt));
  F.arms[0].rotation.x += (armL - F.arms[0].rotation.x) * (1 - Math.exp(-18 * dt));
  F.arms[1].rotation.x += (armR - F.arms[1].rotation.x) * (1 - Math.exp(-18 * dt));
  F.upper.rotation.x += (bend - F.upper.rotation.x) * (1 - Math.exp(-14 * dt));
  F.upper.position.y = 0.6 + (F.state === 'act' ? 0 : Math.sin(time * 2.2) * 0.012);
  F.blinkT -= dt; if (F.blinkT <= 0) { F.blinkT = rand(2.2, 5); F.blink = 0.13; }
  F.blink -= dt; const shut = F.blink > 0;
  F.eyes.forEach(e => { e.scale.y = shut ? 0.2 : 1.3; }); F.glints.forEach(g => { g.visible = !shut; });
}

// ================= Truck behaviour =================
const coinEl = () => { const d = document.createElement('div'); d.className = 'flycoin'; return d; };
function updateTruck(dt, time) {
  const T = truck, g = T.g, z0 = g.position.z;
  if (T.state === 'away') return;
  T.t += dt;
  if (T.state === 'arrive') {
    const k = Math.min(1, T.t / 3.2); g.position.z = FAR + (STOP_Z - FAR) * (1 - Math.pow(1 - k, 3));
    if (k >= 1) {
      T.state = 'load'; T.t = 0; sfx.horn();
      T.crates = T.cargo.map((kind, i) => {
        const slot = new THREE.Vector3(-1.35 + (i % 3) * 0.62, 1.04, i < 3 ? -0.38 : 0.38);
        const c = { m: makeCrate(kind), start: 0.5 + i * 0.3, landed: false,
          from: new THREE.Vector3(CART[0] - 0.8 + (i % 3) * 0.8, 1.6, CART[1]), to: slot.applyAxisAngle(g.up, g.rotation.y).add(g.position) };
        c.m.visible = false; return c;
      });
    }
  } else if (T.state === 'load') {
    let done = true;
    for (const c of T.crates) {
      if (c.landed) continue; done = false;
      const q = (T.t - c.start) / 0.55; if (q < 0) continue;
      const qq = Math.min(1, q); c.m.visible = true;
      c.m.position.lerpVectors(c.from, c.to, qq); c.m.position.y += Math.sin(qq * Math.PI) * 1.4; c.m.rotation.y = qq * Math.PI;
      if (q >= 1) { c.landed = true; g.attach(c.m); T.bounce = 1; sfx.thunk(); emit(c.to.x, c.to.y, c.to.z, 0xd8c8a8, 6, { speed: 1, up: 1.5, size: 0.12 }); }
    }
    if (done && T.t > T.crates[T.crates.length - 1].start + 1) {
      T.state = 'leave'; T.t = 0; sfx.engine();
      const s = toScreen(g.position.x, 2, g.position.z), goldEl = $('#gold').parentElement, pay = T.pay;
      for (let i = 0; i < Math.min(10, 3 + pay / 20 | 0); i++) flyTo(s.x + rand(-20, 20), s.y, goldEl, coinEl, i * 70);
      setTimeout(() => { G.holdGold = null; renderHUD(); sfx.coin(); }, 700);
      floater(`+${pay} vàng`, g.position.x, 3, g.position.z, '#ffe27a');
    }
  } else if (T.state === 'leave') {
    const k = Math.min(1, T.t / 2.8); g.position.z = STOP_Z + (FAR - STOP_Z) * k * k;
    if (k >= 1) { T.state = 'away'; g.visible = false; T.crates.forEach(c => g.remove(c.m)); T.crates = []; }
  }
  const dx = z0 - g.position.z, moving = Math.abs(dx) > 1e-3;
  cart.scale.y = 1 - T.bounce * 0.08;
  T.wheels.forEach(w => { w.rotation.z -= dx / 0.4; });
  T.bounce *= Math.exp(-7 * dt);
  T.body.position.y = (moving ? Math.sin(time * 38) * 0.018 : Math.sin(time * 20) * 0.006) - T.bounce * 0.07;
  if (Math.random() < dt * (moving ? 22 : 8)) emit(g.position.x + 0.5, 0.5, g.position.z + 2.1, 0xcfcac2, 1, { speed: 0.3, up: 0.8, grav: -0.6, life: 1.2, size: 0.3, spread: 0.05 });
  if (moving && Math.abs(dx / dt) > 3 && Math.random() < dt * 30) emit(g.position.x + rand(-0.8, 0.8), 0.35, g.position.z + 1.2, 0xc9b896, 1, { speed: 0.6, up: 0.6, grav: 1, life: 0.8, size: 0.25 });
}

// ================= Animals =================
function updateAnimals(dt, time) {
  for (const a of animals) {
    const g = a.g, pos = g.position;
    if (a.kind === 'prop') continue;
    let moving = false;
    if (a.kind === 'chick') {
      const m = a.follow.g.position, ry = a.follow.g.rotation.y;
      const tx = m.x + a.ox * Math.cos(ry) + a.oz * Math.sin(ry), tz = m.z - a.ox * Math.sin(ry) + a.oz * Math.cos(ry);
      const dx = tx - pos.x, dz = tz - pos.z, d = Math.hypot(dx, dz);
      if (d > 0.15) { const sp = Math.min(d, a.speed * (d > 1 ? 1.6 : 1) * dt); pos.x += dx / d * sp; pos.z += dz / d * sp; g.rotation.y = angLerp(g.rotation.y, Math.atan2(dx, dz), 0.2); moving = true; }
      if (!moving && Math.random() < dt * 0.6) a.peck = 0.4;
    } else {
      const dx = a.tx - pos.x, dz = a.tz - pos.z, d = Math.hypot(dx, dz);
      if (a.wait > 0) {
        a.wait -= dt;
        if (a.wait <= 0) { const [x0, z0, x1, z1] = a.area; a.tx = rand(x0, x1); a.tz = rand(z0, z1); }
        else if (a.kind !== 'pig' && Math.random() < dt * (a.kind === 'hen' ? 1.2 : 0.3)) a.peck = a.kind === 'hen' ? 0.35 : 1.4;
      } else if (d < 0.1) a.wait = rand(1, 4);
      else { const sp = Math.min(d, a.speed * dt); pos.x += dx / d * sp; pos.z += dz / d * sp; g.rotation.y = angLerp(g.rotation.y, Math.atan2(dx, dz), 1 - Math.exp(-6 * dt)); moving = true; }
    }
    // head: peck/graze
    if (a.peck > 0) { a.peck -= dt; a.head.rotation.x = a.kind === 'sheep' ? 0.7 : Math.abs(Math.sin(a.peck * 18)) * 0.9; }
    else a.head.rotation.x *= 0.85;
    // hop when tapped, waddle when walking
    if (a.vy !== 0 || a.hop > 0) { a.vy -= 20 * dt; a.hop = Math.max(0, a.hop + a.vy * dt); if (a.hop === 0) a.vy = 0; }
    pos.y = a.hop + (moving ? Math.abs(Math.sin(time * (a.kind === 'chick' ? 22 : 12) + pos.x)) * (a.kind === 'sheep' || a.kind === 'pig' ? 0.04 : 0.06) : 0);
    g.rotation.z = moving ? Math.sin(time * 12 + pos.x) * 0.06 : 0;
  }
  // grown animals keep a body's width apart (less when their field is crowded), and stay inside it
  const herds = new Map();
  for (const a of animals) if (a.area) herds.set(a.area, (herds.get(a.area) || 0) + 1);
  const spacing = ([x0, z0, x1, z1], count) => THREE.MathUtils.clamp(Math.sqrt((x1 - x0) * (z1 - z0) / count) * 0.85, 1.1, 1.65);
  for (const [area, count] of herds) herds.set(area, spacing(area, count));
  for (let i = 0; i < animals.length; i++) for (let j = i + 1; j < animals.length; j++) {
    const a = animals[i], b = animals[j]; if (a.kind === 'chick' || b.kind === 'chick' || (a.kind === 'prop' && b.kind === 'prop')) continue;
    const dx = b.g.position.x - a.g.position.x, dz = b.g.position.z - a.g.position.z, d = Math.hypot(dx, dz), min = herds.get(a.area || b.area) ?? 1.15;
    if (d < min && d > 1e-4) {
      const k = (min - d) / d;
      if (a.kind !== 'prop') { a.g.position.x -= dx * k * (b.kind === 'prop' ? 1 : 0.5); a.g.position.z -= dz * k * (b.kind === 'prop' ? 1 : 0.5); }
      if (b.kind !== 'prop') { b.g.position.x += dx * k * (a.kind === 'prop' ? 1 : 0.5); b.g.position.z += dz * k * (a.kind === 'prop' ? 1 : 0.5); }
    }
  }
  for (const a of animals) if (a.area) {
    const [x0, z0, x1, z1] = a.area, p = a.g.position;
    p.x = THREE.MathUtils.clamp(p.x, x0, x1); p.z = THREE.MathUtils.clamp(p.z, z0, z1);
  }
}
function tapAnimal(a) {
  initAudio();
  if (a.hop > 0) return;
  a.vy = 5.5; a.hop = 0.001;
  ({ hen: sfx.cluck, chick: sfx.peep, sheep: sfx.baa, pig: sfx.oink })[a.kind]?.();
  emit(a.g.position.x, 1, a.g.position.z, 0xff7aa2, 8, { speed: 1, up: 2.5, grav: -0.5, life: 1, size: 0.16 });
}

// ================= Camera & input =================
const camTarget = new THREE.Vector3(HOME.x, 0, HOME.z + 1.2), panVel = new THREE.Vector3();
const EL = 0.84; // camera pitch (radians above horizon)
function clampCam() { camTarget.x = THREE.MathUtils.clamp(camTarget.x, -20, 50); camTarget.z = THREE.MathUtils.clamp(camTarget.z, -15, 44); }
let zoom = 1, zoomGoal = 1, intro = 1.7;
function baseDist() { return innerWidth < innerHeight ? 92 : 62; } // far away through a narrow lens: the painted buildings keep their shape at the edges
function placeCamera() {
  const d = baseDist() * zoom * intro;
  camera.position.set(camTarget.x, camTarget.y + Math.sin(EL) * d, camTarget.z + Math.cos(EL) * d);
  camera.lookAt(camTarget);
  scene.fog.near = d + 30; scene.fog.far = d + 130;
  sun.position.set(camTarget.x - 16, 28, camTarget.z + 14); sun.target.position.copy(camTarget);
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  pScale.value = innerHeight * renderer.getPixelRatio() / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
}
window.addEventListener('resize', resize); resize();

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
hitTargets.push(stallHit, truck.g, mill.hit, pondHit, ...animals.map(a => a.g)); // ô đất tự thêm vào khi được tạo
function pickAt(cx, cy) {
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(hitTargets, true);
  for (const h of hits) { let o = h.object; while (o) { if (o.userData.plot || o.userData.stall || o.userData.animal || o.userData.truck || o.userData.mill || o.userData.pond || o.userData.station) return o.userData; o = o.parent; } }
  return null;
}
function groundAt(cx, cy, out) {
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1); ray.setFromCamera(ndc, camera);
  return ray.ray.intersectPlane(groundPlane, out);
}
const pointers = new Map(); let drag = null, pinch = null, hovered = null;
const anchor = new THREE.Vector3(), cur = new THREE.Vector3();
canvas.addEventListener('pointerdown', e => {
  canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  camFocus = null;
  if (pointers.size === 1) { drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false }; panVel.set(0, 0, 0); groundAt(e.clientX, e.clientY, anchor); }
  else if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoomGoal }; drag = null; }
});
canvas.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) {
    if (e.pointerType === 'mouse') { const h = pickAt(e.clientX, e.clientY); setHover(h && h.plot ? h.plot : null); canvas.classList.toggle('hoverable', !!h); }
    return;
  }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
    zoomGoal = zoom = THREE.MathUtils.clamp(pinch.z * pinch.d / Math.max(d, 1), 0.5, 1.45); placeCamera();
  } else if (drag) {
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 7) { drag.moved = true; canvas.classList.add('dragging'); }
    if (drag.moved && groundAt(e.clientX, e.clientY, cur)) {
      const d = anchor.clone().sub(cur), tn = performance.now(), secs = Math.max(8, tn - (drag.lt || tn - 16)) / 1000; drag.lt = tn;
      panVel.copy(d).divideScalar(secs).clampLength(0, 40);
      camTarget.add(d); clampCam(); placeCamera();
    }
  }
});
function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId); canvas.classList.remove('dragging');
  if (!drag || !drag.lt || performance.now() - drag.lt > 80) panVel.set(0, 0, 0); // a pause before release means no fling
  if (drag && !drag.moved && performance.now() - drag.t < 600 && pointers.size === 0) {
    const h = EDIT ? (editTap(e.clientX, e.clientY), null) : pickAt(e.clientX, e.clientY);
    if (h && h.plot) tapPlot(h.plot); else if (h && h.stall) openStore(); else if (h && h.animal) tapAnimal(h.animal); else if (h && h.truck) { initAudio(); sfx.horn(); truck.bounce = 1; } else if (h && h.mill) tapMill(); else if (h && h.pond) openProd('fish'); else if (h && h.station) tapStation(h.station);
  }
  if (pointers.size < 2) pinch = null;
  if (pointers.size === 0) drag = null;
}
canvas.addEventListener('pointerup', endPointer); canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', e => { e.preventDefault(); zoomGoal = THREE.MathUtils.clamp(zoomGoal * Math.exp(e.deltaY * 0.0012), 0.5, 1.45); }, { passive: false });
function setHover(p) {
  if (hovered === p) return;
  if (hovered) hovered.mat.emissive.set(0x000000);
  hovered = p; if (p) p.mat.emissive.set(0x2a1a08);
  const act = p ? plotAction(p) : null, sc = G.seed && store.catalog ? store.catalog.crops[G.seed] : null;
  $('#hint').textContent = act === 'plant' && sc ? `Gieo ${sc.name} (${sc.seed} vàng)` : act === 'water' ? 'Tưới nước: cây Tươi tốt, thêm 50% EXP khi thu' : act === 'harvest' ? 'Thu hoạch vào kho' : 'Chạm ô đất trống để gieo hạt đang chọn';
}

// ================= Main loop =================
// ================= Static batching (phones are CPU-bound on draw calls) =================
// Every static mesh that shares a material becomes one mesh; moving things are left alone.
function mergeStatic(skip) {
  scene.updateMatrixWorld(true);
  const byMat = new Map();
  scene.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o.userData.plot || !o.material.visible || o.material.transparent) return;
    for (let p = o; p; p = p.parent) if (skip.has(p)) return;
    if (!byMat.has(o.material)) byMat.set(o.material, []);
    byMat.get(o.material).push(o);
  });
  for (const [mat, list] of byMat) {
    if (list.length < 2) continue;
    const geos = list.map(o => { const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); g.applyMatrix4(o.matrixWorld); return g; });
    const names = ['position', 'normal', 'uv', 'color'].filter(n => geos.every(g => g.attributes[n]));
    const merged = new THREE.BufferGeometry();
    names.forEach(n => {
      const size = geos[0].attributes[n].itemSize, arr = new Float32Array(geos.reduce((s, g) => s + g.attributes[n].count * size, 0));
      let o = 0; geos.forEach(g => { arr.set(g.attributes[n].array, o); o += g.attributes[n].array.length; });
      merged.setAttribute(n, new THREE.BufferAttribute(arr, size));
    });
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged, mat); m.castShadow = m.receiveShadow = list.some(o => o.castShadow);
    m.matrixAutoUpdate = false; scene.add(m);
    list.forEach(o => o.parent.remove(o)); geos.forEach(g => g.dispose());
  }
  scene.traverse(o => { // whatever stayed and never moves skips per-frame matrix work
    for (let p = o; p; p = p.parent) if (skip.has(p)) return;
    o.updateMatrix(); o.matrixAutoUpdate = false;
  });
}
buildFlora();

// Bake the rigid, untextured parts of a moving object into one vertex-coloured mesh;
// parts listed in keep (and their children) still animate on their own.
const vcMats = {};
const vcMat = flat => vcMats[flat] || (vcMats[flat] = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: grad, flatShading: flat }));
function bakeVC(root, keep = []) {
  const skip = new Set(keep); root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), buckets = { false: [], true: [] }, gone = [];
  root.traverse(o => {
    if (o === root || !o.isMesh) return;
    for (let p = o; p && p !== root; p = p.parent) if (skip.has(p)) return;
    const m = o.material; if (!m.isMeshToonMaterial || m.map || m.transparent) return;
    buckets[!!m.flatShading].push([o.geometry, new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), m.color]); gone.push(o);
  });
  if (gone.length < 2) return;
  gone.forEach(o => o.parent.remove(o));
  for (const f of [false, true]) if (buckets[f].length) { const me = new THREE.Mesh(merge(buckets[f]), vcMat(f)); me.castShadow = me.receiveShadow = true; root.add(me); }
}
animals.forEach(a => { bakeVC(a.head); bakeVC(a.g, [a.head]); });
farmer.legs.forEach(l => bakeVC(l));
farmer.arms.forEach(a => bakeVC(a, [farmer.hoe, farmer.can, farmer.basket]));
[farmer.hoe, farmer.can, farmer.basket].forEach(t => bakeVC(t));
bakeVC(farmer.head, [...farmer.eyes, ...farmer.glints, farmer.tail]);
bakeVC(farmer.upper, [...farmer.arms, farmer.head]);
mill.groups.forEach(gp => bakeVC(gp, [mill.stone, mill.grain]));
[mill.stone, mill.sack, mill.site, truck.body, ...truck.wheels].forEach(o => bakeVC(o));

// tiny parts (eyes, buttons, beaks) cast shadows nobody sees but cost a draw call each
scene.traverse(o => { if (o.isMesh && !o.isInstancedMesh) { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); const s = new THREE.Vector3(); o.getWorldScale(s); if (o.geometry.boundingSphere.radius * Math.max(s.x, s.y, s.z) < 0.16) o.castShadow = false; } });
mergeStatic(new Set([sun, sun.target, farmer.root, guest.root, truck.g, mill.g, mill.site, mill.hit, pondHit, picture, sails, cart, ...ducks.map(d => d.m), ...animals.map(a => a.g), ...clouds, ...flies.map(f => f.g), ...plots.flatMap(p => [p.crop, p.marker])]));

// Drop resolution, then shadow detail, when frames stay slow (weak phones)
let qualT = 0;
function adaptQuality(gap) {
  qualT += gap; if (qualT < 2000 || perf.gap.length < 90) return; qualT = 0;
  const median = perf.gap.slice(-90).sort((a, b) => a - b)[45];
  if (median <= 22) return;
  const pr = renderer.getPixelRatio();
  if (pr > 1) { renderer.setPixelRatio(Math.max(1, pr - 0.5)); resize(); }
  else if (sun.shadow.mapSize.x > 1024) { sun.shadow.mapSize.set(1024, 1024); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  else if (sun.castShadow) sun.castShadow = false; // last resort on low-end phones: no shadow pass at all
}

// keep world labels fully on screen
const place = (el, s, m = 40) => {
  const visible = !s.behind && s.x >= -m && s.x <= innerWidth + m && s.y >= 80 && s.y <= innerHeight - 220;
  if (el._visible !== visible) { el._visible = visible; el.style.visibility = visible ? '' : 'hidden'; }
  if (!visible) return;
  const tf = `translate(${Math.round(THREE.MathUtils.clamp(s.x, m, innerWidth - m))}px, ${Math.round(s.y)}px) translate(-50%, -100%)`;
  if (el._tf !== tf) { el._tf = tf; el.style.transform = tf; } // no style work while the camera is still
};
// shadows redraw every other frame: half the shadow-pass draw calls, lag not visible at walking speed
sun.shadow.autoUpdate = false; let shadowTick = 0;
let last = performance.now(), time = 0, birdT = 4;
const perf = { gap: [], work: [] };
function frame(t) {
  requestAnimationFrame(frame);
  const w0 = performance.now(), gap = t - last;
  const dt = Math.min(gap / 1000, 0.05); last = t; time += dt;
  windU.value = time;
  const swim = time * 0.16, bob = Math.sin(time * 2) * 0.03;
  ducks.forEach(({ m, dx, dz }) => { const back = Math.sin(swim) > 0 ? 1 : -1; m.position.set(POND.x - 0.6 + Math.cos(swim) * 1.5 + dx * back, bob, POND.z - 0.9 + Math.sin(swim) * 0.35 + dz); m.scale.x = back; }); // the drawings look left
  if (guardDogSprite?.visible) {
    const a = time * 0.18 + Math.PI;
    const lap = (v, from, to) => (from + to) / 2 + Math.sign(v) * Math.min(1, Math.abs(v) * 1.42) * (to - from) / 2, at = guardDogSprite.position, x = lap(Math.cos(a), LANE[0], LANE[2]), z = lap(Math.sin(a), LANE[1], LANE[3]); // around the beds, along the lane
    if (Math.hypot(x - at.x, z - at.z) > 1e-4) guardDogSprite.rotation.y = angLerp(guardDogSprite.rotation.y, Math.atan2(x - at.x, z - at.z), 1 - Math.exp(-10 * dt));
    at.set(x, Math.abs(Math.sin(time * 7)) * 0.08, z);
    guardDogSprite.userData.tail.rotation.z = Math.sin(time * 9) * 0.4;
  }
  zoom += (zoomGoal - zoom) * (1 - Math.exp(-8 * dt));
  if (intro > 1) intro = Math.max(1, intro - dt * 0.9 * (intro - 0.95));
  if (!$('#boot').hidden) intro = Math.max(intro, 1.25);
  if (!pointers.size && panVel.lengthSq() > 1e-4) { camTarget.addScaledVector(panVel, dt); panVel.multiplyScalar(Math.exp(-6 * dt)); clampCam(); }
  if (camFocus) { camTarget.lerp(camFocus.v, 1 - Math.exp(-2.5 * dt)); camFocus.t -= dt; if (camFocus.t <= 0) camFocus = null; }
  placeCamera();
  for (let i = ripples.length - 1; i >= 0; i--) {
    const r = ripples[i]; r.t += dt; const k = r.t / 0.5;
    r.m.scale.setScalar(1 + k * 1.6); r.m.material.opacity = 0.9 * (1 - k);
    if (k >= 1) { scene.remove(r.m); r.m.material.dispose(); ripples.splice(i, 1); }
  }

  // crops grow
  const n = now();
  for (const p of plots) {
    if (p.state === 'growing' || p.state === 'ripe') {
      const prog = (n - p.plantedAt) / p.dur;
      // Cây thường chín khi đồng hồ tới readyAt; cây ăn quả chỉ chín khi server báo còn quả.
      const ripeNow = p.serverReady || (!p.isTree && n >= p.readyAt);
      const stage = ripeNow ? 'ripe' + (p.isTree ? ':' + Math.min(12, p.fruits) : '') : prog < 0.3 ? 'seed' : 'grow';
      if (stage !== p.stage) {
        p.stage = stage; p.crop.geometry = template(p.cropKey, ripeNow ? 'ripe' : stage, p.fruits); p.crop.visible = true; p.pop = 0;
        if (ripeNow && p.state !== 'ripe') { p.state = 'ripe'; sfx.ripe(); emit(p.x, 1, p.z, 0xfff2a0, 14, { speed: 1, up: 2, grav: -0.5, life: 1.2, size: 0.15, spread: 0.8 }); if (hovered === p) { hovered = null; setHover(p); } }
      }
      p.pop = Math.min(1, p.pop + dt * 2.6);
      const s = 0.55 + 0.45 * easeOutBack(p.pop);
      p.crop.scale.set(s, s * (p.state === 'ripe' ? 1 + Math.sin(time * 3.2 + p.i) * 0.035 : 1), s).multiplyScalar(PLOT_SCALE);
      if (p.state === 'ripe' && Math.random() < dt * 1.6) emit(p.x + rand(-0.9, 0.9), rand(0.8, 1.5), p.z + rand(-0.9, 0.9), 0xfff6b0, 1, { speed: 0.1, up: 0.6, grav: -0.3, life: 1, size: 0.13, spread: 0 });
      // label
      const sc = toScreen(p.x, p.state === 'ripe' ? 2.2 : 1.6, p.z);
      if (p.state === 'growing') {
        const left = Math.max(0, Math.ceil(p.readyAt - n));
        p.tag.hidden = sc.behind; p.tag.className = 'tag' + (p.watered ? ' wet' : '');
        const txt = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
        if (p.tag.dataset.t !== txt + p.watered) { p.tag.innerHTML = `<span class="drop"></span>${txt}`; p.tag.dataset.t = txt + p.watered; }
      } else if (p.isTree) {
        const txt = `${info(p.cropKey)?.emoji || '🍎'} ×${p.fruits}`;
        p.tag.hidden = sc.behind; p.tag.className = 'tag fruit';
        if (p.tag.dataset.t !== txt) { p.tag.textContent = txt; p.tag.dataset.t = txt; }
      } else if (!p.tag.hidden) { p.tag.hidden = true; p.tag.dataset.t = ''; } // ô chín: cây nảy và lấp lánh, không cần nhãn
      if (!p.tag.hidden) place(p.tag, sc);
    } else {
      if (!p.tag.hidden) { p.tag.hidden = true; p.tag.dataset.t = ''; }
      if (p.out > 0) { // harvested crop pops up and shrinks away
        p.out -= dt * 4.5; const s = Math.max(0.01, p.out);
        p.crop.scale.set(s, s * 1.2, s).multiplyScalar(PLOT_SCALE); p.crop.position.y = 0.3 + (1 - s) * 0.7;
        if (p.out <= 0) { p.crop.visible = false; p.crop.position.y = 0.3; }
      }
    }
    if (p.marker.visible) { p.marker.position.y = 2.1 + Math.abs(Math.sin(time * 5)) * 0.3; p.marker.rotation.y += dt * 3; }
  }
  const soak = 1 - Math.exp(-2.6 * dt); // watered earth darkens gradually, then dries out the same way
  for (const p of plots) if (!p.mat.color.equals(p.tint)) {
    p.mat.color.lerp(p.tint, soak);
    if (Math.abs(p.mat.color.g - p.tint.g) < 0.004) p.mat.color.copy(p.tint);
  }
  for (const p of plots) if (p.birth < 1) { p.birth = Math.min(1, p.birth + dt * 2); const k = Math.max(0.01, easeOutBack(p.birth)); p.soil.scale.set(k * PLOT_SCALE, k, k * PLOT_SCALE); }
  const ss = toScreen(STALL[0], 0, STALL[1] - 7.6);
  place(stallTag, ss, 64);

  updateFarmer(dt, time);
  updateGuest(dt);
  updateAnimals(dt, time);
  updateTruck(dt, time);
  updateMill(dt, time);
  if (herd) herd.update(dt, time);
  if (stations && store.me) { stations.update(dt, time, store.me, stationsFirst); stationsFirst = false; }
  sails.rotation.z -= dt * 0.7;
  clouds.forEach(c => { c.position.x += c.userData.speed * dt; if (c.position.x > 75) c.position.x = -75; });
  flies.forEach(f => {
    const a = time * f.sp + f.ph;
    f.g.position.set(f.cx + Math.cos(a) * f.r, 1 + Math.sin(a * 2.3) * 0.4, f.cz + Math.sin(a * 1.3) * f.r);
    f.g.rotation.y = -a; const flap = Math.sin(time * 22 + f.ph) * 0.9;
    f.wings[0].rotation.y = flap; f.wings[1].rotation.y = -flap;
  });
  birdT -= dt; if (birdT <= 0) { birdT = rand(5, 11); sfx.bird(); }
  updateParticles(dt);
  if ((shadowTick++ & 1) === 0) sun.shadow.needsUpdate = true;
  renderer.render(scene, camera);
  perf.gap.push(gap); perf.work.push(performance.now() - w0);
  if (perf.gap.length > 600) { perf.gap.shift(); perf.work.shift(); }
  if (!document.hidden) adaptQuality(gap);
}
requestAnimationFrame(frame);
if (location.hash === '#debug') window.__farm = { map: { GALLERY, HOME, POND, isLand }, get layout() { return layout; }, editCell, get EDIT() { return EDIT; }, get stations() { return stations; }, get herd() { return herd; }, animals, visitFarm, leaveVisit, G, store, plots, tapPlot, truck, farmer, guest, syncGuest, openStore, openProd, camTarget, mill, pondHit, toScreen, tapMill, template, refresh, setZoom: z => { zoomGoal = zoom = z; }, perf, renderer };

if (location.hash === '#debug') Object.defineProperty(window.__farm, 'luxuryScene', { get: () => luxuryScene });
if (location.hash === '#debug') Object.defineProperty(window.__farm, 'guardDogSprite', { get: () => guardDogSprite });
// ================= Production: machines and barns, every outcome decided by the server =================
const prodSheet = $('#prodSheet');
let prodMode = null, prodMachine = 'coixay', prodBusy = false;
const iconHtml = (id) => { const sp = itemSprite(id); return sp ? `<img src="${sp}" alt="" loading="lazy">` : `<span class="emo">${info(id)?.emoji || '📦'}</span>`; };
const itemName = (id) => info(id)?.name || id;
const itemsText = (m) => Object.entries(m || {}).map(([id, n]) => `${n} ${itemName(id)}`).join(', ');
function renderProd() {
  const me = store.me, rows = $('#prodRows'), tabs = $('#prodTabs');
  const focusedMachine = tabs.contains(document.activeElement) ? document.activeElement.dataset.machine : null;
  rows.innerHTML = ''; tabs.innerHTML = '';
  rows.classList.toggle('more-grid', prodMode === 'more');
  if (renderExtra(prodMode, { rows, me, cat, nf, api, prodAct, toast, fail, serverNow, fmtDur, itemName, open: openProd, setTitle: t => { $('#prodTitle').textContent = t; }, busy: () => prodBusy, mode: () => prodMode })) return;
  if (prodMode === 'machines') {
    $('#prodTitle').textContent = 'Chế biến';
    const ms = Object.values(cat().machines).sort((a, b) => a.level - b.level);
    if (!cat().machines[prodMachine] || cat().machines[prodMachine].level > me.level) prodMachine = ms.find(m => m.level <= me.level)?.id || null;
    ms.forEach(m => {
      const locked = m.level > me.level, t = document.createElement('button');
      t.type = 'button'; t.className = 'tab'; t.disabled = locked; t.dataset.machine = m.id; t.tabIndex = m.id === prodMachine ? 0 : -1;
      t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(m.id === prodMachine)); t.setAttribute('aria-controls', 'prodRows');
      t.textContent = locked ? `${m.name} · cấp ${m.level}` : m.name;
      t.addEventListener('click', () => selectMachine(m.id));
      tabs.appendChild(t);
    });
    if (focusedMachine) tabs.querySelector(`[data-machine="${focusedMachine}"]`)?.focus();
    requestAnimationFrame(() => {
      const activeTab = tabs.querySelector('[aria-selected="true"]');
      if (activeTab) tabs.scrollLeft = activeTab.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - activeTab.clientWidth) / 2;
    });
    const m = prodMachine && cat().machines[prodMachine];
    if (!m) { rows.innerHTML = '<div class="empty">Chưa mở máy nào. Lên cấp để mở máy chế biến.</div>'; return; }
    const jobs = me.machines?.[m.id] || {}, MAXQ = cat().machineQueueMax || 50;
    Object.values(m.recipes).forEach(r => {
      const j = jobs[r.id], row = document.createElement('div'); row.className = 'row job';
      const maxN = Math.min(MAXQ, ...Object.entries(r.in).map(([id, n]) => Math.floor((me.inventory[id] || 0) / n)));
      const need = Object.entries(r.in).map(([id, n]) => { const have = me.inventory[id] || 0; return `<span class="${have >= n ? '' : 'short'}">${iconHtml(id)} ${nf.format(have)}/${n}</span>`; }).join('');
      const left = j && !j.ready ? Math.max(0, Math.ceil(((j.currentReadyAt || j.readyAt) - serverNow()) / 1000)) : 0;
      const chip = j ? (j.ready ? `<span class="state-chip done">Xong ${j.completed || 1} mẻ</span>` : `<span class="state-chip run">Đang chạy, còn ${fmtClock(left)}</span>`) + (j.queue > 1 ? ` <span class="state-chip">${j.queue} mẻ</span>` : '') : '';
      row.innerHTML = `${iconHtml(Object.keys(r.out)[0])}<div><b>${r.name}</b> ${chip}<small>${itemsText(r.out)} · ${fmtDur(r.ms)} · +${r.exp} EXP</small></div><div class="need">${need}</div><div class="acts"></div>`;
      const acts = row.querySelector('.acts');
      const add = (label, on, disabled) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = disabled || prodBusy; b.addEventListener('click', on); acts.appendChild(b); };
      add('Chế 1 mẻ', () => runRecipe(m.id, r, 1), maxN < 1);
      if (maxN > 1) add(`Chế ${maxN} mẻ`, () => runRecipe(m.id, r, maxN), false);
      if (j && j.ready) add('Lấy thành phẩm', () => collectRecipe(m.id, r), false);
      if (j && !j.ready) add('Tăng tốc', () => prodAct('/speedup', { target: 'machine', kind: m.id, recipe: r.id }, () => toast('Đã tăng tốc')), me.gems < 1);
      rows.appendChild(row);
    });
  } else if (prodMode === 'quests') {
    $('#prodTitle').textContent = 'Nhiệm vụ ngày';
    const d = me.daily, head = document.createElement('p');
    head.textContent = `Xong ${d.done}/${d.required} nhiệm vụ để mở rương ngày. Nhiệm vụ làm mới lúc 9 giờ sáng giờ Los Angeles.`; rows.appendChild(head);
    d.quests.forEach(q => {
      const row = document.createElement('div'); row.className = 'row job'; const done = q.progress >= q.target;
      row.innerHTML = `<span class="emo">${q.emoji}</span><div><b>${q.name}</b> ${done ? '<span class="state-chip done">Xong</span>' : ''}<small>${q.progress}/${q.target} · +${nf.format(q.gold)} vàng · +${q.exp} EXP${q.stars ? ' · +' + q.stars + ' sao' : ''}</small></div>`;
      rows.appendChild(row);
    });
    const chest = document.createElement('div'); chest.className = 'row job'; chest.innerHTML = '<span class="emo">🎁</span><div><b>Rương ngày</b><small>Vàng, EXP và cơ hội nhận kim cương</small></div><div class="acts"></div>';
    const cb = document.createElement('button'); cb.type = 'button'; cb.className = 'cta small'; cb.textContent = d.chestClaimed ? 'Đã nhận' : 'Mở rương';
    cb.disabled = d.chestClaimed || d.done < d.required || prodBusy;
    cb.addEventListener('click', () => prodAct('/quest-chest', {}, r => toast(r.gem ? 'Rương ngày: nhận cả kim cương!' : 'Đã mở rương ngày')));
    chest.querySelector('.acts').appendChild(cb); rows.appendChild(chest);
  } else if (prodMode === 'board') {
    $('#prodTitle').textContent = 'Bảng xếp hạng';
    rows.innerHTML = '<div class="empty">Đang tải…</div>';
    api('/leaderboard').then(list => {
      if (prodMode !== 'board') return; rows.innerHTML = '';
      list.forEach(u => {
        const row = document.createElement('div'); row.className = 'row job';
        row.innerHTML = `<span class="emo">${u.rank <= 3 ? ['🥇', '🥈', '🥉'][u.rank - 1] : u.rank}</span><div><b>${u.name}${u.id === me.id ? ' (bạn)' : ''}</b><small>Cấp ${u.level}${u.title ? ' · ' + u.title : ''} · ${nf.format(u.stars)} sao</small></div>`;
        rows.appendChild(row);
      });
      if (!list.length) rows.innerHTML = '<div class="empty">Chưa có ai trên bảng.</div>';
    }).catch(fail);
  } else if (prodMode === 'family') {
    $('#prodTitle').textContent = 'Hàng xóm';
    const others = store.family.filter(u => !u.me);
    const head = document.createElement('p'); head.textContent = 'Ghé thăm trang trại hàng xóm: tưới giúp được tiền công, ô chín thì hái ké (chủ ruộng không mất gì), nhưng coi chừng chó canh vườn.'; rows.appendChild(head);
    if (!others.length) rows.innerHTML += '<div class="empty">Chưa có hàng xóm nào.</div>';
    others.forEach(u => {
      const row = document.createElement('div'); row.className = 'row job';
      row.innerHTML = `<span class="emo">🏡</span><div><b>${u.name}</b><small>${u.level != null ? 'Cấp ' + u.level : 'Chưa chơi'}${u.title ? ' · ' + u.title : ''}</small></div><div class="acts"></div>`;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = 'Ghé thăm'; b.disabled = u.level == null || prodBusy;
      b.addEventListener('click', () => visitFarm(u.id)); row.querySelector('.acts').appendChild(b); rows.appendChild(row);
    });
  } else if (prodMode === 'give' || prodMode === 'ask') {
    const give = prodMode === 'give', f = VISIT && VISIT.farm;
    $('#prodTitle').textContent = give ? 'Tặng vàng' : 'Xin vàng';
    if (!f) { rows.innerHTML = '<div class="empty">Hãy ghé thăm một hàng xóm trước.</div>'; return; }
    const head = document.createElement('p'); head.textContent = give ? `Tặng ${f.name} một ít vàng. Bạn có ${nf.format(me.gold)} vàng.` : `Xin ${f.name} một ít vàng. Người ấy sẽ nhận thông báo và tự quyết định có cho hay không.`; rows.appendChild(head);
    const box = document.createElement('div'); box.className = 'amounts';
    [100, 1000, 10000, 100000].forEach(n => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'cta'; b.textContent = nf.format(n);
      b.disabled = prodBusy || (give && me.gold < n);
      b.addEventListener('click', () => prodAct(give ? '/gold-give' : '/gold-ask', { toId: f.id, amount: n }, () => toast(give ? `Đã tặng ${f.name} ${nf.format(n)} vàng` : `Đã gửi lời xin ${nf.format(n)} vàng`)));
      box.appendChild(b);
    });
    rows.appendChild(box);
  } else if (prodMode === 'gold') {
    $('#prodTitle').textContent = 'Xin/Cho vàng';
    rows.innerHTML = '<div class="empty">Đang tải…</div>';
    api('/gold-requests').then(g => {
      if (prodMode !== 'gold') return; rows.innerHTML = '';
      if (!g.incoming.length && !g.outgoing.length) rows.innerHTML = '<div class="empty">Chưa có lời xin nào. Ghé thăm hàng xóm để tặng hoặc xin vàng.</div>';
      const line = (r, mine) => {
        const row = document.createElement('div'); row.className = 'row job';
        row.innerHTML = `<span class="emo">${mine ? '🙏' : '💝'}</span><div><b>${mine ? 'Bạn xin ' + r.toName : r.fromName + ' xin bạn'} ${nf.format(r.amount)} vàng</b><small>${r.note ? '“' + r.note.replace(/[<>&]/g, '') + '” · ' : ''}${{ open: 'đang chờ', paid: 'đã cho', declined: 'bị từ chối', cancelled: 'đã hủy' }[r.status] || r.status}</small></div><div class="acts"></div>`;
        const acts = row.querySelector('.acts');
        const add = (label, action, off) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = !!off || prodBusy; b.addEventListener('click', () => prodAct('/gold-request-act', { id: r.id, action }, () => toast(label))); acts.appendChild(b); };
        if (r.status === 'open' && !mine) { add('Cho', 'pay', me.gold < r.amount); add('Từ chối', 'decline'); }
        if (r.status === 'open' && mine) add('Hủy', 'cancel');
        rows.appendChild(row);
      };
      g.incoming.forEach(r => line(r, false)); g.outgoing.forEach(r => line(r, true));
    }).catch(fail);
  } else if (prodMode === 'thief') {
    $('#prodTitle').textContent = 'Bảng kẻ trộm';
    rows.innerHTML = '<div class="empty">Đang tải…</div>';
    api('/thief-board').then(t => {
      if (prodMode !== 'thief') return; rows.innerHTML = '';
      const head = document.createElement('p'); head.textContent = `Hôm nay nhà bạn bị hái ké ${t.myCount} món. Top 3 mỗi ngày nhận kim cương và vàng.`; rows.appendChild(head);
      const medal = i => ['🥇', '🥈', '🥉'][i] || String(i + 1);
      t.today.forEach((r, i) => { const row = document.createElement('div'); row.className = 'row job'; row.innerHTML = `<span class="emo">${medal(i)}</span><div><b>${r.name}${r.id === me.id ? ' (bạn)' : ''}</b><small>${r.count} món hôm nay${t.rewards[i] ? ` · thưởng ${t.rewards[i].gems} kim cương + ${nf.format(t.rewards[i].gold)} vàng` : ''}</small></div>`; rows.appendChild(row); });
      if (!t.today.length) rows.innerHTML += '<div class="empty">Hôm nay chưa ai bị hái ké.</div>';
      if (t.yesterday.winners.length) { const h = document.createElement('p'); h.style.fontWeight = '800'; h.textContent = `Bảng vàng hôm qua (${t.yesterday.day})`; rows.appendChild(h); t.yesterday.winners.forEach((w, i) => { const row = document.createElement('div'); row.className = 'row job'; row.innerHTML = `<span class="emo">${medal(i)}</span><div><b>${w.name}</b><small>${w.count} món · +${w.gems} kim cương · +${nf.format(w.gold)} vàng</small></div>`; rows.appendChild(row); }); }
    }).catch(fail);
  } else if (prodMode === 'orders') {
    $('#prodTitle').textContent = 'Đơn hàng';
    if (me.level < (cat().orderUnlockLevel || 5)) { rows.innerHTML = `<div class="empty">Đơn hàng mở ở cấp ${cat().orderUnlockLevel || 5}.</div>`; return; }
    const head = document.createElement('p'); head.textContent = `Giao đủ hàng trong kho để nhận vàng, EXP và sao. Sao hiện có: ${nf.format(me.stars)}.`; rows.appendChild(head);
    if (!me.orders.length) rows.innerHTML += '<div class="empty">Chưa có đơn nào. Đơn mới sẽ tới sau ít phút.</div>';
    me.orders.forEach(o => {
      const row = document.createElement('div'); row.className = 'row job';
      const ok = Object.entries(o.items).every(([id, n]) => (me.inventory[id] || 0) >= n);
      const need = Object.entries(o.items).map(([id, n]) => { const have = me.inventory[id] || 0; return `<span class="${have >= n ? '' : 'short'}">${iconHtml(id)} ${nf.format(have)}/${n}</span>`; }).join('');
      row.innerHTML = `<span class="emo">📦</span><div><b>Đơn #${o.slot + 1}</b><small>+${nf.format(o.gold)} vàng · +${o.exp} EXP · +${o.stars} sao</small></div><div class="need">${need}</div><div class="acts"></div>`;
      const acts = row.querySelector('.acts');
      const add = (label, on, disabled) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = disabled || prodBusy; b.addEventListener('click', on); acts.appendChild(b); };
      add('Giao hàng', () => prodAct('/order-deliver', { id: o.id }, r => { toast(`Giao xong, +${nf.format(r.gained)} vàng`); announce(`Giao đơn hàng, nhận ${nf.format(r.gained)} vàng`); }), !ok);
      add('Bỏ đơn', () => prodAct('/order-discard', { id: o.id }, () => toast('Đã bỏ đơn')), false);
      rows.appendChild(row);
    });
  } else {
    $('#prodTitle').textContent = 'Chuồng trại';
    const feed = me.inventory.thucan || 0, kinds = {};
    (me.animals || []).forEach(a => { const k = kinds[a.kind] || (kinds[a.kind] = { n: 0, hungry: 0, ready: 0 }); k.n += 1; if (a.ready_at == null) k.hungry += 1; else if (a.ready) k.ready += 1; });
    const head = document.createElement('p'); head.textContent = `Thức ăn gia súc trong kho: ${nf.format(feed)}. Còn thức ăn thì chuồng tự cho ăn và tự thu; hết thì bấm tay ở đây. Xay ngô ở Cối xay bột để có thêm.`; rows.appendChild(head);
    Object.entries(kinds).forEach(([kind, k]) => {
      const a = cat().animals[kind], row = document.createElement('div'); row.className = 'row job';
      row.innerHTML = `<img src="${animalSprite(kind)}" alt="" loading="lazy"><div><b>${a.name} ×${k.n}</b> ${k.hungry ? `<span class="state-chip">${k.hungry} đói</span>` : ''} ${k.ready ? `<span class="state-chip done">${k.ready} có ${itemName(a.product)}</span>` : ''}<small>Cho ăn ${a.feedQty} thức ăn mỗi con · ra ${itemName(a.product)} sau ${fmtDur(a.produceMs)}</small></div><div class="acts"></div>`;
      const acts = row.querySelector('.acts');
      const add = (label, on, disabled) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = disabled || prodBusy; b.addEventListener('click', on); acts.appendChild(b); };
      add('Cho ăn', () => prodAct('/feed', { kind }, r => toast(`Đã cho ${r.fed} con ăn`)), k.hungry < 1 || feed < a.feedQty);
      add('Thu sản phẩm', () => prodAct('/collect', { kind }, r => { toast(`Thu ${r.collected} ${itemName(r.product)}`); announce(`Thu ${r.collected} ${itemName(r.product)}`); }), k.ready < 1);
      rows.appendChild(row);
    });
    const buyHead = document.createElement('p'); buyHead.textContent = 'Mua vật nuôi'; buyHead.style.fontWeight = '800'; rows.appendChild(buyHead);
    Object.values(cat().animals).sort((a, b) => a.level - b.level).forEach(a => {
      const locked = a.level > me.level, row = document.createElement('div'); row.className = 'row job';
      row.innerHTML = `<img src="${animalSprite(a.id)}" alt="" loading="lazy"><div><b>${a.name}</b><small>${locked ? `Mở ở cấp ${a.level}` : `${nf.format(a.price)} vàng`}</small></div><div class="acts"></div>`;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = 'Mua';
      b.disabled = locked || me.gold < a.price || prodBusy; b.addEventListener('click', () => prodAct('/buy-animal', { kind: a.id }, () => toast(`Đã mua ${a.name}`)));
      row.querySelector('.acts').appendChild(b); rows.appendChild(row);
    });
  }
}
function selectMachine(id) {
  prodMachine = id; renderProd();
  $('#prodTabs').querySelector(`[data-machine="${id}"]`)?.focus();
}
$('#prodTabs').addEventListener('keydown', e => {
  if (prodMode !== 'machines' || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const enabled = [...e.currentTarget.querySelectorAll('.tab:not(:disabled)')];
  if (!enabled.length) return;
  e.preventDefault();
  const current = enabled.findIndex(tab => tab.dataset.machine === prodMachine);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? enabled.length - 1
    : (current + (e.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length;
  selectMachine(enabled[next].dataset.machine);
});
async function prodAct(path, body, ok) {
  if (prodBusy) return; prodBusy = true; initAudio(); renderProd();
  try { const r = await doAct(path, body); ok?.(r); sfx.harvest(); }
  catch (e) { fail(e); } finally { prodBusy = false; if (!prodSheet.hidden) renderProd(); }
}
const _hw = new THREE.Vector3();
function runRecipe(machine, r, count) {
  prodAct('/machine-run', { machine, recipe: r.id, count }, (res) => {
    toast(`Đã xếp ${res.queued} mẻ ${r.name}`); announce(`Đã xếp ${res.queued} mẻ ${r.name}`);
    if (machine === 'coixay') {
      mill.hopper.getWorldPosition(_hw); const hs = toScreen(_hw.x, _hw.y + 0.8, _hw.z), kb = $('#khoBtn').getBoundingClientRect();
      Object.keys(r.in).forEach((id, i) => flyBetween(kb.left + kb.width / 2, kb.top + kb.height / 2, hs.x, hs.y, flyImg(id), i * 140, () => sfx.thunk()));
    }
  });
}
function collectRecipe(machine, r) {
  prodAct('/machine-collect', { machine, recipe: r.id }, (res) => {
    toast(`Lấy ${itemsText(res.items)}`); announce(`Lấy ${itemsText(res.items)}`);
    const s = machine === 'coixay' ? toScreen(MILL_X, 1.5, MILL_Z + 1.7) : { x: innerWidth / 2, y: innerHeight / 2 };
    Object.entries(res.items || {}).forEach(([id, n]) => flyToKho(id, Math.min(n, 4), s.x, s.y));
  });
}
function openProd(mode, machine) {
  initAudio(); if (mode === 'layout') { startEdit(); return; } prodMode = mode; if (machine) prodMachine = machine;
  renderProd(); prodSheet.querySelector('.sheet').scrollTop = 0;
  const target = prodSheet.querySelector('.tab[aria-selected="true"], .tab:not(:disabled), .cta:not(:disabled)') || $('#prodClose');
  showDialog(prodSheet, target);
}
$('#bMachines').addEventListener('click', () => openProd('machines'));
$('#bOrders').addEventListener('click', () => openProd('orders'));
$('#prodClose').addEventListener('click', () => hideDialog(prodSheet, '#bMore'));
prodSheet.addEventListener('click', e => { if (e.target === prodSheet) hideDialog(prodSheet, '#bMore'); });
subscribe(() => { if (!prodSheet.hidden) renderProd(); });

// ---- the mill in the scene mirrors the server's coixay jobs ----
function syncMill(me) {
  if (!['idle', 'working', 'done'].includes(mill.state)) return;
  const jobs = Object.values(me.machines?.coixay || {});
  const next = jobs.some(j => j.ready) ? 'done' : jobs.length ? 'working' : 'idle';
  if (next !== mill.state) {
    if (mill.state === 'working' && next === 'idle') setGrain(0);
    mill.state = next; if (next === 'idle') mill.g.position.x = MILL_X;
  }
}
subscribe(() => { if (store.me && lastMe) syncMill(store.me); });

// ================= Visiting a neighbour: same scene, their land, server-decided actions =================
var VISIT = null; // { ownerId, farm, myActs }
const visitBar = $('#visitBar');
ERR.own_farm = 'Đây là nhà bạn'; ERR.already_poached = 'Bạn đã hái ô này rồi'; ERR.water_cooldown = 'Ô này vừa được tưới, đợi một lát'; ERR.no_farm = 'Không tìm thấy trang trại';
ERR.caught_by_dog = 'Chó canh vườn bắt được bạn!'; ERR.not_ready = 'Cây chưa chín';
function showVisit() {
  syncGuest();
  const f = VISIT.farm;
  syncLuxuryScene(f.luxury);
  syncGuardDog(f.dogUntil > serverNow());
  ensurePlots(f.plotsCount, true);
  const byIdx = new Map(f.plots.map(v => [v.idx, v]));
  for (const p of plots) {
    p.soil.visible = p.i < f.plotsCount; // plots built for a bigger neighbour stay hidden at a smaller farm
    const v = byIdx.get(p.i), acts = VISIT.myActs[p.i] || {};
    applyView(p, v || { idx: p.i, crop: null }, true);
    p.tint.set(DRY); p.mat.color.copy(p.tint); // tưới của người khác không đổi màu đất của nhà này
    const insp = VISIT.inspect && acts.canInspect;
    p.marker.visible = !!(v && v.crop && (insp || (!VISIT.inspect && (acts.canPoach || (acts.canWater && !v.ready)))));
    if (p.marker.visible) p.marker.material.color.set(insp ? 0xffd54a : acts.canPoach ? ACT_COL.harvest : ACT_COL.water);
  }
  const herd = (f.herd || []).map(h => `${cat().animals[h.kind]?.emoji || ''}×${h.count}`).join(' ');
  visitBar.hidden = false; $('#visitName').textContent = `Đang thăm ${f.name} · cấp ${f.level}${herd ? ' · ' + herd : ''}${f.dogUntil > serverNow() ? ' · 🐕' : ''}`;
  document.body.classList.add('visiting'); renderVisitActs();
}
// Every visiting action is one server call; the button set only mirrors what the server says is possible.
ERR.nothing_to_poach = 'Không còn gì để hái ké'; ERR.poach_cooldown = 'Vừa hái ké xong, đợi một lát'; ERR.inspect_limit = 'Hết lượt khám xét hôm nay'; ERR.already_inspected = 'Ô này đã khám rồi';
ERR.too_many_requests = 'Bạn đang xin quá nhiều khoản, đợi người ta trả lời đã'; ERR.bad_amount = 'Số vàng không hợp lệ'; ERR.request_closed = 'Yêu cầu này đã đóng'; ERR.forbidden = 'Bạn không làm được việc này';
function renderVisitActs() {
  const box = $('#visitActs'); if (!VISIT) { box.hidden = true; return; }
  const f = VISIT.farm, loot = f.loot || {}, acts = Object.values(VISIT.myActs), plotsV = f.plots || [];
  const anyPoach = acts.some(a => a.canPoach), anyWater = plotsV.some(v => v.crop && !v.ready && (VISIT.myActs[v.idx] || {}).canWater), anyRipe = plotsV.some(v => v.crop && v.ready);
  box.innerHTML = '';
  const add = (label, on, off, pressed) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = !!off || prodBusy; if (pressed != null) b.setAttribute('aria-pressed', String(pressed)); b.addEventListener('click', on); box.appendChild(b); };
  const id = VISIT.ownerId;
  add('Hái ké hết', () => visitDo('/poach-all', { ownerId: id }, r => `Hái ké được ${itemsText(r.items) || 'không gì'}`), !anyPoach);
  add('Tưới giúp hết', () => visitDo('/water-help-all', { ownerId: id }, r => `Tưới giúp ${r.watered} ô, +${nf.format(r.gained)} vàng`), !anyWater);
  add('Thu giúp hết', () => visitDo('/harvest-help', { ownerId: id, all: true }, r => `Thu giúp ${r.harvested} ô, +${nf.format(r.gained)} vàng`), !anyRipe);
  add('Trồng giúp', () => visitDo('/plant-help', { ownerId: id }, r => `Trồng giúp ${r.helped} ô, tốn ${nf.format(r.cost)} vàng`), !(loot.emptyPlots > 0));
  add('Hái ké chuồng', () => visitDo('/poach-animal', { ownerId: id }, r => `Cuỗm ${r.got} sản phẩm trong chuồng`), !(loot.animalsReady > 0));
  add('Hái ké máy', () => visitDo('/poach-machine', { ownerId: id }, r => `Cuỗm ${r.got} thành phẩm`), !(loot.machinesReady > 0));
  add(VISIT.inspect ? 'Đang khám xét' : 'Khám xét', () => { VISIT.inspect = !VISIT.inspect; showVisit(); }, !(VISIT.inspect || acts.some(a => a.canInspect)), !!VISIT.inspect);
  add('Tặng vàng', () => openProd('give'), false);
  add('Xin vàng', () => openProd('ask'), false);
  box.hidden = false;
}
async function visitDo(path, body, msg) {
  if (prodBusy) return; prodBusy = true; initAudio(); renderVisitActs();
  try {
    const r = await doAct(path, body);
    if (r.farm) { VISIT.farm = r.farm; VISIT.myActs = r.myActs || VISIT.myActs; }
    const text = msg(r); toast(text); announce(text); sfx.harvest();
    Object.entries(r.items || {}).forEach(([item, n]) => flyToKho(item, Math.min(n, 4), innerWidth / 2, innerHeight / 2));
  } catch (e) {
    if (e.code === 'caught_by_dog') { toast(e.data?.message || ERR.caught_by_dog); sfx.error(); announce(ERR.caught_by_dog); refresh().catch(() => {}); }
    else fail(e);
  } finally { prodBusy = false; if (VISIT) showVisit(); }
}
async function visitFarm(id) {
  if (prodBusy) return; prodBusy = true; initAudio();
  try {
    const r = await api(`/farm/${id}`);
    if (r.me) { store.me = r.me; }
    VISIT = { ownerId: id, farm: r.farm, myActs: r.myActs || {} };
    prodBusy = false; prodSheet.hidden = true; showVisit(); announce(`Đang thăm ${r.farm.name}`);
  } catch (e) { fail(e); } finally { prodBusy = false; }
}
function leaveVisit() {
  VISIT = null; visitBar.hidden = true; $('#visitActs').hidden = true; document.body.classList.remove('visiting');
  syncGuest();
  syncLuxuryScene(store.me.luxury);
  syncGuardDog(store.me.dog?.active);
  for (const p of plots) { p.marker.visible = false; p.pending = null; }
  const me = store.me; ensurePlots(me.plotsCount, true);
  const byIdx = new Map(me.plots.map(v => [v.idx, v]));
  for (const p of plots) { p.soil.visible = p.i < me.plotsCount; applyView(p, byIdx.get(p.i) || { idx: p.i, crop: null }, true); }
  announce('Đã về nhà');
}
async function visitTap(p) {
  const acts = VISIT.myActs[p.i] || {}, id = VISIT.ownerId;
  ripple(p.x, 0.34, p.z, p.state === 'ripe' ? ACT_COL.harvest : ACT_COL.water);
  if (p.busy) return;
  let path = null;
  if (VISIT.inspect) { if (!acts.canInspect) { toast(acts.inspected ? ERR.already_inspected : ERR.inspect_limit); return; } path = '/inspect'; }
  else if (p.state === 'ripe' && acts.canPoach) path = '/poach';
  else if (p.state === 'growing' && acts.canWater) path = '/water';
  else if (p.state === 'ripe') { toast(acts.poached ? 'Bạn đã hái ô này rồi' : 'Không hái ké được ô này'); return; }
  else if (p.state === 'growing') { toast(acts.watered ? 'Ô này bạn đã tưới rồi' : 'Cây chưa chín'); return; }
  else return;
  p.busy = true;
  try {
    const r = await doAct(path, { ownerId: id, idx: p.i });
    if (r.farm) { VISIT.farm = r.farm; VISIT.myActs = r.myActs || VISIT.myActs; showVisit(); }
    const s = toScreen(p.x, 1, p.z);
    if (path === '/inspect') {
      emit(p.x, 0.8, p.z, r.found ? 0xff5a4a : 0xffd54a, 18, { speed: 2, up: 3, size: 0.16, spread: 0.7 });
      const t = r.found ? `Phát hiện cần sa! Thưởng ${nf.format(r.bounty)} vàng` : `Sạch sẽ. Còn ${r.left} lượt khám hôm nay`;
      floater(r.found ? `+${nf.format(r.bounty)} vàng` : 'Sạch', p.x, 1.6, p.z, r.found ? '#ffd54a' : '#bff0ff'); toast(t); announce(t);
    } else if (path === '/poach') {
      const item = r.cropId || r.item, name = itemName(item);
      emit(p.x, 0.8, p.z, cropColor(item), 20, { speed: 2.5, up: 4, size: 0.18, spread: 0.7 }); sfx.harvest();
      if (item) flyToKho(item, 2, s.x, s.y);
      floater(`Hái ké ${name}`, p.x, 1.6, p.z); toast(`Đã hái ké ${name} của ${VISIT.farm.name}`); announce(`Hái ké ${name}`);
    } else {
      emit(p.x, 0.6, p.z, 0x9fe0ff, 20, { speed: 1.2, up: 2.5, grav: -1, life: 1, size: 0.14, spread: 0.9 }); sfx.water();
      floater(r.gained ? `+${r.gained} vàng` : 'Đã tưới giúp', p.x, 1.6, p.z, '#bff0ff'); toast('Đã tưới giúp'); announce('Đã tưới giúp');
    }
  } catch (e) {
    if (e.code === 'caught_by_dog') { toast(e.data?.message || ERR.caught_by_dog); sfx.error(); announce(ERR.caught_by_dog); store.me && refresh().catch(() => {}); }
    else fail(e);
  } finally { p.busy = false; }
}
$('#bFamily').addEventListener('click', () => openProd('family'));
$('#bMore').addEventListener('click', () => openProd('more'));

// A small animal appears for a few seconds when the server's schedule says so; catching it is one server call.
ERR.critter_gone = 'Con vật chạy mất rồi'; ERR.not_enough_gems = 'Không đủ kim cương'; ERR.already_owned = 'Bạn đã có món này'; ERR.no_milestone = 'Không còn cột mốc nào'; ERR.not_enough_stars = 'Chưa đủ sao';
ERR.collection_incomplete = 'Bộ sưu tập chưa đủ'; ERR.already_claimed = 'Bạn đã nhận rồi'; ERR.no_skill_points = 'Hết điểm kỹ năng'; ERR.max_rank = 'Kỹ năng đã tối đa'; ERR.respec_cooldown = 'Chưa đến lúc đặt lại kỹ năng'; ERR.lottery_max = 'Đã mua đủ số vé hôm nay'; ERR.not_owned = 'Bạn chưa có món này';
const critterBtn = $('#critter');
setInterval(() => {
  const c = store.me && store.me.critter, now = serverNow(), live = !!c && !VISIT && prodSheet.hidden && now >= c.at && now <= c.at + c.windowMs;
  if (live) critterBtn.textContent = c.kind;
  if (critterBtn.hidden === live) critterBtn.hidden = !live;
}, 400);
critterBtn.addEventListener('click', async () => {
  critterBtn.hidden = true; initAudio();
  try { const r = await doAct('/critter-catch', {}); toast(`Bắt được ${r.kind}! +${r.gems} kim cương`); announce(`Bắt được ${r.kind}, nhận ${r.gems} kim cương`); sfx.harvest(); } catch (e) { fail(e); }
});
$('#visitHome').addEventListener('click', leaveVisit);

// ================= Edit mode: rearrange the workshops on the district grid =================
// Purely a display preference kept on this device; the server never sees the layout.
var EDIT = null; // { sel: layout key of the picked building }
const editBar = $('#editBar'), lotGroup = new THREE.Group(), lotMeshes = [];
lotGroup.visible = false; scene.add(lotGroup);
function ensureLots() {
  if (lotMeshes.length) return;
  const geo = new THREE.PlaneGeometry(GRID.cw - 0.4, GRID.cd - 0.4); geo.rotateX(-Math.PI / 2);
  for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < GRID.cols; c += 1) if (isLand(c, r)) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false }));
    const [x, z] = spanCenter(c, r, 1); m.position.set(x, 0.1, z); m.userData.lot = { c, r }; lotGroup.add(m); lotMeshes.push(m);
  }
}
function paintLots() {
  for (const m of lotMeshes) {
    const { c, r } = m.userData.lot, occ = layout.occupantAt(c, r);
    const [col, op] = !occ ? [0xffffff, 0.2] : occ === EDIT.sel ? [0xffd54a, 0.7] : occ.startsWith('block') ? [0x8a5a32, 0.4] : [0x4aa3df, 0.4];
    m.material.color.set(col); m.material.opacity = op;
  }
  $('#editMsg').textContent = EDIT.sel ? 'Chạm ô trống hoặc tòa khác để đổi chỗ' : 'Chạm một tòa nhà để chọn';
}
function startEdit() {
  if (VISIT) { toast('Về nhà trước khi sắp xếp'); return; }
  prodSheet.hidden = true; EDIT = { sel: null }; ensureLots(); lotGroup.visible = true; editBar.hidden = false; document.body.classList.add('editing');
  camFocus = { v: new THREE.Vector3(GRID.x0 + GRID.cols * GRID.cw / 2 - 3, 0, 4), t: 1.5 }; paintLots(); announce('Chế độ sắp xếp phố xưởng');
}
function endEdit() { EDIT = null; lotGroup.visible = false; editBar.hidden = true; document.body.classList.remove('editing'); announce('Đã lưu cách sắp xếp'); }
function editTap(cx, cy) { const pt = groundAt(cx, cy, new THREE.Vector3()); editCell(pt && layout.cellAt(pt.x, pt.z)); }
function editCell(cell) {
  if (!cell) return;
  const occ = layout.occupantAt(cell.c, cell.r);
  if (!EDIT.sel) {
    if (!occ) { toast('Chạm một tòa nhà để chọn trước'); return; }
    if (occ.startsWith('block')) { toast('Khối ruộng không di chuyển được'); return; }
    EDIT.sel = occ;
  } else if (occ === EDIT.sel) EDIT.sel = null;
  else if (layout.move(EDIT.sel, cell.c, cell.r)) { saveLayout(store.me); sfx.thunk(); toast('Đã đổi chỗ'); EDIT.sel = null; }
  else toast('Không đặt vào đây được');
  paintLots();
}
$('#editDone').addEventListener('click', endEdit);
$('#editReset').addEventListener('click', () => { layout.reset('station:'); syncLayout(store.me); EDIT.sel = null; paintLots(); toast('Đã xếp lại theo thứ tự mở khóa'); });

// ================= Boot: load the state once, then keep it fresh =================
const bootEl = $('#boot');
net.onWaking = () => { $('#bootTitle').textContent = 'Trại đang thức dậy…'; $('#bootMsg').textContent = 'Vài giây nữa là xong, bạn giữ nguyên trang nhé.'; };
net.onStale = () => { if (!sessionStorage.getItem('ntvv3d-reloaded')) { sessionStorage.setItem('ntvv3d-reloaded', '1'); location.reload(); } };
async function start() {
  $('#bootRetry').hidden = true;
  try {
    await refresh();
    sessionStorage.removeItem('ntvv3d-reloaded');
    bootEl.hidden = true;
  } catch (e) {
    $('#bootTitle').textContent = e.code === 'not_logged_in' ? 'Chưa đăng nhập' : 'Chưa vào được trang trại';
    $('#bootMsg').textContent = ERR[e.code] || 'Có lỗi xảy ra, thử lại nhé.';
    $('#bootRetry').hidden = false;
  }
}
$('#bootRetry').addEventListener('click', start);
setInterval(() => {
  if (document.visibilityState !== 'visible' || !bootEl.hidden) return;
  refresh().catch(() => {});
  if (VISIT) api(`/farm/${VISIT.ownerId}`).catch(() => {});
}, 20_000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && bootEl.hidden) refresh().catch(() => {}); });
start();
