// Ruộng: luống đất có gờ mềm, tranh đất vẽ bằng canvas, và viền sân với sỏi, đất vụn, cỏ.
// Everything is drawn once at start-up. Per frame, a plot only eases its tint between dry and watered.
export const DRY = 0xffffff, WET = 0x86685c;
const SIZE = 2.36, ROW = 0.5; // plot width, and the distance between two ridges
// A generator of its own: the soil looks the same on every visit and does not shift the rest of the scene's random layout.
export function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const ridge = z => 0.5 + 0.5 * Math.cos((z - ROW / 2) / ROW * Math.PI * 2); // 1 on a ridge, 0 in a furrow

/** Height of the bed at a point of the plot: flat ground at the rounded edge, soft ridges inside. */
export function soilHeight(x, z, phase = 0) {
  const r = 0.34, half = SIZE / 2;
  const qx = Math.abs(x) - half + r, qz = Math.abs(z) - half + r;
  const inside = r - Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) - Math.min(Math.max(qx, qz), 0);
  const wobble = Math.sin(x * 2.3 + phase) * 0.045 + Math.sin(x * 5.1 + phase * 2) * 0.015;
  const lumps = Math.sin(x * 7 + phase * 3) * Math.sin(z * 9 + phase) * 0.012;
  return -0.03 + smooth(0, 0.3, inside) * (0.19 + 0.15 * ridge(z + wobble) + lumps);
}

