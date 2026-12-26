// The farm in the browser: reads the server's state, draws it (scene.js and the files around it) and sends what the
// player asks for. Every outcome is decided by the server.
import { net, serverNow, api } from './net.js';
import { store, refresh, act as doAct, subscribe } from './store.js';
import { itemSprite, animalSprite } from './art.js';
import { BED_PLOTS, GALLERY, HOME, MILL, POND, STALL, bedPlot, toPicture } from './map.js';
import { esc, renderExtra } from './sheets.js';
import { createScene, KIND } from './scene.js';
import { clamp, createStage, rand, rgb } from './stage.js';
import { createField } from './field.js';
import { createHerd } from './herd.js';
import { createLife } from './life.js';
import { createStations } from './stations.js';
import { GRID, ROWS, createLayout, isLand, spanCenter } from './layout.js';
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

const PLOT_CAP = 96; // every plot the server can grant (MAX_PLOTS): 36 in the four beds, then farm blocks of 12
const G = { seed: null, holdGold: null }; // seed: hạt đang chọn; holdGold: vàng hiển thị chờ xe trâu chở hàng đi

// ================= The scene =================
const canvas = $('#c'), tagsEl = $('#tags'), bootEl = $('#boot');
const scene = await createScene(canvas).catch((error) => {
  const old = error.message === 'webgl-unavailable'; // nothing can be drawn: say so instead of hanging on the loading card
  $('#bootTitle').textContent = old ? 'Trình duyệt chưa vẽ được nông trại' : 'Chưa tải được cảnh nông trại';
  $('#bootMsg').textContent = old ? 'Máy cần hỗ trợ WebGL 2. Hãy cập nhật trình duyệt, hoặc mở bằng Chrome, Safari hay Firefox bản mới.' : 'Kiểm tra mạng rồi tải lại trang.';
  throw error;
});
const stage = createStage(scene), { toScreen, emit } = stage;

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
  moo: () => { tone(150, 0.7, 'sawtooth', 0.05, 105); tone(75, 0.7, 'triangle', 0.08, 58); },
  honk: () => { tone(420, 0.12, 'square', 0.04, 300); tone(400, 0.14, 'square', 0.04, 290, 0.16); },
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
const short = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 });
const amount = (n) => (n >= 1e6 && innerWidth < 560 ? short : nf).format(n); // a phone has no room for "123.456.789"
function tweenText(el, to) {
  const from = el._v ?? to; el._v = to; el.title = nf.format(to);
  if (from === to) { el.textContent = amount(to); return; }
  const t0 = performance.now();
  const step = t => { const k = Math.min(1, (t - t0) / 550); el.textContent = amount(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)))); if (k < 1 && el._v === to) requestAnimationFrame(step); };
  requestAnimationFrame(step);
  const box = el.parentElement; box.classList.remove('bump'); void box.offsetWidth; box.classList.add('bump');
}
let toastT = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 1600); }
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
  max_level: 'Đã đạt cấp cao nhất', too_many_wants: 'Mỗi người đăng tối đa 5 tin', no_want: 'Tin này đã đóng', own_want: 'Đây là tin của bạn',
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
  for (let i = plots.length; i < Math.min(n, PLOT_CAP); i += 1) { const p = field.make(i, plotPos(i)); if (!first) p.birth = 0; }
}
function onState() {
  const me = store.me, first = !lastMe;
  syncLayout(me);
  ensureWorld();
  if (!VISIT) { // đang đi thăm: cảnh hiện nhà người khác, trạng thái của mình chỉ cập nhật HUD
    ensurePlots(me.plotsCount, first);
    for (const v of me.plots) if (v.idx < plots.length) field.apply(plots[v.idx], v, first);
  }
  if (!first && me.level > lastMe.level) {
    const el = $('#lvlup'); el.textContent = `Lên cấp ${me.level}!`; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
    sfx.level(); announce(`Lên cấp ${me.level}`);
    [0xff5d73, 0xffd23f, 0x5fd0ff, 0x7fe07a, 0xc58bff].forEach(c => emit(life.farmer.x, 2.2, life.farmer.z, c, 14, { speed: 3.5, up: 6, grav: 6, life: 1.4, size: 0.16 }));
  }
  lastMe = me;
  renderSeeds(); renderHUD(); syncGuest(); if (!VISIT) { herd.sync(me); life.setGallery(me.luxury); life.setDog(me.dog?.active); }
}
subscribe(onState);

