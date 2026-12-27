// Draws one frame: the painting in moving sunlight, and over it everything the game places, in the same light.
// Positions are pixels of the painting. It knows nothing about farming; world.js decides what stands where.
import { createPictures } from './pictures.js';
import { SIZE, programs } from './shaders.js';

const LAMPS = [[510, 354], [1050, 354], [504, 527], [1061, 524], [742, 788], [828, 788], [434, 205], [489, 195], [741, 222], [838, 236]].map(([x, y]) => [x, y, 0]);
const FILES = { uArt: 'farm.webp', uWater: 'water.webp', uRelief: 'depth.webp', uLift: 'lift.webp', uMasks: 'masks.webp', uFlow: 'flow.webp', uStream: 'stream.webp' };
const BAKED = '19599165f1'; // written by npm run art:scene: new pictures get a new address, so no browser mixes them with old ones
const EXACT = new Set(['uRelief', 'uStream']); // numbers, not colours: never blend neighbours
const MEADOW = [1190, 566, 230, 96]; // a plain part of the meadow, repeated beyond the painting
const FLOATS = 19; // per item: box, uv, mix, tint, pin (shaders.js)
export const KIND = { upright: 0, flat: 1, plain: 2, soft: 3, dot: 4, ring: 5, glow: 6, tile: 7 };
// from the best picture to the lightest: pixels per CSS pixel, depth when the camera moves, frames between shadows
const LEVELS = [[2, true, 2], [1.5, true, 2], [1.15, true, 3], [1, false, 4], [0.7, false, 8]];

class Items {
  data = new Float32Array(FLOATS * 256); count = 0; order = [];
  add(depth, x, y, w, h, uv, layer, kind, turn, lean, tint, px, py, lift) {
    if ((this.count + 1) * FLOATS > this.data.length) { const more = new Float32Array(this.data.length * 2); more.set(this.data); this.data = more; }
    this.data.set([x, y, w, h, uv[0], uv[1], uv[2], uv[3], layer, kind, turn, lean, tint[0], tint[1], tint[2], tint[3], px, py, lift], this.count * FLOATS);
    this.order.push([depth, this.count]); this.count += 1;
  }
  clear() { this.count = 0; this.order.length = 0; }
}
const WHITE = [1, 1, 1, 1], ALL = [0, 0, 1, 1];