export function createSoil({ THREE, scene, canvasTex, grad, merge, limb, swayMat }) {
  const rnd = random(20), between = (a, b) => a + rnd() * (b - a), choose = list => list[Math.floor(rnd() * list.length)];

  const texture = canvasTex(512, 512, (g, w, h) => {
    const wrap = draw => { for (const dx of [-w, 0, w]) { g.save(); g.translate(dx, 0); draw(); g.restore(); } }; // tiles sideways
    for (let y = 0; y < h; y++) { // light on the ridges, shade in the furrows
      const k = ridge((y / h - 0.5) * SIZE);
      g.fillStyle = `rgb(${108 + 62 * k | 0},${66 + 44 * k | 0},${38 + 28 * k | 0})`; g.fillRect(0, y, w, 1);
    }
    g.lineCap = 'round';
    for (let i = 0; i < 2600; i++) { // brush strokes follow the rows
      const x = between(0, w), y = between(0, h), k = ridge((y / h - 0.5) * SIZE) + between(-0.25, 0.25), len = between(6, 30), bend = between(-3, 3);
      g.strokeStyle = k > 0.75 ? choose(['rgba(205,146,94,.5)', 'rgba(190,128,78,.5)', 'rgba(222,168,112,.35)']) : k > 0.35 ? choose(['rgba(150,96,58,.45)', 'rgba(128,78,44,.45)']) : choose(['rgba(84,48,28,.5)', 'rgba(98,58,34,.45)']);
      g.lineWidth = between(1.5, 5);
      wrap(() => { g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + len / 2, y + bend, x + len, y + bend * 0.4); g.stroke(); });
    }
    for (let i = 0; i < 210; i++) { // crumbs of earth, lit from above
      const x = between(0, w), y = between(0, h), r = between(2, 6.5), turn = between(-0.5, 0.5);
      wrap(() => {
        g.fillStyle = 'rgba(66,36,20,.5)'; g.beginPath(); g.ellipse(x + 1, y + r * 0.45, r * 1.15, r * 0.8, turn, 0, 7); g.fill();
        g.fillStyle = '#9a6440'; g.beginPath(); g.ellipse(x, y, r, r * 0.72, turn, 0, 7); g.fill();
        g.fillStyle = 'rgba(224,172,120,.75)'; g.beginPath(); g.ellipse(x - r * 0.15, y - r * 0.25, r * 0.6, r * 0.3, turn, 0, 7); g.fill();
      });
    }
    for (let i = 0; i < 34; i++) { // bits of straw
      const x = between(0, w), y = between(0, h), a = between(-0.7, 0.7), len = between(8, 20);
      g.strokeStyle = choose(['rgba(232,200,130,.8)', 'rgba(214,178,104,.8)']); g.lineWidth = between(1.2, 2.2);
      wrap(() => { g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke(); });
    }
  });
  texture.wrapS = THREE.RepeatWrapping;

  function bed(variant, cols, rows) {
    const phase = variant * 1.9, pos = [], nor = [], uv = [], index = [], e = 0.03, n = new THREE.Vector3();
    for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
      const x = (c / cols - 0.5) * SIZE, z = (r / rows - 0.5) * SIZE;
      pos.push(x, soilHeight(x, z, phase), z);
      n.set(soilHeight(x - e, z, phase) - soilHeight(x + e, z, phase), 2 * e, soilHeight(x, z - e, phase) - soilHeight(x, z + e, phase)).normalize();
      nor.push(n.x, n.y, n.z);
      uv.push((variant % 2 ? 1 - c / cols : c / cols) + variant * 0.27, 1 - r / rows);
      if (r < rows && c < cols) { const a = r * (cols + 1) + c, b = a + cols + 1; index.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(index); return geo;
  }
  // The home field gets finer beds; land far from the start is seen in bulk and stays light for big farms.
  const near = [0, 1, 2, 3].map(v => bed(v, 12, 28)), far = [0, 1, 2, 3].map(v => bed(v, 6, 19));

  const pebble = new THREE.IcosahedronGeometry(1, 0), pebbleMat = new THREE.MeshToonMaterial({ gradientMap: grad, flatShading: true }), tuftMat = swayMat(0.12, 0, true);
  const blades = [], cone = new THREE.ConeGeometry(1, 1, 3, 1, true);
  for (let k = 0; k < 6; k++) limb(blades, cone, [0x79b843, 0x94cc55, 0x5f9f37][k % 3], Math.sin(k * 2) * 0.05, 0, Math.cos(k * 2) * 0.05, 0.035, between(0.2, 0.36), between(0.15, 0.5), k * 1.05, 0.5);
  const tuft = merge(blades);

  const EARTH = { base: '#a97a4a', strokes: ['rgba(196,150,98,.4)', 'rgba(142,98,58,.35)', 'rgba(214,170,116,.35)', 'rgba(126,84,48,.3)', 'rgba(170,122,74,.45)'], stones: 150, tufts: 90 };
  /** Trodden earth with ragged edges that let the grass through; beds in plotCentres get a soft shade around them. */
  function yard(x0, z0, x1, z1, plotCentres = [], { base, strokes, stones, tufts } = EARTH) {
    const w = x1 - x0, d = z1 - z0, px = 90;
    const map = canvasTex(Math.round(w * px), Math.round(d * px), (g, W, H) => {
      g.fillStyle = base; g.beginPath();
      for (let i = 0; i < 260; i++) { // a rounded rectangle whose outline wanders
        const a = i / 260 * Math.PI * 2, c = Math.cos(a), t = Math.sin(a), wob = px * (0.17 + 0.09 * Math.sin(i * 0.9) + 0.12 * rnd());
        g.lineTo(W / 2 + Math.sign(c) * Math.abs(c) ** 0.28 * (W / 2 - wob), H / 2 + Math.sign(t) * Math.abs(t) ** 0.28 * (H / 2 - wob));
      }
      g.closePath(); g.fill(); g.globalCompositeOperation = 'source-atop'; g.lineCap = 'round';
      for (let i = 0; i < W * H / 160; i++) {
        const x = between(0, W), y = between(0, H), a = between(-0.5, 0.5) + (rnd() < 0.5 ? 0 : Math.PI / 2), len = between(5, 22);
        g.strokeStyle = choose(strokes);
        g.lineWidth = between(1.5, 6); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      }
      for (const [cx, cz] of plotCentres) { // soft shade where each bed meets the path
        const X = (cx - x0) * px, Y = (cz - z0) * px, r = SIZE / 2 * px;
        g.save(); g.shadowColor = 'rgba(70,40,20,.75)'; g.shadowBlur = 0.22 * px; g.fillStyle = '#6d4527';
        g.beginPath(); if (g.roundRect) g.roundRect(X - r, Y - r, r * 2, r * 2, 0.34 * px); else g.rect(X - r, Y - r, r * 2, r * 2); g.fill(); g.restore();
      }
    });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshToonMaterial({ map, gradientMap: grad, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set((x0 + x1) / 2, 0.012, (z0 + z1) / 2); ground.receiveShadow = true; scene.add(ground);

    const onBed = (x, z, gap) => plotCentres.some(([cx, cz]) => Math.abs(x - cx) < SIZE / 2 + gap && Math.abs(z - cz) < SIZE / 2 + gap);
    const scatter = (count, gap, edge) => {
      const spots = [];
      for (let tries = 0; spots.length < count && tries < count * 40; tries++) {
        const x = between(x0 + 0.25, x1 - 0.25), z = between(z0 + 0.25, z1 - 0.25);
        const rim = Math.min(x - x0, x1 - x, z - z0, z1 - z);
        if (!onBed(x, z, gap) && (!edge || rim < edge)) spots.push([x, z]);
      }
      return spots;
    };
    const place = (geometry, material, spots, scale, colors, squash = 1) => {
      const inst = new THREE.InstancedMesh(geometry, material, spots.length), o = new THREE.Object3D(), tint = new THREE.Color();
      spots.forEach(([x, z], i) => {
        const s = between(...scale); o.position.set(x, 0.01, z); o.rotation.set(0, between(0, 6.28), 0); o.scale.set(s, s * squash, s * between(0.7, 1)); o.updateMatrix(); inst.setMatrixAt(i, o.matrix);
        if (colors) inst.setColorAt(i, tint.set(choose(colors)));
      });
      inst.receiveShadow = true; scene.add(inst);
    };
    place(pebble, pebbleMat, scatter(stones, 0.02), [0.03, 0.085], [0x8a5c38, 0x9c6b42, 0x74492b, 0xc9b79a, 0xaaa08f], 0.7);
    place(tuft, tuftMat, scatter(tufts, 0.03, 0.55), [0.7, 1.25]);
  }

  return {
    geometry: i => (i < 12 ? near : far)[(i * 7 + Math.floor(i / 4)) % 4],
    material: () => new THREE.MeshToonMaterial({ map: texture, color: DRY, gradientMap: grad }),
    yard,
  };
}