// ---- plot actions: animate at once, let the server decide ----
const ACT_COL = { plant: 0x7cc84a, water: 0x4aa3df, harvest: 0xffc23a };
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
  stage.ripple(p.x, p.z, a ? ACT_COL[a] : 0xffffff);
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
  p.pending = a; p.marker = ACT_COL[a]; life.farmer.queue.push(p);
}
const flyImg = (id) => () => { const sp = itemSprite(id), el = document.createElement(sp ? 'img' : 'div'); el.className = 'fly'; if (sp) { el.src = sp; el.alt = ''; } else el.textContent = info(id)?.emoji || '•'; return el; };
function flyToKho(id, n, fromX, fromY) {
  for (let i = 0; i < Math.min(n, 6); i++) flyTo(fromX + rand(-25, 25), fromY, $('#khoBtn'), flyImg(id), i * 120);
}
async function applyAction(p) {
  const a = p.pending, crop = p.pendingCrop;
  p.pending = null; p.marker = null; p.busy = true;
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

// ---- storage + sell (the buffalo cart collects) ----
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
  if (life.cart.state !== 'away') { sb.disabled = true; sb.textContent = 'Xe trâu đang chở hàng…'; }
  showDialog($('#store'), sb.disabled ? $('#storeClose') : sb);
}
$('#khoBtn').addEventListener('click', openStore);
$('#storeClose').addEventListener('click', () => hideDialog($('#store'), '#khoBtn'));
$('#store').addEventListener('click', e => { if (e.target.id === 'store') hideDialog($('#store'), '#khoBtn'); });
$('#sellAll').addEventListener('click', async () => {
  if (life.cart.state !== 'away') return;
  const items = Object.entries(store.me.inventory).filter(([id, n]) => n > 0 && (info(id)?.sell || 0) > 0);
  if (!items.length) return;
  hideDialog($('#store'), '#khoBtn');
  G.holdGold = store.me.gold; // vàng chỉ nhảy lên khi xe trâu rời đi
  let total = 0; const kinds = []; let units = 0;
  for (const [id, n] of items) {
    try { const r = await doAct('/sell', { item: id, qty: n }); total += r.gained || 0; kinds.push(id); units += n; }
    catch (e) { fail(e); if (e.code === 'rate_limited') break; }
  }
  if (!total) { G.holdGold = null; renderHUD(); return; }
  life.callCart(Array.from({ length: Math.min(6, Math.ceil(units / 3)) }, (_, i) => kinds[i % kinds.length]), total);
  toast('Đã gọi xe trâu tới chở hàng'); announce(`Đã bán hàng, nhận ${nf.format(total)} vàng`); renderHUD();
});
$('#muteBtn').addEventListener('click', () => {
  muted = !muted; $('#muteBtn').classList.toggle('muted', muted);
  $('#muteBtn').setAttribute('aria-label', muted ? 'Bật âm thanh' : 'Tắt âm thanh');
  if (master) master.gain.value = muted ? 0 : 0.6;
});

