// The twelve workshops. Each one mirrors the server's jobs for its machine: locked -> building -> idle -> working -> done.
// The scene never decides anything; it only draws what store.me.machines[id] says and opens the production sheet on tap.
import { LIFT, MILL, toPicture } from './map.js';
import { itemSprite, machineSprite } from './art.js';
import { KIND } from './scene.js';
import { easeOutBack, rand } from './stage.js';

// where the work shows: [across, up] as parts of the picture. `steam` rises, `fire` glows, `spill` falls out.
const WORK = {
  coixay: { spill: [0.4, 0.42, 0xfaf6ea] }, bepan: { steam: [0.72, 0.62], fire: [0.32, 0.36] }, lonuong: { steam: [0.45, 0.97], fire: [0.5, 0.45] },
  xuongcaocap: { steam: [0.28, 0.95] }, quanvat: { steam: [0.45, 0.5] }, quanoc: { steam: [0.35, 0.5] }, mayep: { spill: [0.5, 0.55, 0xffa43a] },
  noimut: { steam: [0.5, 0.95], fire: [0.45, 0.42] }, nhamaysua: { steam: [0.4, 0.97] }, lobanh: { steam: [0.7, 0.97], fire: [0.5, 0.55] },
  mayrang: { steam: [0.45, 0.92], fire: [0.5, 0.4] }, xuongdet: { spill: [0.5, 0.6, 0xd8c7e6] },
};
const WIDTH = 112, TALLEST = 104, NEAR = 34;

