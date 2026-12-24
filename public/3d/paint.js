// Tranh chất liệu của trang trại: gỗ và cỏ. Vẽ một lần bằng canvas lúc mở game.
// Every texture tiles in both directions unless noted, so it can repeat over any size.
import { random } from './soil.js';

export function createPaint({ THREE, canvasTex, toon }) {
  const rnd = random(77), between = (a, b) => a + rnd() * (b - a), choose = list => list[Math.floor(rnd() * list.length)];
  // Draws near an edge again on the opposite side, which is what makes a texture seamless.
  const tile = (g, w, h, x, y, reach, draw) => {
    for (const dx of [0, x < reach ? w : x > w - reach ? -w : null]) for (const dy of [0, y < reach ? h : y > h - reach ? -h : null]) {
      if (dx === null || dy === null) continue;
      g.save(); g.translate(x + dx, y + dy); draw(); g.restore();
    }
  };
  const mixed = (hex, light) => { // shift a colour's lightness by a random amount
    const c = new THREE.Color(hex), k = 1 + between(-light, light);
    return `rgb(${[c.r, c.g, c.b].map(v => Math.min(255, v * 255 * k) | 0)})`;
  };
  const speckle = (g, w, h, count, colors, len, width, angle = 0, spread = 0.4) => {
    g.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const a = angle + between(-spread, spread), l = between(...len), color = choose(colors), lw = between(...width);
      tile(g, w, h, between(0, w), between(0, h), len[1] + 2, () => { g.strokeStyle = color; g.lineWidth = lw; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * l, Math.sin(a) * l); g.stroke(); });
    }
  };

  // Upright boards with grain, knots and nails
  const planks = (base, dark) => canvasTex(256, 256, (g, w, h) => {
    const n = 8, bw = w / n; g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const x = i * bw; g.fillStyle = mixed(base, 0.09); g.fillRect(x, 0, bw, h);
      for (let k = 0; k < 9; k++) {
        const gx = x + between(3, bw - 3), bend = between(-2, 2);
        g.strokeStyle = choose(['rgba(255,235,205,.16)', 'rgba(40,12,4,.16)', 'rgba(40,12,4,.1)']); g.lineWidth = between(0.8, 2.4);
        g.beginPath(); g.moveTo(gx, 0); g.bezierCurveTo(gx + bend, h * 0.3, gx - bend, h * 0.7, gx, h); g.stroke();
      }
      if (rnd() < 0.6) { const y = between(30, h - 30); g.strokeStyle = 'rgba(40,12,4,.35)'; g.lineWidth = 1.6; for (const r of [2, 5]) { g.beginPath(); g.ellipse(x + bw / 2, y, r * 0.8, r * 1.5, 0, 0, 7); g.stroke(); } }
      g.fillStyle = dark; g.fillRect(x, 0, 2.5, h); g.fillStyle = 'rgba(255,235,205,.22)'; g.fillRect(x + 2.5, 0, 2, h);
      g.fillStyle = 'rgba(30,10,4,.5)'; for (const y of [18, h - 18]) { g.beginPath(); g.arc(x + bw / 2, y, 1.8, 0, 7); g.fill(); }
    }
  }, [0.6, 0.6]);

  // Nearly white grain that any wood colour can multiply, so posts, beams and crates share one image.
  const grain = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#ece4da'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 300, ['rgba(255,255,255,.55)', 'rgba(150,120,95,.32)', 'rgba(110,80,60,.22)', 'rgba(255,248,235,.5)'], [40, 120], [1.5, 5], Math.PI / 2, 0.05);
    for (let i = 0; i < 4; i++) { const x = between(30, w - 30), y = between(30, h - 30); g.strokeStyle = 'rgba(95,65,45,.4)'; g.lineWidth = 2; for (const r of [3, 7, 11]) { g.beginPath(); g.ellipse(x, y, r * 0.7, r * 1.5, 0, 0, 7); g.stroke(); } }
  });
  const woods = new Map();
  const wood = color => { if (!woods.has(color)) woods.set(color, toon(color, { map: grain })); return woods.get(color); };

  // Blades of light and shade around mid grey: multiplies the ground map so grass stays crisp when the camera is close.
  const lawn = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = 'rgb(126,126,124)'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 150; i++) { const r = between(26, 70), c = choose(['rgba(150,156,120,.16)', 'rgba(100,112,104,.16)', 'rgba(164,160,116,.13)']); tile(g, w, h, between(0, w), between(0, h), 72, () => { g.fillStyle = c; g.beginPath(); g.ellipse(0, 0, r, r * 0.7, 0.4, 0, 7); g.fill(); }); }
    speckle(g, w, h, 6200, ['rgba(172,178,128,.5)', 'rgba(190,190,140,.4)', 'rgba(92,106,92,.5)', 'rgba(74,92,82,.36)', 'rgba(148,154,124,.5)'], [7, 20], [1.6, 3.6], -Math.PI / 2, 0.5);
  });
  lawn.wrapS = lawn.wrapT = THREE.RepeatWrapping; lawn.encoding = THREE.LinearEncoding;
  function detailGround(material, repeat) {
    material.onBeforeCompile = sh => {
      sh.uniforms.lawn = { value: lawn };
      sh.fragmentShader = 'uniform sampler2D lawn;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        vec3 blades = texture2D(lawn, vUv * ${repeat.toFixed(2)}).rgb * 2.0;
        vec3 drifts = texture2D(lawn, vUv.yx * ${(repeat / 5.3).toFixed(2)} + 0.37).rgb * 2.0; // the same image, larger and turned, hides the repeat
        diffuseColor.rgb *= blades * mix(vec3(1.0), drifts, 0.45);`);
    };
    return material;
  }

  return { planks, wood, detailGround };
}