// ================= Everything in the scene, built once the catalog (names, levels) is known =================
let camFocus = null, stationsFirst = true, stations = null, herd = null, life = null, field = null, plots = [];
const coinEl = () => { const d = document.createElement('div'); d.className = 'flycoin'; return d; };
const shout = (text) => { const el = $('#lvlup'); el.textContent = text; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); };
function ensureWorld() {
  if (stations) return;
  const shared = { stage, tagsEl, place, sfx, cat, fmtClock, serverNow };
  stations = createStations({ ...shared, store, layout: () => layout, camera: camTarget, onUnlock: (s) => { camFocus = { x: s.x, z: s.z, t: 2.6 }; shout(`Mở khoá ${s.name}!`); } });
  herd = createHerd(shared);
  field = createField({ ...shared, catalog: cat }); plots = field.plots;
  life = createLife({ ...shared, onReach: applyAction, onLoaded: (pay, at) => {
    const goldEl = $('#gold').parentElement;
    for (let i = 0; i < Math.min(10, 3 + pay / 20 | 0); i++) flyTo(at.x + rand(-20, 20), at.y, goldEl, coinEl, i * 70);
    setTimeout(() => { G.holdGold = null; renderHUD(); sfx.coin(); }, 700);
    floater(`+${nf.format(pay)} vàng`, HOME.x, 3, STALL[1], '#ffe27a');
  } });
}
const syncGuest = () => life?.setGuest(!VISIT && store.visitors?.[0]);
function tapStation(id) {
  initAudio(); const s = stations.byId(id);
  if (s.state === 'locked') { toast(`${s.name} mở khoá ở cấp ${s.level}`); return; }
  if (s.state !== 'building') openProd('machines', id);
}
function tapAnimal(a) {
  initAudio();
  ({ ga: sfx.cluck, gatay: sfx.cluck, cut: sfx.peep, cuu: sfx.baa, de: sfx.baa, alpaca: sfx.baa, heo: sfx.oink, bo: sfx.moo, trau: sfx.moo, vit: sfx.honk, ngong: sfx.honk })[a.kind]?.();
  emit(a.x, 1.4, a.z, 0xff7aa2, 8, { speed: 1, up: 2.5, grav: -0.5, life: 1, size: 0.16 });
}

// ================= Camera & input =================
const camTarget = { x: HOME.x, z: HOME.z + 1.2 }, panVel = { x: 0, z: 0 };
let zoom = 1, zoomGoal = 1, intro = 1.35;
const NEAREST = 0.42, FARTHEST = 1.5, zoomTo = (z) => { zoomGoal = clamp(z, NEAREST, FARTHEST); };
const clampCam = () => { camTarget.x = clamp(camTarget.x, -20, 50); camTarget.z = clamp(camTarget.z, -15, 44); };
const tallView = () => (innerWidth < innerHeight ? 816 : 550) * zoom * intro; // pixels of the painting from top to bottom
function placeCamera() { const [x, y] = toPicture(camTarget.x, camTarget.z); scene.look(x, y, tallView()); }
window.addEventListener('resize', () => scene.resize()); scene.resize(); placeCamera();

const pointers = new Map(); let drag = null, pinch = null, hovered = null, cursor = null;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  camFocus = null; panVel.x = panVel.z = 0;
  if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, from: stage.groundAt(e.clientX, e.clientY) };
  else if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoomGoal }; drag = null; }
});
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) { if (e.pointerType === 'mouse') cursor = [e.clientX, e.clientY]; return; }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    zoomTo(pinch.z * pinch.d / Math.max(d, 1)); zoom = zoomGoal; placeCamera();
  } else if (drag) {
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 7) { drag.moved = true; canvas.classList.add('dragging'); }
    if (!drag.moved) return;
    const at = stage.groundAt(e.clientX, e.clientY), dx = drag.from.x - at.x, dz = drag.from.z - at.z, now = performance.now(), secs = Math.max(8, now - (drag.last || now - 16)) / 1000; drag.last = now;
    const speed = Math.hypot(dx, dz) / secs, k = Math.min(1, 40 / Math.max(speed, 1e-6)) / secs; panVel.x = dx * k; panVel.z = dz * k;
    camTarget.x += dx; camTarget.z += dz; clampCam(); placeCamera();
  }
});
canvas.addEventListener('pointerleave', () => { cursor = null; });
function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId); canvas.classList.remove('dragging');
  if (!drag?.last || performance.now() - drag.last > 80) panVel.x = panVel.z = 0; // a pause before release means no fling
  if (drag && !drag.moved && performance.now() - drag.t < 600 && !pointers.size) tap(e.clientX, e.clientY);
  if (pointers.size < 2) pinch = null;
  if (!pointers.size) drag = null;
}
function tap(x, y) {
  if (EDIT) { editTap(x, y); return; }
  const h = stage.pick(x, y); if (!h) return;
  if (h.plot) tapPlot(h.plot); else if (h.stall) openStore(); else if (h.animal) tapAnimal(h.animal); else if (h.cart) { initAudio(); sfx.moo(); } else if (h.pond) openProd('fish'); else if (h.station) tapStation(h.station);
}
canvas.addEventListener('pointerup', endPointer); canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomTo(zoomGoal * Math.exp(e.deltaY * 0.0012)); }, { passive: false });
function setHover(p) {
  if (hovered === p) return;
  hovered = p;
  const act = p ? plotAction(p) : null, sc = G.seed && store.catalog ? store.catalog.crops[G.seed] : null;
  $('#hint').textContent = act === 'plant' && sc ? `Gieo ${sc.name} (${sc.seed} vàng)` : act === 'water' ? 'Tưới nước: cây Tươi tốt, thêm 50% EXP khi thu' : act === 'harvest' ? 'Thu hoạch vào kho' : 'Chạm ô đất trống để gieo hạt đang chọn';
}

