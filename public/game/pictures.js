// Every drawing the game places in the scene, packed as layers of one texture so that all of them draw in one go.
// A drawing loads the first time it is asked for; until then `ready` is false and nothing is drawn.
const CELL = 256, EDGE = 2, ICON = 64, FIRST_LAYERS = 48;

const SHEET = 'assets/scene/sprites.webp';
const FRAMES = {
  mill: [6, 6, 223, 270], pine: [235, 6, 213, 262], oak: [454, 6, 260, 260], apple: [720, 6, 230, 241], pear: [956, 6, 226, 239],
  sails: [6, 282, 227, 227], cow: [239, 282, 201, 193], sheep: [446, 282, 159, 157], sunflowers: [611, 282, 167, 154], pig: [784, 282, 140, 142],
  hydrangea: [930, 282, 162, 136], hen: [1098, 282, 105, 132], berrybush: [6, 515, 161, 131], wildflowers: [173, 515, 156, 131], cart: [335, 515, 144, 123],
  rocks: [485, 515, 161, 118], boulder: [652, 515, 158, 118], stump: [816, 515, 154, 105], duck: [976, 515, 100, 92], duckling: [1082, 515, 48, 60],
};

export function createPictures(gl) {
  const [canvas, ctx] = sheet(CELL, CELL), list = new Map(), images = new Map();
  let layers = 0, room = 0, texture = null, stale = false, iconLayer = -1, icons = 0;

  function grow() {
    const next = gl.createTexture(), before = texture, had = room;
    room = room ? room * 2 : FIRST_LAYERS;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, next);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 9, gl.RGBA8, CELL, CELL, room);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    if (before) { // carry the old layers over
      const frame = gl.createFramebuffer(); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frame);
      for (let i = 0; i < had; i++) { gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, before, 0, i); gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 0, 0, CELL, CELL); }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.deleteFramebuffer(frame); gl.deleteTexture(before);
    }
    texture = next;
  }
  const newLayer = () => { if (layers === room) grow(); return layers++; };
  function store(layer, x, y, source) {
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, x, y, layer, source.width, source.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); stale = true;
  }

  const image = (url) => {
    if (!images.has(url)) images.set(url, new Promise((done, fail) => { const i = new Image(); i.onload = () => done(i); i.onerror = () => fail(new Error(`missing ${url}`)); i.src = url; }));
    return images.get(url);
  };

  // Puts a drawing on a layer of its own, cut to what is visible in it. `walk` lists its legs (herd.js), as parts of
  // the whole picture: they are taken out of the body so that they can swing behind it.
  function add(pic, source, [sx, sy, sw, sh], walk) {
    const [, look] = sheet(sw, sh); look.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    const whole = look.getImageData(0, 0, sw, sh), d = whole.data;
    if (walk) for (const [x0, x1, y0, y1] of walk) erase(d, sw, sh, x0, x1, y0, y1 + 0.04, 150); // painted shadows under the feet
    let l = sw, r = 0, t = sh, b = 0;
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (d[(y * sw + x) * 4 + 3] > 40) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
    const w = r - l + 1, h = b - t + 1, scale = Math.min(1, (CELL - EDGE * 2) / Math.max(w, h));
    const put = (pixels) => {
      const layer = newLayer(), [cut, cg] = sheet(sw, sh); cg.putImageData(pixels, 0, 0);
      ctx.clearRect(0, 0, CELL, CELL); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(cut, l, t, w, h, EDGE, EDGE, w * scale, h * scale);
      store(layer, 0, 0, canvas); return layer;
    };
    const at = (v) => (EDGE + v * scale) / CELL;
    Object.assign(pic, { layer: put(whole), uv: [at(0), at(0), at(w), at(h)], w, h, ready: true });
    if (!walk) return;
    pic.legs = walk.map(([x0, x1, y0, y1]) => {
      const top = Math.max(t, (y0 - 0.07) * sh), left = Math.max(l, x0 * sw), right = Math.min(r + 1, x1 * sw), foot = Math.min(b + 1, y1 * sh);
      return { uv: [at(left - l), at(top - t), at(right - l), at(foot - t)], x: (left + right) / 2 - l - w / 2, w: right - left, top: b + 1 - top, foot: b + 1 - foot, hip: b + 1 - y0 * sh };
    });
    for (const [x0, x1, y0, y1] of walk) erase(d, sw, sh, x0, x1, y0, y1, 256);
    pic.body = put(whole);
  }

  const lazy = (key, load) => {
    if (!list.has(key)) { const pic = { ready: false, w: 1, h: 1 }; list.set(key, pic); load(pic).catch((error) => console.warn(error.message)); }
    return list.get(key);
  };
  return {
    get texture() { return texture; },
    /** One of the drawings that belong to the scene. */
    frame: (name, walk) => lazy(name, async (pic) => add(pic, await image(SHEET), FRAMES[name], walk)),
    /** Any other picture file. */
    file: (url, walk) => lazy(url, async (pic) => { const i = await image(url); add(pic, i, [0, 0, i.naturalWidth, i.naturalHeight], walk); }),
    /** A drawing made by code: draw(ctx, w, h). */
    drawn: (key, w, h, draw) => lazy(key, async (pic) => { const [c, g] = sheet(w, h); await draw(g, w, h, image); add(pic, c, [0, 0, w, h]); }),
    /** A product on a round badge. Sixteen share a layer. */
    badge: (url) => lazy(`badge:${url}`, async (pic) => {
      const i = await image(url), [c, g] = sheet(ICON, ICON), k = Math.min(40 / i.naturalWidth, 40 / i.naturalHeight), w = i.naturalWidth * k, h = i.naturalHeight * k;
      g.fillStyle = '#fff8e8'; g.strokeStyle = '#8a5a32'; g.lineWidth = 4; g.beginPath(); g.arc(32, 32, 27, 0, 7); g.fill(); g.stroke();
      g.imageSmoothingQuality = 'high'; g.drawImage(i, 32 - w / 2, 32 - h / 2, w, h);
      if (iconLayer < 0 || icons === 16) { iconLayer = newLayer(); icons = 0; }
      const x = icons % 4 * ICON, y = (icons >> 2) * ICON; icons += 1; store(iconLayer, x, y, c);
      Object.assign(pic, { layer: iconLayer, uv: [x / CELL, y / CELL, (x + ICON) / CELL, (y + ICON) / CELL], w: ICON, h: ICON, ready: true });
    }),
    /** Call before drawing: new pictures need their smaller copies. */
    settle() { if (!texture) grow(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture); if (stale) { gl.generateMipmap(gl.TEXTURE_2D_ARRAY); stale = false; } },
  };
}

function sheet(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; }

// Clears the pixels of a part of a picture that are less solid than `below`.
function erase(d, w, h, x0, x1, y0, y1, below) {
  for (let y = Math.round(y0 * h); y < Math.min(h, Math.round(y1 * h)); y++) for (let x = Math.round(x0 * w); x < Math.min(w, Math.round(x1 * w)); x++) { const k = (y * w + x) * 4 + 3; if (d[k] < below) d[k] = 0; }
}
