// Everything alive or moving that is not the herd: the farmer, a visiting neighbour, the guard dog, the buffalo cart that
// fetches sold goods, and nature: water spray, smoke, sails, butterflies and the wood around the painting.
import { itemSprite, luxurySprite } from './art.js';
import { buffalo } from './herd.js';
import { CART, GALLERY, GATE, HOME, PICTURE, ROAD_X, STOP_Z, occupied, pixelAt, toPicture } from './map.js';
import { inDistrict } from './layout.js';
import { KIND } from './scene.js';
import { rand, random } from './stage.js';

const PERSON = { farmer: ['assets/scene/farmer.webp', [[0.35, 0.505, 0.77, 0.95], [0.505, 0.69, 0.77, 0.98]], 34, true], guest: ['assets/scene/guest.webp', [[0.27, 0.445, 0.86, 0.99], [0.445, 0.65, 0.86, 0.99]], 36, true] };
const ACT = { plant: [0.72, 0.42], water: [0.95, 0.42], harvest: [0.64, 0.34] }; // how long it takes, and when it happens
const FAR = 44; // how far down the lane the cart starts

export function createLife({ stage, sfx, tagsEl, place, onReach, onLoaded }) {
  const { pictures, emit, scene } = stage;
  const person = (name) => { const [url, legs, w, right] = PERSON[name]; return { get pic() { return pictures.file(url, legs); }, w, right, walk: { phase: 0, stride: 0 }, left: false }; };
  const walkTo = (who, tx, tz, speed, dt) => {
    const dx = tx - who.x, dz = tz - who.z, d = Math.hypot(dx, dz), s = Math.min(d, speed * dt);
    if (d > 1e-4) { who.x += dx / d * s; who.z += dz / d * s; if (Math.abs(dx) > 0.1 * d) who.left = dx < 0; }
    stage.step(who.walk, who.pic, who.w, d > 0.03 ? s : 0, dt); return d <= 0.06;
  };
  const show = (who, lean = 0) => stage.walker(who.pic, who.x, who.z, who.w, { flip: who.left === who.right, right: who.right, walk: who.walk, lean });

  // ---- the farmer: walks to each plot that was tapped, nearest first, and works there ----
  const farmer = Object.assign(person('farmer'), { x: HOME.x, z: HOME.z + 0.3, queue: [], task: null, act: null, state: 'idle', t: 0, applied: false });
  function updateFarmer(dt) {
    const F = farmer; let lean = 0;
    if (!F.task && F.queue.length) {
      let best = 0; F.queue.forEach((p, i) => { if (Math.hypot(p.x - F.x, p.z - F.z) < Math.hypot(F.queue[best].x - F.x, F.queue[best].z - F.z)) best = i; });
      F.task = F.queue.splice(best, 1)[0]; F.act = F.task.pending; F.state = 'walk'; F.applied = false;
    }
    if (F.state === 'walk') { const side = F.x > F.task.x ? 1 : -1; if (walkTo(F, F.task.x + side * 1.0, F.task.z + 1.0, 6.5, dt)) { F.state = 'act'; F.t = 0; F.left = side > 0; } }
    else stage.step(F.walk, F.pic, F.w, 0, dt);
    if (F.state === 'act') {
      const [long, when] = ACT[F.act] || ACT.harvest, p = F.task; F.t += dt; lean = Math.sin(Math.min(1, F.t / long) * Math.PI) * 7 * (F.left ? -1 : 1);
      if (F.act === 'water' && F.t > 0.15 && F.t < 0.8) emit(F.x + (p.x - F.x) * 0.45, 1.5, F.z - 0.2, 0x6cc4f5, 2, { dir: { x: (p.x - F.x) * 1.4, y: 0.4, z: -0.6 }, grav: 9, life: 0.5, size: 0.11, spread: 0.05 });
      if (!F.applied && F.t >= when) { F.applied = true; onReach(p); }
      if (F.t >= long) { F.task = null; F.state = 'idle'; }
    }
    show(F, lean);
  }

  // ---- a neighbour who is visiting ----
  const guest = Object.assign(person('guest'), { id: null, name: '', x: GATE[0], z: 36, tag: Object.assign(document.createElement('div'), { className: 'tag sign', hidden: true }) });
  tagsEl.appendChild(guest.tag);
  function setGuest(visitor) {
    guest.tag.hidden = !visitor; if (!visitor) { guest.id = null; return; }
    if (guest.id !== visitor.id) Object.assign(guest, { id: visitor.id, x: GATE[0], z: 36 });
    guest.tag.textContent = visitor.name;
  }
  function updateGuest(dt) { if (guest.id === null) return; walkTo(guest, ...GATE, 3.2, dt); show(guest); place(guest.tag, stage.toScreen(guest.x, 3.2, guest.z), 70); }

  // ---- the buffalo cart: comes up the lane, is loaded at the gate, leaves ----
  const cart = { state: 'away', z: FAR, t: 0, pay: 0, cargo: [], walk: { phase: 0, stride: 0 } };
  function callCart(cargo, pay) { Object.assign(cart, { state: 'arrive', t: 0, z: FAR, cargo, pay }); }
  function updateCart(dt) {
    const C = cart, before = C.z; if (C.state === 'away') return;
    const beast = buffalo(pictures);
    C.t += dt;
    if (C.state === 'arrive') { C.z = Math.max(STOP_Z, C.z - 7 * dt); if (C.z === STOP_Z) { C.state = 'load'; C.t = 0; sfx.moo(); } }
    else if (C.state === 'load') {
      C.cargo.forEach((id, i) => {
        const q = (C.t - 0.4 - i * 0.28) / 0.55, url = itemSprite(id); if (q <= 0 || q >= 1 || !url) return;
        const x = CART[0] + (ROAD_X - 1.6 - CART[0]) * q, z = CART[1] + (C.z - CART[1]) * q; stage.float(pictures.badge(url), x, 1.6 + Math.sin(q * Math.PI) * 2.4, z, 22);
        if (q > 0.9 && !C[`landed${i}`]) { C[`landed${i}`] = true; sfx.thunk(); }
      });
      if (C.t > C.cargo.length * 0.28 + 1.4) { C.state = 'leave'; C.t = 0; C.cargo.forEach((_, i) => delete C[`landed${i}`]); sfx.moo(); onLoaded(C.pay, stage.toScreen(ROAD_X, 2, C.z)); }
    } else { C.z += 6 * dt; if (C.z >= FAR) { C.state = 'away'; return; } }
    stage.step(C.walk, beast, 78, Math.abs(C.z - before), dt);
    const wagon = pictures.frame('cart'); stage.contact(ROAD_X - 1.55, C.z - 0.2, 40, 0.5); stage.stand(wagon, ROAD_X - 1.55, C.z, 78, { flip: true });
    stage.walker(beast, ROAD_X + 1.25, C.z + 0.1, 78, { walk: C.walk });
    if (C.z !== before && Math.random() < dt * 14) emit(ROAD_X + rand(-2, 2), 0.2, C.z + 0.3, 0xd9bd8c, 1, { speed: 0.5, up: 0.5, grav: 1, life: 0.8, size: 0.24 });
    stage.touch(ROAD_X, C.z, 160, 70, { cart: true });
  }

  // ---- what a neighbour or you have bought to show ----
  let gallery = [], dog = false;
  const setGallery = (luxury) => { gallery = [...(luxury?.decor || []).map((id) => [id, 66]), ...(luxury?.pets || []).map((id) => [id, 38])].filter(([id]) => luxurySprite(id)); };
  function updateGallery() {
    gallery.forEach(([id, w], n) => {
      const row = Math.floor(n / 4), count = Math.min(4, gallery.length - row * 4), x = GALLERY.x + (n % 4 - (count - 1) / 2) * 2.7, z = GALLERY.z + (row - (Math.ceil(gallery.length / 4) - 1) / 2) * 3.4;
      stage.contact(x, z - 0.2, w * 0.42, 0.45); stage.stand(pictures.file(luxurySprite(id)), x, z, w);
    });
    if (dog) { stage.contact(...DOG, 15, 0.5); stage.stand(pictures.file('assets/pets-v3/companion-dog.png'), ...DOG, 30, {}); } // sits by the gate and watches the lane
  }

  // ---- nature ----
  const SAIL = pixelAt(1415, 210), MILL_K = 176 / 223, flies = [[600, 420, 0xff9e29], [900, 610, 0xfaf28c], [1250, 480, 0x80b8ff], [360, 320, 0xff8cb3], [1420, 690, 0xfffff5]];
  const spot = (x, y, h, r, color, kind = KIND.soft) => scene.dot(kind, x, y, h, r, color);
  function updateNature(time) {
    { const r = 227 * MILL_K, hub = 270 * 0.604 * MILL_K; scene.stand(pictures.frame('sails'), ...toPicture(...SAIL), r, { h: r, turn: time * 0.55, pin: [0, -r / 2], lift: hub - r / 2, depth: 211 }); }
    for (let i = 0; i < 16; i++) { const q = (time * 0.085 + i / 16) % 1; spot(318 + q * 46 + Math.sin(time * 0.8 + i * 1.7) * 5 * q, 258, 190 + q * 92, 5 + q * 20, [0.96, 0.95, 0.93, 0.34 * Math.sin(Math.min(1, q * 4) * 1.57) * (1 - q)]); } // chimney
    for (let i = 0; i < 46; i++) { const q = (time * (0.7 + i % 5 * 0.12) + i * 0.377) % 1, a = i * 2.4, s = 10 + i % 7 * 5; spot(86 + Math.cos(a) * s * (0.5 + q) * 1.1, 663 + Math.sin(a) * 5, 4 + Math.abs(Math.sin(a)) * 14 * Math.sin(q * 3.1), 1.4 + i % 3 * 1.3, [0.95, 1, 1, 0.8 * (1 - q)]); } // under the fall
    for (let i = 0; i < 9; i++) { const q = (time * 0.22 + i / 9) % 1; spot(70 + i * 5 + Math.sin(i * 9) * 14, 665, 10 + q * 26, 12 + q * 18, [0.86, 0.97, 1, 0.13 * Math.sin(q * 3.14)]); }
    for (let i = 0; i < 30; i++) { const q = (time * 0.9 + i / 30) % 1; spot(547 + (i % 2 ? 1 : -1) * (7 + i % 5 * 2) * q, 280, 40 + Math.sin(q * 2.4) * 13 - q * q * 28, 1.1, [0.9, 1, 1, 0.75 * (1 - q * 0.5)]); } // fountain
    for (let i = 0; i < 40; i++) spot((i * 211.7 + time * (5 + i % 4 * 2)) % 1586, (i * 137.3 + Math.sin(time * 0.35 + i) * 26 + 992) % 992, 20, 1.3 + i % 3 * 0.5, [1, 0.95, 0.7, 0.35 + 0.35 * Math.sin(time * 1.7 + i * 2)], KIND.soft); // pollen in the light
    flies.forEach(([fx, fy, hex], i) => {
      const x = fx + Math.sin(time * 0.41 + i * 3) * 80 + Math.sin(time * 1.3 + i) * 14, y = fy + 26 + Math.cos(time * 0.33 + i * 2) * 42 + Math.sin(time * 2.1 + i) * 7, open = Math.abs(Math.sin(time * 9 + i * 1.3)) * 0.85 + 0.15;
      scene.contact(x + 14, y + 4, 4, 0.35); scene.float(butterfly, x, y, 26, 13 * open, 0, [(hex >> 16) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255, 1]);
    });
    [['duck', 40, 0, 0], ['duckling', 20, 36, 7], ['duckling', 20, 56, 1]].forEach(([name, w, dx, dy]) => {
      const t = time * 0.13, left = Math.sin(t) > 0, x = 175 + Math.cos(t) * 44 + (left ? dx : -dx), y = 728 + Math.sin(t) * 15 + dy;
      for (let r = 0; r < 3; r++) { const q = (time * 0.5 + r / 3) % 1; scene.mark(KIND.ring, x + (left ? 1 : -1) * q * 12, y, w * (1 + q * 1.4), w * (0.34 + q * 0.5), [0.75, 1, 1, 0.28 * (1 - q)]); }
      scene.stand(pictures.frame(name), x, y + 2, w, { flip: !left, shadow: 0 });
    });
  }
  const butterfly = pictures.drawn('butterfly', 48, 40, (g) => { g.fillStyle = '#fff'; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(24 + s * 11, 14, 11, 10, s * 0.5, 0, 7); g.ellipse(24 + s * 8, 28, 8, 8, 0, 0, 7); g.fill(); } g.fillStyle = 'rgba(50,30,15,.9)'; g.beginPath(); g.ellipse(24, 21, 2.4, 11, 0, 0, 7); g.fill(); });

  const wood = plantWood();
  function updateWood() { for (const [name, x, z, w, o] of wood) if (scene.seen(...toPicture(x, z), w, w * 1.2)) stage.stand(pictures.frame(name), x, z, w, o); }

  return {
    farmer, guest, cart, setGuest, callCart, setGallery, setDog: (on) => { dog = !!on; }, gallery: () => gallery.map(([id]) => id), hasDog: () => dog,
    update(dt, time) { updateWood(); updateNature(time); updateGallery(); updateCart(dt); updateGuest(dt); updateFarmer(dt); },
  };
}
const DOG = pixelAt(676, 876);