export async function createScene(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('webgl-unavailable');
  const pictures = createPictures(gl), textures = {}, view = { x: SIZE[0] / 2, y: SIZE[1] / 2, w: 900, h: 550 };
  const lying = new Items(), standing = new Items(), above = new Items(), casting = new Items();
  let level = 0, frames = 0, shade = null, sunNow = [0.62, 0.2], sorted = new Float32Array(0);

  // ---- programs and buffers ----
  const build = ([vertex, fragment]) => {
    const p = gl.createProgram(), parts = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, text]) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); return s; });
    ['aCorner', 'aBox', 'aUv', 'aMix', 'aTint', 'aPin'].forEach((name, i) => gl.bindAttribLocation(p, i, name));
    gl.linkProgram(p);
    return { p, parts, at: {} };
  };
  const drawing = Object.fromEntries(Object.entries(programs(LAMPS)).map(([name, text]) => [name, build(text)])); // all start compiling before any is waited for
  for (const [name, { p, parts, at }] of Object.entries(drawing)) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name}: ${parts.map((s) => gl.getShaderInfoLog(s)).join('')} ${gl.getProgramInfoLog(p)}`);
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const u = gl.getActiveUniform(p, i).name; at[u] = gl.getUniformLocation(p, u); }
  }
  const corners = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const array = (items) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); if (items) { gl.bindBuffer(gl.ARRAY_BUFFER, items); for (let i = 0; i < 5; i++) { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, i === 4 ? 3 : 4, gl.FLOAT, false, FLOATS * 4, i * 16); gl.vertexAttribDivisor(i + 1, 1); } } return v; };
  const full = array(null), itemBuffer = gl.createBuffer(), itemArray = array(itemBuffer);

  // ---- pictures of the painting ----
  const setup = (texture, filter, wrap = gl.CLAMP_TO_EDGE) => { for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return texture; };
  const fresh = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); return t; };
  const loaded = await Promise.all(Object.entries(FILES).map(async ([name, file]) => { const i = new Image(); i.src = `assets/scene/${file}?v=${BAKED}`; await i.decode(); return [name, i]; }));
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  for (const [name, image] of loaded) {
    textures[name] = fresh(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image); setup(textures[name], EXACT.has(name) ? gl.NEAREST : gl.LINEAR);
    if (name === 'uArt') { const c = document.createElement('canvas'); [c.width, c.height] = MEADOW.slice(2); c.getContext('2d').drawImage(image, ...MEADOW, 0, 0, c.width, c.height); textures.uGrass = fresh(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); setup(textures.uGrass, gl.LINEAR, gl.MIRRORED_REPEAT); }
  }

  // ---- the shadow picture: covers what the camera sees and a little more ----
  const shadows = [0, 1].map(() => ({ texture: null, frame: gl.createFramebuffer() })); let shadowSize = [0, 0];
  function sizeShadows(w, h) {
    shadowSize = [w, h];
    for (const s of shadows) { if (s.texture) gl.deleteTexture(s.texture); s.texture = fresh(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); setup(s.texture, gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, s.frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.texture, 0); }
  }
  const depth = () => (LEVELS[level][1] ? 0.00015 * (900 / Math.max(300, view.w)) ** 0.5 : 0);
  function use(name, time, extra = {}) {
    const { p, at } = drawing[name]; gl.useProgram(p); let unit = 0;
    for (const [sampler, texture] of Object.entries({ ...textures, ...extra })) if (at[sampler]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(sampler === 'uPictures' ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, texture); gl.uniform1i(at[sampler], unit); unit += 1; }
    gl.uniform1f(at.uTime, time); gl.uniform1f(at.uDepth, depth()); gl.uniform2f(at.uSun, ...sunNow); gl.uniform2f(at.uCam, view.x, view.y); gl.uniform2f(at.uView, view.w, view.h); gl.uniform4f(at.uShade, ...shade);
    return at;
  }
  const target = (frame, w, h) => { gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.viewport(0, 0, w, h); };
  const wash = () => { gl.bindVertexArray(full); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  function drawItems(groups) {
    const total = groups.reduce((n, g) => n + g.count, 0); if (!total) return;
    if (sorted.length < total * FLOATS) sorted = new Float32Array(total * FLOATS * 2);
    let n = 0; for (const g of groups) for (const [, i] of g.order) { sorted.set(g.data.subarray(i * FLOATS, (i + 1) * FLOATS), n * FLOATS); n += 1; }
    gl.bindVertexArray(itemArray); gl.bindBuffer(gl.ARRAY_BUFFER, itemBuffer); gl.bufferData(gl.ARRAY_BUFFER, sorted.subarray(0, total * FLOATS), gl.STREAM_DRAW); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, total);
  }
  const covers = () => shade && view.x - view.w / 2 >= shade[0] && view.y - view.h / 2 >= shade[1] && view.x + view.w / 2 <= shade[0] + shade[2] && view.y + view.h / 2 <= shade[1] + shade[3];
  function renderShadows(time) {
    const [w, h] = shadowSize, step = Math.max(view.w * 1.16 / w, view.h * 1.16 / h), snap = (v) => Math.floor(v / step) * step; // steady on the ground while the camera moves
    shade = [snap(view.x - step * w / 2), snap(view.y - step * h / 2), step * w, step * h];
    const turn = time * 0.02 + 0.5; sunNow = [0.62 + 0.22 * Math.sin(turn), 0.20 + 0.06 * Math.cos(turn * 1.3)];
    gl.disable(gl.BLEND);
    target(shadows[0].frame, w, h); use('shadow', time); wash();
    for (const [from, to, x, y] of [[0, 1, step, 0], [1, 0, 0, step]]) { target(shadows[to].frame, w, h); gl.uniform2f(use('blur', time, { uShadow: shadows[from].texture }).uStep, x, y); wash(); }
    gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    use('cast', time, { uPictures: pictures.texture }); drawItems([casting]); gl.blendEquation(gl.FUNC_ADD);
  }

  const seen = (x, y, w, h, lift = 0) => { const m = 140; return x + w > view.x - view.w / 2 - m && x - w < view.x + view.w / 2 + m && y + m > view.y - view.h / 2 && y - h - lift < view.y + view.h / 2 + m; };
  const scene = {
    pictures, view, SIZE,
    get level() { return level; },
    /** The next lighter way of drawing; false when there is none. */
    easier() { if (level === LEVELS.length - 1) return false; level += 1; scene.resize(); return true; },
    resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, LEVELS[level][0]), w = Math.max(1, Math.round(innerWidth * ratio)), h = Math.max(1, Math.round(innerHeight * ratio));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const k = Math.min(1, 1000 / Math.max(innerWidth, innerHeight)); sizeShadows(Math.max(64, Math.round(innerWidth * k)), Math.max(64, Math.round(innerHeight * k))); shade = null;
    },
    /** Shows `height` painting pixels from top to bottom around (x, y). */
    look(x, y, height) { Object.assign(view, { x, y, h: height, w: height * innerWidth / innerHeight }); },
    toScreen(x, y, height = 0) { const at = y - height, k = depth() * height; return [((x - view.x) * (1 + k) / view.w + 0.5) * innerWidth, ((at - view.y) * (1 + k) / view.h + 0.5) * innerHeight]; },
    toGround: (cx, cy) => [view.x + (cx / innerWidth - 0.5) * view.w, view.y + (cy / innerHeight - 0.5) * view.h],
    seen,
    /** A picture standing at (x, y), `w` wide. Options: flip, h, tint, turn, lean, pin, lift, shadow (0 to 1), depth (sorting). */
    stand(pic, x, y, w, o = {}) {
      if (!pic.ready) return;
      const h = o.h ?? w * pic.h / pic.w; if (!seen(x, y, w, h, o.lift)) return;
      const u = pic.uv, uv = o.flip ? [u[2], u[1], u[0], u[3]] : u, [px, py] = o.pin || [0, 0], turn = o.turn || 0, lean = o.lean || 0, lift = o.lift || 0, order = o.depth ?? y;
      standing.add(order, x, y, w, h, uv, o.layer ?? pic.layer, KIND.upright, turn, lean, o.tint || WHITE, px, py, lift);
      if (o.shadow !== 0) casting.add(0, x, y, w, h, uv, o.layer ?? pic.layer, KIND.upright, turn, lean, [1, 1, 1, o.shadow ?? 0.85], px, py, lift);
    },
    /** A part of a picture, for legs: `part` has uv, w, h; it swings around `pin`, counted from its foot. */
    limb(pic, part, x, y, w, h, o) {
      if (!seen(x, y, w, h)) return;
      const u = part.uv, uv = o.flip ? [u[2], u[1], u[0], u[3]] : u;
      standing.add(o.depth, x, y, w, h, uv, pic.layer, KIND.upright, o.turn, 0, o.tint || WHITE, o.pin[0], o.pin[1], o.lift);
      casting.add(0, x, y, w, h, uv, pic.layer, KIND.upright, o.turn, 0, [1, 1, 1, 0.85], o.pin[0], o.pin[1], o.lift);
    },
    /** A picture painted on the ground, centred on (x, y). */
    lay(pic, x, y, w, h, tint = WHITE, turn = 0) { if (pic.ready && seen(x, y, w, h)) lying.add(0, x, y + h / 2, w, h, pic.uv, pic.layer, KIND.flat, turn, 0, tint, 0, -h / 2, 0); },
    /** A shape on the ground: KIND.tile, KIND.ring or KIND.soft. */
    mark(kind, x, y, w, h, tint) { if (seen(x, y, w, h)) lying.add(0, x, y + h / 2, w, h, ALL, 0, kind, 0, 0, tint, 0, 0, 0); },
    /** Darkness where something touches the ground. */
    contact(x, y, r, strength = 0.6) { if (seen(x, y, r, r)) casting.add(0, x, y + r * 0.42, r * 2, r * 0.8, ALL, 0, KIND.soft, 0, 0, [1, 1, 1, strength], 0, 0, 0); },
    /** A round point in the air: KIND.soft, KIND.dot or KIND.glow. */
    dot(kind, x, y, height, r, tint) { if (seen(x, y, r, r, height)) above.add(0, x, y + r, r * 2, r * 2, ALL, 0, kind, 0, 0, tint, 0, 0, height); },
    /** A picture floating above everything, in full light. */
    float(pic, x, y, height, w, turn = 0, tint = WHITE) { if (pic.ready && seen(x, y, w, w, height)) above.add(0, x, y, w, w * pic.h / pic.w, pic.uv, pic.layer, KIND.plain, turn, 0, tint, 0, -w * pic.h / pic.w / 2, height); },
    render(time) {
      pictures.settle(); if (!shadowSize[0]) scene.resize();
      if (frames % LEVELS[level][2] === 0 || !covers()) renderShadows(time);
      frames += 1; const extra = { uShadow: shadows[0].texture, uPictures: pictures.texture };
      target(null, canvas.width, canvas.height); gl.disable(gl.BLEND); use('main', time, extra); wash();
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); standing.order.sort((a, b) => a[0] - b[0]); use('item', time, extra); drawItems([lying, standing, above]);
      for (const group of [lying, standing, above, casting]) group.clear();
    },
    get lost() { return gl.isContextLost(); },
  };
  return scene;
}