// ================= Main loop =================
// Draws more lightly when frames stay slow (weak phones).
let slowT = 0;
function adaptQuality(gap) {
  slowT += gap; if (slowT < 2000 || perf.gap.length < 60) return; slowT = 0;
  const median = perf.gap.slice(-60).sort((a, b) => a - b)[30];
  if (median > 24 && scene.easier()) perf.gap.length = 0;
}

// keep world labels fully on screen
function place(el, s, m = 40) {
  const visible = s.x >= -m && s.x <= innerWidth + m && s.y >= 80 && s.y <= innerHeight - 220;
  if (el._visible !== visible) { el._visible = visible; el.style.visibility = visible ? '' : 'hidden'; }
  if (!visible) return;
  const tf = `translate(${Math.round(clamp(s.x, m, innerWidth - m))}px, ${Math.round(s.y)}px) translate(-50%, -100%)`;
  if (el._tf !== tf) { el._tf = tf; el.style.transform = tf; } // no style work while the camera is still
};
let last = performance.now(), time = 0, birdT = 4;
const perf = { gap: [], work: [] }, POND_AT = [POND.x, POND.z, POND.rx * 2 * 28, POND.rz * 2 * 21];
function frame(t) {
  requestAnimationFrame(frame);
  const w0 = performance.now(), gap = t - last, dt = clamp(gap / 1000, 0, 0.05); last = t; time += dt;
  zoom += (zoomGoal - zoom) * (1 - Math.exp(-8 * dt));
  if (bootEl.hidden && intro > 1) intro = Math.max(1, intro - dt * 0.9 * (intro - 0.95));
  if (!pointers.size && Math.hypot(panVel.x, panVel.z) > 0.01) { const slow = Math.exp(-6 * dt); camTarget.x += panVel.x * dt; camTarget.z += panVel.z * dt; panVel.x *= slow; panVel.z *= slow; clampCam(); }
  if (camFocus) { const k = 1 - Math.exp(-2.5 * dt); camTarget.x += (camFocus.x - camTarget.x) * k; camTarget.z += (camFocus.z - camTarget.z) * k; camFocus.t -= dt; if (camFocus.t <= 0) camFocus = null; }
  placeCamera();
  if (cursor && !pointers.size) { const h = stage.pick(...cursor); setHover(h?.plot || null); canvas.classList.toggle('hoverable', !!h); }
  stage.update(dt);
  if (EDIT) drawLots();
  if (life) {
    field.update(dt, time, hovered); life.update(dt, time); herd.update(dt, time); stations.update(dt, time, stationsFirst); stationsFirst = false;
    stage.touch(STALL[0], STALL[1], 190, 160, { stall: true }); stage.touch(...POND_AT, { pond: true }, true);
    place(stallTag, toScreen(STALL[0], 7.8, STALL[1]), 64);
  }
  stage.drawSparks(); scene.render(time);
  birdT -= dt; if (birdT <= 0) { birdT = rand(5, 11); sfx.bird(); }
  perf.gap.push(gap); perf.work.push(performance.now() - w0);
  if (perf.gap.length > 600) { perf.gap.shift(); perf.work.shift(); }
  if (!document.hidden) adaptQuality(gap);
}
const stallTag = document.createElement('div'); stallTag.className = 'tag sign'; stallTag.textContent = 'Chợ · bán hàng'; tagsEl.appendChild(stallTag);
if (location.hash === '#debug') window.__farm = {
  map: { GALLERY, HOME, MILL, POND, isLand }, scene, stage, G, store, camTarget, perf, get plots() { return plots; }, look: (x, z, size) => { camFocus = null; camTarget.x = x; camTarget.z = z; if (size) zoomGoal = zoom = size; intro = 1; placeCamera(); }, get layout() { return layout; }, get EDIT() { return EDIT; }, get stations() { return stations; }, get herd() { return herd; }, get life() { return life; }, get field() { return field; },
  editCell, visitFarm, leaveVisit, tapPlot, tapStation, syncGuest, openStore, openProd, toScreen, refresh, setZoom: (z) => { zoomGoal = zoom = z; intro = 1; },
};