// Trees, bushes and stones beyond the painting, always in the same places.
function plantWood() {
  const next = random(20260), between = (a, b) => a + next() * (b - a), choose = (list) => list[Math.floor(next() * list.length)], wood = [];
  const TREE = { oak: 134, apple: 118, pear: 118, pine: 112 }, [west, north, east, south] = PICTURE, taken = [];
  const put = (name, x, z, w, sway) => wood.push([name, x, z, w, { flip: next() < 0.5, sway }]), near = (v, by) => v + between(-by, by);
  const tree = (name, x, z, size) => { put(name, x, z, TREE[name] * size, 1.1); taken.push([x, z]); };
  // forest around the painted farm: thick behind it, thinner at the sides
  for (let row = 0; row < 6; row++) for (let x = -44; x < 62; x += 2.9) tree(choose(row > 2 ? ['pine', 'oak', 'pine'] : ['oak', 'oak', 'pine']), near(x + row % 2 * 1.4, 0.6), near(north + 1.5 - row * 2.9, 0.4), between(0.95, 1.3));
  for (let z = north; z < 54; z += 2.5) for (const x of [west - 1.3, west - 4.6, west - 8, west - 11.6, 59]) tree(choose(['oak', 'pine', 'oak']), near(x, 0.6), near(z, 0.7), between(0.9, 1.2));
  for (let z = north + 4; z < south - 2; z += 3.4) tree(choose(['oak', 'pine', 'apple']), near(east - 0.3, 0.3), near(z, 0.6), between(0.7, 0.9)); // the painting's right edge
  for (let x = west; x < 13; x += 3.4) for (const z of [51, 54.5]) if (Math.abs(x - ROAD_X) > 4.6) tree(choose(['oak', 'pine', 'pear']), near(x, 0.7), near(z, 0.6), between(0.9, 1.2));
  for (const [n, x, z] of [['oak', -23, 32], ['pine', -19.4, 35.6], ['oak', -21.6, 42], ['pine', -16, 45], ['oak', -8, 46.4], ['apple', 8.6, 33.4], ['pear', 10.6, 38.6], ['oak', 9.4, 45], ['pine', 24, -14.5], ['oak', 35.6, -16.4], ['pine', 41, -15.8], ['oak', 47, -17]]) if (!occupied(x, z)) tree(n, x, z, 1);
  // a hedge along the painting's lower edge, then loose bushes, flowers and stones on open grass
  for (let x = west; x < east; x += 1.25) if (Math.abs(x - ROAD_X) > 3.9) put(choose(['berrybush', 'hydrangea', 'berrybush', 'wildflowers', 'rocks', 'sunflowers']), near(x, 0.3), near(south - 0.1, 0.5), between(46, 62), 0.5);
  for (let i = 0; i < 70; i++) {
    const x = between(-26, 56), z = between(-20, 50);
    if (inDistrict(x, z) || occupied(x, z) || taken.some(([tx, tz]) => Math.hypot(tx - x, tz - z) < 1.6)) continue;
    const name = choose(['berrybush', 'hydrangea', 'wildflowers', 'wildflowers', 'boulder', 'rocks', 'sunflowers', 'stump']); put(name, x, z, between(38, 56), ['boulder', 'rocks', 'stump'].includes(name) ? 0 : 0.5);
  }
  return wood;
}
