// The farm in its own units (map.js: x to the right, z toward the viewer, y up) on top of scene.js, which counts pixels
// of the painting. Also what everything shares: sparks, walking legs, and finding what a tap has hit.
import { LIFT, toPicture, toWorld } from './map.js';
import { KIND } from './scene.js';

/** The same sequence of numbers every time, so that the wood around the farm does not change between visits. */
export function random(seed) {
  let s = seed;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const easeOutBack = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
export const rgb = (hex, a = 1) => [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255, a];

const SPARKS = 700, SWING = 0.46;

export function createStage(scene) {
  const { pictures } = scene, sparks = [], rings = [];
  let targets = [];
  const stage = {
    scene, pictures,
    toScreen(x, y, z) { const [sx, sy] = scene.toScreen(...toPicture(x, z), y * LIFT); return { x: sx, y: sy }; },
    groundAt: (cx, cy) => { const [x, z] = toWorld(...scene.toGround(cx, cy)); return { x, z }; },

    // ---- things ----
    /** A picture standing on the ground at (x, z); `w` in pixels of the painting. */
    stand(pic, x, z, w, options) { scene.stand(pic, ...toPicture(x, z), w, options); },
    contact(x, z, r, strength) { scene.contact(...toPicture(x, z), r, strength); },
    float(pic, x, y, z, w, turn, tint) { scene.float(pic, ...toPicture(x, z), y * LIFT, w, turn, tint); },
    lay(pic, x, z, w, h, tint, turn) { scene.lay(pic, ...toPicture(x, z), w, h, tint, turn); },
    mark(kind, x, z, w, h, tint) { scene.mark(kind, ...toPicture(x, z), w, h, tint); },
    /**
     * An animal or person whose picture was cut into body and legs (pictures.js). `walk` is { phase, stride }:
     * step() below moves it on. Legs swing from the hip, each lifted while it comes forward; the body stays level.
     */
    walker(pic, x, z, w, { flip = false, right = true, walk, tint, lean = 0 }) {
      if (!pic.ready) return;
      const [px, py] = toPicture(x, z), k = w / pic.w, side = flip ? -1 : 1, ahead = (right ? 1 : -1) * side;
      stage.contact(x, z, w * 0.4, 0.5);
      if (pic.legs) pic.legs.forEach((leg, i) => {
        const turn = walk.phase + (i % 2 ? Math.PI : 0) + (i > 1 ? 0.5 : 0), long = (leg.hip - leg.foot) * k;
        scene.limb(pic, leg, px + leg.x * k * side, py, leg.w * k, (leg.top - leg.foot) * k, {
          flip, tint, depth: py, turn: -ahead * Math.sin(turn) * SWING * walk.stride, pin: [0, -long], lift: leg.foot * k + Math.max(0, Math.cos(turn)) * long * 0.22 * walk.stride,
        });
      });
      scene.stand(pic, px, py, w, { flip, tint, lean, layer: pic.legs ? pic.body : undefined, depth: py });
    },
    /** Moves legs on by the distance walked (units), so that feet do not slide. `w` is the width drawn. */
    step(walk, pic, w, distance, dt) {
      const leg = pic.legs?.[0], long = leg ? (leg.hip - leg.foot) * w / pic.w : 8, moved = distance * 28;
      if (moved > 0.01) walk.phase += Math.min(0.9, Math.PI * moved / (2 * SWING * Math.max(3, long)));
      walk.stride += ((moved > 0.01 ? 1 : 0) - walk.stride) * (1 - Math.exp(-10 * dt));
    },

    // ---- sparks ----
    emit(x, y, z, hex, n, { speed = 2, up = 3, life = 0.8, grav = 9, size = 0.18, spread = 0.2, dir = null } = {}) {
      for (let i = 0; i < n; i++) {
        if (sparks.length >= SPARKS) sparks.shift();
        const a = rand(0, 6.283), s = speed * rand(0.3, 1), v = dir ? [dir.x + rand(-0.4, 0.4), dir.y + rand(-0.3, 0.3), dir.z + rand(-0.4, 0.4)] : [Math.cos(a) * s, up * rand(0.5, 1.1), Math.sin(a) * s];
        const max = life * rand(0.6, 1.2); sparks.push({ x: x + rand(-spread, spread), y, z: z + rand(-spread, spread), v, color: rgb(hex), life: max, max, grav, size: size * rand(0.7, 1.3) });
      }
    },
    ripple(x, z, hex) { rings.push({ x, z, color: rgb(hex), t: 0 }); },
    update(dt) {
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i]; s.life -= dt; if (s.life <= 0) { sparks.splice(i, 1); continue; }
        s.v[1] -= s.grav * dt; s.x += s.v[0] * dt; s.y += s.v[1] * dt; s.z += s.v[2] * dt;
        if (s.y < 0.1 && s.v[1] < 0) { s.y = 0.1; s.v[0] *= 0.5; s.v[2] *= 0.5; s.v[1] = 0; }
      }
      for (let i = rings.length - 1; i >= 0; i--) { rings[i].t += dt * 2; if (rings[i].t >= 1) rings.splice(i, 1); }
      targets = [];
    },
    drawSparks() {
      for (const r of rings) { const w = 34 * (1 + r.t * 1.2); stage.mark(KIND.ring, r.x, r.z, w, w * 0.74, [r.color[0], r.color[1], r.color[2], 0.9 * (1 - r.t)]); }
      for (const s of sparks) {
        const f = s.life / s.max, puff = s.size > 0.25; // big ones are smoke and dust: soft, and they spread as they fade
        s.color[3] = puff ? 0.42 * Math.min(1, f * 1.6, (1 - f) * 6) : Math.min(1, f * 2.2);
        scene.dot(puff ? KIND.soft : KIND.dot, ...toPicture(s.x, s.z), s.y * LIFT, s.size * (puff ? 18 * (1.8 - f) : 14 * (0.4 + 0.6 * f)), s.color);
      }
    },

    // ---- taps: what stands here this frame, told by whoever draws it ----
    /** `w` and `h` in pixels of the painting; `flat` for ground, which anything standing on it covers. */
    touch(x, z, w, h, data, flat = false) { targets.push({ at: toPicture(x, z), w, h, data, flat }); },
    pick(cx, cy) {
      const [x, y] = scene.toGround(cx, cy); let best = null;
      for (const t of targets) {
        const [tx, ty] = t.at, inside = Math.abs(x - tx) <= t.w / 2 && (t.flat ? Math.abs(y - ty) <= t.h / 2 : y <= ty + 3 && y >= ty - t.h);
        if (inside && (!best || (best.flat && !t.flat) || (best.flat === t.flat && ty > best.at[1]))) best = t;
      }
      return best && best.data;
    },
  };
  return stage;
}