// ================= Production: machines and barns, every outcome decided by the server =================
const prodSheet = $('#prodSheet');
let awayNews = null, prodMode = null, prodMachine = 'coixay', prodBusy = false;
const iconHtml = (id) => { const sp = itemSprite(id); return sp ? `<img src="${sp}" alt="" loading="lazy">` : `<span class="emo">${info(id)?.emoji || '📦'}</span>`; };
const itemName = (id) => info(id)?.name || id;
const itemsText = (m) => Object.entries(m || {}).map(([id, n]) => `${n} ${itemName(id)}`).join(', ');
function renderProd() {
  const me = store.me, rows = $('#prodRows'), tabs = $('#prodTabs');
  const focusedMachine = tabs.contains(document.activeElement) ? document.activeElement.dataset.machine : null;
  rows.innerHTML = ''; tabs.innerHTML = '';
  rows.classList.toggle('more-grid', prodMode === 'more');
  if (renderExtra(prodMode, { rows, me, cat, nf, api, prodAct, toast, fail, serverNow, fmtDur, itemName, open: openProd, setTitle: t => { $('#prodTitle').textContent = t; }, busy: () => prodBusy, mode: () => prodMode, redraw: renderProd, away: awayNews, canFill: store.wants.canFill, visit: (id) => { hideDialog(prodSheet, '#bMore'); visitFarm(id); } })) return;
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
    const jobs = me.machines?.[m.id] || {}, MAXQ = cat().machineQueueMax || 50, level = me.machineLevels?.[m.id] || 0, cost = cat().machineUpgradeGold[level];
    const all = Object.entries(me.machines || {}).flatMap(([kind, list]) => Object.values(list).map(j => [kind, j])), tools = document.createElement('div'); tools.className = 'amounts';
    const tool = (label, on, off) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = off || prodBusy; b.addEventListener('click', on); tools.appendChild(b); };
    tool('Chế hết mọi máy', () => prodAct('/machine-run-all', {}, r => { toast(`Đã xếp ${r.queued} mẻ`); announce(`Đã xếp ${r.queued} mẻ`); }), !Object.keys(me.inventory).length);
    tool('Lấy hết thành phẩm', () => prodAct('/machine-collect-all', {}, r => { toast(`Lấy ${itemsText(r.items)}`); announce(`Lấy ${itemsText(r.items)}`); }), !all.some(([, j]) => j.ready));
    if (cost) tool(`Nâng cấp máy · ${nf.format(cost)}`, () => prodAct('/machine-upgrade', { machine: m.id }, () => toast(`${m.name} lên cấp ${level + 1}`)), me.gold < cost);
    rows.appendChild(tools);
    const about = document.createElement('p'); about.textContent = `${m.name} cấp ${level}. ${cost ? 'Mỗi cấp chế nhanh hơn 10%.' : 'Đã đạt cấp cao nhất.'}`; rows.appendChild(about);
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
        row.innerHTML = `<span class="emo">${u.rank <= 3 ? ['🥇', '🥈', '🥉'][u.rank - 1] : u.rank}</span><div><b>${esc(u.name)}${u.id === me.id ? ' (bạn)' : ''}</b><small>Cấp ${u.level}${u.title ? ' · ' + u.title : ''} · ${nf.format(u.stars)} sao</small></div>`;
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
      row.innerHTML = `<span class="emo">🏡</span><div><b>${esc(u.name)}</b><small>${u.level != null ? 'Cấp ' + u.level : 'Chưa chơi'}${u.title ? ' · ' + u.title : ''}</small></div><div class="acts"></div>`;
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
        row.innerHTML = `<span class="emo">${mine ? '🙏' : '💝'}</span><div><b>${mine ? 'Bạn xin ' + esc(r.toName) : esc(r.fromName) + ' xin bạn'} ${nf.format(r.amount)} vàng</b><small>${r.note ? '“' + esc(r.note) + '” · ' : ''}${{ open: 'đang chờ', paid: 'đã cho', declined: 'bị từ chối', cancelled: 'đã hủy' }[r.status] || r.status}</small></div><div class="acts"></div>`;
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
      t.today.forEach((r, i) => { const row = document.createElement('div'); row.className = 'row job'; row.innerHTML = `<span class="emo">${medal(i)}</span><div><b>${esc(r.name)}${r.id === me.id ? ' (bạn)' : ''}</b><small>${r.count} món hôm nay${t.rewards[i] ? ` · thưởng ${t.rewards[i].gems} kim cương + ${nf.format(t.rewards[i].gold)} vàng` : ''}</small></div>`; rows.appendChild(row); });
      if (!t.today.length) rows.innerHTML += '<div class="empty">Hôm nay chưa ai bị hái ké.</div>';
      if (t.yesterday.winners.length) { const h = document.createElement('p'); h.style.fontWeight = '800'; h.textContent = `Bảng vàng hôm qua (${t.yesterday.day})`; rows.appendChild(h); t.yesterday.winners.forEach((w, i) => { const row = document.createElement('div'); row.className = 'row job'; row.innerHTML = `<span class="emo">${medal(i)}</span><div><b>${esc(w.name)}</b><small>${w.count} món · +${w.gems} kim cương · +${nf.format(w.gold)} vàng</small></div>`; rows.appendChild(row); }); }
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
    const head = document.createElement('p'); head.textContent = `Thức ăn gia súc trong kho: ${nf.format(feed)}. Còn thức ăn thì chuồng tự cho ăn và tự thu; hết thì bấm tay ở đây. Xay ngô ở Cối xay bột để có thêm, hoặc mua ở đây.`; rows.appendChild(head);
    const shop = document.createElement('div'); shop.className = 'amounts';
    [10, 100].forEach(n => { const price = cat().goods.thucan.buy * n, b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = `Mua ${n} thức ăn · ${nf.format(price)}`; b.disabled = me.gold < price || prodBusy; b.addEventListener('click', () => prodAct('/buy', { item: 'thucan', qty: n }, () => toast(`Đã mua ${n} thức ăn`))); shop.appendChild(b); });
    rows.appendChild(shop);
    Object.entries(kinds).forEach(([kind, k]) => {
      const a = cat().animals[kind], barn = me.barns[kind], row = document.createElement('div'); row.className = 'row job';
      row.innerHTML = `<img src="${animalSprite(kind)}" alt="" loading="lazy"><div><b>${a.name} ${k.n}/${barn.capacity}</b> ${k.hungry ? `<span class="state-chip">${k.hungry} đói</span>` : ''} ${k.ready ? `<span class="state-chip done">${k.ready} có ${itemName(a.product)}</span>` : ''}<small>Cho ăn ${a.feedQty} thức ăn mỗi con · ra ${itemName(a.product)} sau ${fmtDur(a.produceMs)}</small></div><div class="acts"></div>`;
      const acts = row.querySelector('.acts');
      const add = (label, on, disabled) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = disabled || prodBusy; b.addEventListener('click', on); acts.appendChild(b); };
      add('Cho ăn', () => prodAct('/feed', { kind }, r => toast(`Đã cho ${r.fed} con ăn`)), k.hungry < 1 || feed < a.feedQty);
      add('Thu sản phẩm', () => prodAct('/collect', { kind }, r => { toast(`Thu ${r.collected} ${itemName(r.product)}`); announce(`Thu ${r.collected} ${itemName(r.product)}`); }), k.ready < 1);
      if (barn.next) add(`Mở chuồng lên ${barn.next.capacity} con · ${nf.format(barn.next.gold)}`, () => prodAct('/upgrade-barn', { kind }, () => toast(`Chuồng ${a.name} chứa được ${barn.next.capacity} con`)), me.gold < barn.next.gold);
      rows.appendChild(row);
    });
    const buyHead = document.createElement('p'); buyHead.textContent = 'Mua vật nuôi'; buyHead.style.fontWeight = '800'; rows.appendChild(buyHead);
    Object.values(cat().animals).sort((a, b) => a.level - b.level).forEach(a => {
      const locked = a.level > me.level, full = me.barns[a.id].count >= me.barns[a.id].capacity, row = document.createElement('div'); row.className = 'row job';
      row.innerHTML = `<img src="${animalSprite(a.id)}" alt="" loading="lazy"><div><b>${a.name}</b><small>${locked ? `Mở ở cấp ${a.level}` : `${nf.format(a.price)} vàng${full ? ' · chuồng đầy' : ''}`}</small></div><div class="acts"></div>`;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = 'Mua';
      b.disabled = locked || full || me.gold < a.price || prodBusy; b.addEventListener('click', () => prodAct('/buy-animal', { kind: a.id }, () => toast(`Đã mua ${a.name}`)));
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
function runRecipe(machine, r, count) {
  prodAct('/machine-run', { machine, recipe: r.id, count }, (res) => {
    toast(`Đã xếp ${res.queued} mẻ ${r.name}`); announce(`Đã xếp ${res.queued} mẻ ${r.name}`);
    {
      const at = stations.byId(machine), hs = toScreen(at.x, 4.5, at.z), kb = $('#khoBtn').getBoundingClientRect();
      Object.keys(r.in).forEach((id, i) => flyBetween(kb.left + kb.width / 2, kb.top + kb.height / 2, hs.x, hs.y, flyImg(id), i * 140, () => sfx.thunk()));
    }
  });
}
function collectRecipe(machine, r) {
  prodAct('/machine-collect', { machine, recipe: r.id }, (res) => {
    toast(`Lấy ${itemsText(res.items)}`); announce(`Lấy ${itemsText(res.items)}`);
    const at = stations.byId(machine), s = toScreen(at.x, 1.5, at.z);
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
subscribe(() => {
  $('#bMore').classList.toggle('news', store.wants.canFill > 0);
  if (!prodSheet.hidden) { if (!prodSheet.contains(document.activeElement) || !document.activeElement.matches('input, select')) renderProd(); return; } // not while someone is typing
  const report = store.me.awayReport;
  if (!report || report.until === awayNews?.until || VISIT || EDIT || !$('#store').hidden) return;
  awayNews = report; openProd('away'); api('/away-ack', {}).catch(() => {}); // shown once; if this fails, again at the next visit
});

// ================= Visiting a neighbour: same scene, their land, server-decided actions =================
var VISIT = null; // { ownerId, farm, myActs }
const visitBar = $('#visitBar');
ERR.own_farm = 'Đây là nhà bạn'; ERR.already_poached = 'Bạn đã hái ô này rồi'; ERR.water_cooldown = 'Ô này vừa được tưới, đợi một lát'; ERR.no_farm = 'Không tìm thấy trang trại';
ERR.caught_by_dog = 'Chó canh vườn bắt được bạn!'; ERR.not_ready = 'Cây chưa chín';
function showVisit() {
  syncGuest();
  const f = VISIT.farm;
  life.setGallery(f.luxury);
  life.setDog(f.dogUntil > serverNow());
  ensurePlots(f.plotsCount, true);
  const byIdx = new Map(f.plots.map(v => [v.idx, v]));
  for (const p of plots) {
    p.visible = p.i < f.plotsCount; // plots built for a bigger neighbour stay hidden at a smaller farm
    const v = byIdx.get(p.i), acts = VISIT.myActs[p.i] || {};
    field.apply(p, v || { idx: p.i, crop: null }, true);
    const insp = VISIT.inspect && acts.canInspect;
    const open = v && v.crop && (insp || (!VISIT.inspect && (acts.canPoach || (acts.canWater && !v.ready))));
    p.marker = !open ? null : insp ? 0xffd54a : acts.canPoach ? ACT_COL.harvest : ACT_COL.water;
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
  life.setGallery(store.me.luxury);
  life.setDog(store.me.dog?.active);
  for (const p of plots) { p.marker = null; p.pending = null; }
  const me = store.me; ensurePlots(me.plotsCount, true);
  const byIdx = new Map(me.plots.map(v => [v.idx, v]));
  for (const p of plots) { p.visible = p.i < me.plotsCount; field.apply(p, byIdx.get(p.i) || { idx: p.i, crop: null }, true); }
  announce('Đã về nhà');
}
async function visitTap(p) {
  const acts = VISIT.myActs[p.i] || {}, id = VISIT.ownerId;
  stage.ripple(p.x, p.z, p.state === 'ripe' ? ACT_COL.harvest : ACT_COL.water);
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
      emit(p.x, 0.8, p.z, 0xffc23a, 20, { speed: 2.5, up: 4, size: 0.18, spread: 0.7 }); sfx.harvest();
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
const editBar = $('#editBar');
const LOT = { free: rgb(0xffffff, 0.24), picked: rgb(0xffd54a, 0.7), block: rgb(0x8a5a32, 0.42), station: rgb(0x4aa3df, 0.42) };
function drawLots() {
  for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < GRID.cols; c += 1) if (isLand(c, r)) {
    const occ = layout.occupantAt(c, r);
    stage.mark(KIND.tile, ...spanCenter(c, r, 1), (GRID.cw - 0.4) * 28, (GRID.cd - 0.4) * 21, !occ ? LOT.free : occ === EDIT.sel ? LOT.picked : occ.startsWith('block') ? LOT.block : LOT.station);
  }
}
const paintLots = () => { $('#editMsg').textContent = EDIT.sel ? 'Chạm ô trống hoặc tòa khác để đổi chỗ' : 'Chạm một tòa nhà để chọn'; };
function startEdit() {
  if (VISIT) { toast('Về nhà trước khi sắp xếp'); return; }
  prodSheet.hidden = true; EDIT = { sel: null }; editBar.hidden = false; document.body.classList.add('editing');
  camFocus = { x: GRID.x0 + GRID.cols * GRID.cw / 2 - 3, z: 4, t: 1.5 }; paintLots(); announce('Chế độ sắp xếp phố xưởng');
}
function endEdit() { EDIT = null; editBar.hidden = true; document.body.classList.remove('editing'); announce('Đã lưu cách sắp xếp'); }
function editTap(cx, cy) { const at = stage.groundAt(cx, cy); editCell(layout.cellAt(at.x, at.z)); }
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
net.onWaking = () => { $('#bootTitle').textContent = 'Trại đang thức dậy…'; $('#bootMsg').textContent = 'Vài giây nữa là xong, bạn giữ nguyên trang nhé.'; };
net.onStale = () => { if (!sessionStorage.getItem('ntvv-reloaded')) { sessionStorage.setItem('ntvv-reloaded', '1'); location.reload(); } };
async function start() {
  $('#bootRetry').hidden = true;
  try {
    await refresh();
    sessionStorage.removeItem('ntvv-reloaded');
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
  if (VISIT) api(`/farm/${VISIT.ownerId}?presence=1`).catch(() => {});
}, 20_000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && bootEl.hidden) refresh().catch(() => {}); });
requestAnimationFrame(frame);
start();