export function createStations({ stage, layout, cat, store, sfx, tagsEl, place, fmtClock, serverNow, camera, onUnlock }) {
  const { pictures, emit } = stage, list = [];
  const yard = pictures.drawn('yard', 200, 120, (g, w, h) => { // trodden sand
    const s = g.createRadialGradient(w / 2, w / 2, 10, w / 2, w / 2, w / 2);
    s.addColorStop(0, 'rgba(214,172,112,.95)'); s.addColorStop(0.72, 'rgba(206,162,100,.8)'); s.addColorStop(1, 'rgba(206,162,100,0)');
    g.scale(1, h / w); g.fillStyle = s; g.fillRect(0, 0, w, w); g.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i < 150; i++) { const a = rand(0, 7), r = Math.sqrt(Math.random()) * 0.42; g.fillStyle = `rgba(${i % 2 ? '160,116,64' : '240,208,150'},.4)`; g.beginPath(); g.ellipse(w / 2 + Math.cos(a) * r * w, h / 2 + Math.sin(a) * r * h, rand(1, 3.4), rand(0.8, 2), 0, 0, 7); g.fill(); }
  });
  for (const m of Object.values(cat().machines)) {
    const tag = document.createElement('div'); tag.className = 'tag sign'; tagsEl.appendChild(tag);
    list.push({ id: m.id, name: m.name, level: m.level, get pic() { return pictures.file(machineSprite(m.id)); }, work: WORK[m.id] || {}, x: 0, z: 0, placed: false, tag, state: 'locked', buildT: 0, steamT: 0 });
  }

  function progress(s, me, first, dt) {
    const m = cat().machines[s.id], jobs = Object.values(me.machines?.[s.id] || {});
    const next = me.level < m.level ? 'locked' : jobs.some((j) => j.ready) ? 'done' : jobs.length ? 'working' : 'idle';
    if (s.state === 'building') {
      s.buildT += dt;
      if (s.buildT > 1.3) { s.state = next === 'locked' ? 'idle' : next; sfx.level(); [0xffd23f, 0x7fe07a, 0x5fd0ff].forEach((col) => emit(s.x, 3.2, s.z, col, 14, { speed: 3, up: 5, grav: 6, life: 1.3, size: 0.16 })); }
    } else if (s.state === 'locked' && next !== 'locked') {
      if (first) s.state = next;
      else { s.state = 'building'; s.buildT = 0; sfx.thunk(); emit(s.x, 0.6, s.z, 0xd8c8a8, 18, { speed: 2, up: 2, size: 0.24, spread: 1.4 }); onUnlock(s); }
    } else if (s.state !== 'locked') s.state = next === 'locked' ? s.state : next;
    return { m, jobs, active: jobs.find((j) => j.processing) || jobs.find((j) => !j.ready), queued: jobs.reduce((n, j) => n + (j.queue || 0), 0) };
  }

  const hide = (tag) => { if (tag.style.display !== 'none') tag.style.display = 'none'; };
  function label(s, { jobs, active, queued }, h, away) {
    if (away > (s.state === 'idle' ? 6 : NEAR)) { hide(s.tag); return; } // only where it helps: busy, finished or locked workshops, or one the camera is close to
    const left = Math.max(0, ...jobs.filter((j) => !j.ready).map((j) => Math.ceil(((j.currentReadyAt || j.readyAt) - serverNow()) / 1000)));
    let text = s.name, cls = 'tag sign';
    if (s.state === 'locked') { text = `${s.name} · cấp ${s.level}`; cls = 'tag sign locked'; }
    else if (s.state === 'working') { text = `${s.name} · ${fmtClock(left)}`; cls = 'tag'; } else if (s.state === 'done') { text = 'Xong! Chạm để lấy'; cls = 'tag ready'; }
    if (queued > 1) text += ` · 📦${queued}`;
    if (active?.cycleMs) {
      const pct = Math.max(0, Math.min(100, Math.round(100 * (1 - ((active.currentReadyAt || active.readyAt) - serverNow()) / active.cycleMs))));
      if (s.tag.dataset.progress !== String(pct)) { s.tag.style.setProperty('--progress', `${pct}%`); s.tag.dataset.progress = String(pct); }
      cls += ' progress';
    }
    if (s.tag.dataset.t !== text || s.tag.className !== cls) { s.tag.textContent = text; s.tag.className = cls; s.tag.dataset.t = text; }
    s.tag.style.display = ''; place(s.tag, stage.toScreen(s.x, (s.state === 'done' ? h + 42 : h + 4) / LIFT, s.z), 70);
  }

  function work(s, w, h, time, dt) {
    const at = ([across, up]) => [s.x + (across - 0.5) * w / 28, up * h / LIFT], { fire, steam, spill } = s.work;
    if (fire) {
      const [x, y] = at(fire), glow = 0.34 + 0.1 * Math.sin(time * 9) + 0.06 * Math.sin(time * 23);
      stage.scene.dot(KIND.glow, ...toPicture(x, s.z), y * LIFT, 7, [1 * glow, 0.55 * glow, 0.16 * glow, 1]); stage.scene.dot(KIND.soft, ...toPicture(x, s.z), y * LIFT, 26, [1, 0.55, 0.16, glow]);
      if (Math.random() < dt * 5) emit(x, y, s.z, 0xffb13a, 1, { speed: 0.3, up: 1.4, grav: -0.4, life: 0.8, size: 0.09, spread: 0.2 });
    }
    s.steamT -= dt; if (s.steamT > 0) return;
    s.steamT = 0.2;
    if (steam) { const [x, y] = at(steam); emit(x, y, s.z, 0xf6f4ee, 1, { speed: 0.3, up: 1.2, grav: -0.5, life: 1.6, size: 0.42, spread: 0.15 }); }
    if (spill) { const [x, y] = at(spill); emit(x, y, s.z, spill[2], 2, { speed: 0.5, up: 0.4, grav: 6, life: 0.6, size: 0.12, spread: 0.12 }); }
  }

  function update(dt, time, first) {
    for (const s of list) {
      const lot = s.id === 'coixay' ? MILL : layout().center(`station:${s.id}`);
      if (!lot) { s.placed = false; hide(s.tag); continue; }
      const x = lot[0], z = lot[1] + 1.5;
      if (!s.placed) { s.placed = true; s.x = x; s.z = z; }
      else { const k = 1 - Math.exp(-8 * dt); s.x += (x - s.x) * k; s.z += (z - s.z) * k; }
      const now = progress(s, store.me, first, dt), locked = s.state === 'locked', away = Math.hypot(s.x - camera.x, s.z - camera.z);
      const w = WIDTH * Math.min(1, TALLEST / (WIDTH * s.pic.h / s.pic.w)), h = w * s.pic.h / s.pic.w, built = s.state === 'building' ? Math.max(0.02, easeOutBack(Math.min(1, s.buildT / 0.8))) : 1;
      stage.lay(yard, s.x, s.z - 0.8, 152, 92); stage.contact(s.x, s.z - 0.6, w * 0.5, 0.45);
      stage.stand(s.pic, s.x, s.z, w * built, { h: h * built, tint: locked ? [0.34, 0.4, 0.42, 0.62] : undefined, shadow: locked ? 0.4 : 0.85 });
      stage.touch(s.x, s.z, 124, Math.max(h, 70), { station: s.id });
      if (now.active && !locked && away < NEAR) work(s, w, h, time, dt);
      if (s.state === 'done') {
        s.product = Object.keys(now.m.recipes[now.jobs.find((j) => j.ready)?.recipe]?.out || {})[0];
        const url = itemSprite(s.product);
        if (url) stage.float(pictures.badge(url), s.x, (h + 22) / LIFT, s.z, 28);
      }
      label(s, now, h, away);
    }
  }
  return { list, update, byId: (id) => list.find((s) => s.id === id) };
}
