// Secondary systems as sheets: stars, festival, skills, decorations, lottery, collections, energy, dog, tax.
// Every number shown comes from the server state; every button is one server call whose result replaces the state.
import { itemSprite, luxurySprite } from './art.js';
const medal = (n) => ['🥇', '🥈', '🥉'][n] || String(n + 1);
/** Anything a player typed (names, notes) goes through this before it becomes part of a page. */
export const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase(); // "lua mi" finds "Lúa mì"
let ads = null, draft = { item: '', qty: 10, find: '' }, uproot = null; // the last board of wanted ads, what is typed there, the tree about to go
const art = (path, emoji) => path ? `<img src="${path}" alt="" loading="lazy">` : `<span class="emo">${emoji}</span>`;
const MORE_ART = { stars: 'star', festival: 'menu-festival', skills: 'menu-skills', luxury: 'menu-luxury', lottery: 'menu-events', collections: 'menu-collections', energy: 'menu-energy', fish: 'menu-fishing', speed: 'menu-energy', barn: 'menu-barns', quests: 'menu-quests', board: 'menu-leaderboard', gold: 'menu-money' };

export const MORE_ENTRIES = [
  ['wants', '🤝', 'Thu mua'],
  ['stars', '⭐', 'Sao và cột mốc'], ['festival', '🎪', 'Lễ hội'], ['skills', '🧠', 'Kỹ năng'], ['luxury', '👑', 'Danh hiệu và trang trí'],
  ['lottery', '🎟️', 'Xổ số làng'], ['collections', '📚', 'Bộ sưu tập'], ['energy', '⚡', 'Năng lượng và kim cương'], ['dog', '🐕', 'Chó canh vườn'],
  ['fish', '🎣', 'Ao cá'], ['trees', '🌳', 'Trồng cây ăn quả'], ['speed', '⏩', 'Tăng tốc bằng kim cương'], ['layout', '🧱', 'Sắp xếp phố xưởng'], ['barn', '🐄', 'Chuồng trại'], ['quests', '📜', 'Nhiệm vụ ngày'], ['board', '🏆', 'Bảng xếp hạng'], ['thief', '🥷', 'Bảng kẻ trộm'], ['gold', '💝', 'Xin/Cho vàng'],
];

export function renderExtra(mode, c) {
  const { rows, me, cat, nf, api, prodAct, toast, fail, open, setTitle, busy, serverNow, fmtDur } = c;
  const el = (html, cls = 'row job') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; rows.appendChild(d); return d; };
  const para = (t, bold) => { const p = document.createElement('p'); p.textContent = t; if (bold) p.style.fontWeight = '800'; rows.appendChild(p); };
  const btn = (parent, label, on, off) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'cta small'; b.textContent = label; b.disabled = !!off || busy(); b.addEventListener('click', on); parent.appendChild(b); return b; };
  const acts = (row) => row.querySelector('.acts');
  const reward = (m) => [m.gold ? `${nf.format(m.gold)} vàng` : '', m.gems ? `${m.gems} kim cương` : ''].filter(Boolean).join(' + ');

  if (mode === 'more') {
    setTitle('Thêm');
    const t = me.tax, d = me.debts;
    para(`Thuế đất mỗi ngày: ${nf.format(t.today)} vàng${t.unlockLevel > me.level ? ` (bắt đầu ở cấp ${t.unlockLevel})` : ' — tự trừ khi sang ngày mới'}.${d && d.owe ? ` Nợ phạt chó: ${nf.format(d.owe)} vàng, tự trừ dần từ vàng của bạn.` : ''}`);
    for (const [id, emoji, label] of MORE_ENTRIES) {
      const r = el('', 'row more-card'), b = document.createElement('button');
      b.type = 'button'; b.className = 'more-choice';
      b.innerHTML = `${art(MORE_ART[id] && `assets/ui/${MORE_ART[id]}.svg`, emoji)}<b>${label}</b>${id === 'wants' && c.canFill ? `<span class="state-chip done">${c.canFill} tin bán được</span>` : ''}`;
      b.addEventListener('click', () => open(id)); r.appendChild(b);
    }
    return true;
  }
  if (mode === 'wants') {
    setTitle('Thu mua');
    const board = (r) => { if (r?.wants) ads = { at: Date.now(), ...r.wants }; }, stock = (id) => me.inventory[id] || 0;
    const show = () => {
      rows.innerHTML = ''; para('Bán cho người đang cần với giá 130% giá chợ, hoặc đăng tin để người khác bán cho bạn.');
      if (!ads.others.length) el('Chưa ai đăng tin cần hàng.', 'empty');
      for (const w of ads.others) {
        const n = Math.min(stock(w.item), w.qty - w.filled), sell = (qty) => prodAct('/want-fill', { id: w.id, qty }, (r) => { board(r); toast(`Đã bán ${r.sold} ${c.itemName(w.item)}, +${nf.format(r.gained)} vàng`); });
        const r = el(`${art(itemSprite(w.item), '📦')}<div><b>${c.itemName(w.item)}</b> <span class="state-chip">${w.filled}/${w.qty}</span><small>${esc(w.ownerName)} trả ${nf.format(w.price)} vàng mỗi món · bạn có ${nf.format(stock(w.item))}</small></div><div class="acts"></div>`);
        btn(acts(r), 'Bán 1', () => sell(1), n < 1); if (n > 1) btn(acts(r), `Bán ${n}`, () => sell(n));
      }
      para('Tin của bạn', true);
      for (const w of ads.mine) {
        const back = (w.qty - w.filled) * w.price, r = el(`${art(itemSprite(w.item), '📦')}<div><b>${c.itemName(w.item)}</b> <span class="state-chip">${w.filled}/${w.qty}</span><small>${nf.format(w.price)} vàng mỗi món</small></div><div class="acts"></div>`);
        btn(acts(r), `Hủy, hoàn ${nf.format(back)}`, () => prodAct('/want-cancel', { id: w.id }, (x) => { board(x); toast(`Đã hủy tin, hoàn ${nf.format(x.refund)} vàng`); }));
      }
      const goods = Object.values({ ...cat().goods, ...cat().trees, ...cat().crops }).filter((x) => x.sell > 0).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
      const form = el(`<label>Tìm hàng<input type="search" id="wantFind" autocomplete="off" placeholder="Ví dụ: lua mi, sữa"></label><label>Mặt hàng<select id="wantItem"></select></label><label>Số lượng<input type="number" id="wantQty" inputmode="numeric" min="1" max="999"></label><small role="status"></small><div class="acts"></div>`, 'row wantform');
      const [find, pickItem, qty, note] = ['#wantFind', '#wantItem', '#wantQty', 'small'].map((q) => form.querySelector(q));
      const post = btn(acts(form), 'Đăng tin', () => prodAct('/want-create', { item: draft.item, qty: draft.qty }, (r) => { board(r); toast('Đã đăng tin thu mua'); }));
      const update = () => {
        const list = goods.filter((x) => plain(x.name).includes(plain(find.value.trim())));
        pickItem.innerHTML = list.map((x) => `<option value="${x.id}">${x.name}</option>`).join('');
        if (list.some((x) => x.id === draft.item)) pickItem.value = draft.item;
        draft = { item: pickItem.value, qty: Number(qty.value), find: find.value };
        const whole = Number.isInteger(draft.qty) && draft.qty >= 1 && draft.qty <= 999, one = Math.round((goods.find((x) => x.id === draft.item)?.sell || 0) * 1.3), full = ads.mine.length >= 5;
        note.textContent = full ? 'Bạn đã có 5 tin. Hủy bớt hoặc chờ đủ hàng rồi đăng tiếp.' : !draft.item ? 'Không có mặt hàng nào khớp.' : !whole ? 'Số lượng từ 1 đến 999.' : `Trả ${nf.format(one)} vàng mỗi món. Giữ trước ${nf.format(one * draft.qty)} vàng, hủy tin thì được hoàn lại phần chưa mua.`;
        post.disabled = busy() || full || !draft.item || !whole || me.gold < one * draft.qty;
      };
      find.value = draft.find; qty.value = draft.qty; find.addEventListener('input', update); qty.addEventListener('input', update);
      pickItem.addEventListener('change', () => { draft.item = pickItem.value; update(); }); update();
    };
    if (ads && Date.now() - ads.at < 15000) show();
    else { rows.innerHTML = '<div class="empty">Đang tải…</div>'; api('/wants').then((wants) => { board({ wants }); if (c.mode() === 'wants') show(); }).catch(fail); }
    return true;
  }
  if (mode === 'away') {
    const r = c.away; setTitle('Trong lúc bạn vắng mặt');
    const when = (t) => new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
    para(`Từ ${when(r.since)} đến ${when(r.until)}, nhà bạn bị hái ké ${nf.format(r.total)} món.`);
    for (const x of r.items) el(`${art(itemSprite(x.id), '📦')}<div><b>${c.itemName(x.id)}</b><small>Mất ${nf.format(x.qty)}</small></div>`);
    para('Ai đã ghé qua', true);
    for (const t of r.thieves) { const row = el(`<span class="emo">🥷</span><div><b>${esc(t.name)}</b><small>${nf.format(t.qty)} món trong ${t.times} lần</small></div><div class="acts"></div>`); btn(acts(row), 'Sang trả đũa', () => c.visit(t.id)); }
    return true;
  }
  if (mode === 'stars') {
    setTitle('Sao và cột mốc');
    para(`Sao hiện có: ${nf.format(me.stars)}. Sao có từ giao đơn hàng và nhiệm vụ.`);
    for (const m of cat().starMilestones) {
      const claimed = !me.starNext || m.stars < me.starNext.stars, isNext = me.starNext && m.stars === me.starNext.stars;
      const r = el(`<span class="emo">⭐</span><div><b>${nf.format(m.stars)} sao</b> ${claimed ? '<span class="state-chip done">Đã nhận</span>' : ''}<small>${reward(m)}</small></div><div class="acts"></div>`);
      if (!claimed) btn(acts(r), 'Nhận', () => prodAct('/star-claim', {}, () => toast(`Đã nhận cột mốc ${m.stars} sao`)), !isNext || me.stars < m.stars);
    }
    return true;
  }
  if (mode === 'festival') {
    const f = me.festival; setTitle(f.name);
    para(`${f.emoji} Còn ${f.daysLeft} ngày. Làm đủ mục tiêu để nhận thưởng.`);
    for (const m of f.milestones) {
      const done = m.progress >= m.target;
      const r = el(`<span class="emo">${f.emoji}</span><div><b>${m.label}</b> ${m.claimed ? '<span class="state-chip done">Đã nhận</span>' : ''}<small>${m.progress}/${m.target} · ${reward(m)}</small></div><div class="acts"></div>`);
      if (!m.claimed) btn(acts(r), 'Nhận', () => prodAct('/fest-claim', { id: m.id }, () => toast('Đã nhận thưởng lễ hội')), !done);
    }
    return true;
  }
  if (mode === 'skills') {
    const s = me.skills, tree = cat().skillTree; setTitle('Kỹ năng');
    if (!s.unlocked) { para(`Kỹ năng mở ở cấp ${tree.unlockLevel}.`); return true; }
    para(`Điểm kỹ năng còn lại: ${s.points}. Mỗi kỹ năng tối đa ${s.maxRank} bậc.`);
    for (const b of tree.branches) {
      para(`${b.emoji} ${b.name}`, true);
      for (const n of b.nodes) {
        const rank = (s.learned && s.learned[n.id]) || 0;
        const r = el(`<span class="emo">${b.emoji}</span><div><b>${n.name}</b> <span class="state-chip">Bậc ${rank}/${s.maxRank}</span><small>${n.desc} · tốn ${n.cost} điểm</small></div><div class="acts"></div>`);
        btn(acts(r), 'Học', () => prodAct('/skill-learn', { id: n.id }, () => toast(`Đã học ${n.name}`)), rank >= s.maxRank || s.points < n.cost);
      }
    }
    const wait = s.nextRespecAt - serverNow();
    const r = el(`<span class="emo">🔄</span><div><b>Đặt lại kỹ năng</b><small>${tree.respecGems} kim cương${wait > 0 ? ` · chờ ${fmtDur(wait)}` : ''}</small></div><div class="acts"></div>`);
    btn(acts(r), 'Đặt lại', () => prodAct('/skill-respec', {}, () => toast('Đã đặt lại kỹ năng')), wait > 0 || me.gems < tree.respecGems);
    return true;
  }
  if (mode === 'luxury') {
    const lx = me.luxury, items = Object.values(cat().luxury); setTitle('Danh hiệu và trang trí');
    para(`Chỉ để khoe, không tăng sức mạnh. Danh hiệu và khung tên chọn một, trang trí hiện hết trong cảnh. Vàng: ${nf.format(me.gold)}.`);
    for (const kind of ['title', 'frame', 'decor', 'pet']) {
      const list = items.filter((x) => x.kind === kind); if (!list.length) continue;
      para({ title: 'Danh hiệu', frame: 'Khung tên', decor: 'Trang trí', pet: 'Thú cưng' }[kind], true);
      for (const x of list) {
        const owned = lx.owned.includes(x.id), worn = lx.title === x.id || lx.frame === x.id;
        const r = el(`${art(luxurySprite(x.id), x.emoji)}<div><b>${x.name}</b> ${worn ? '<span class="state-chip done">Đang dùng</span>' : ''}<small>${x.desc} · ${nf.format(x.price)} vàng</small></div><div class="acts"></div>`);
        if (!owned) btn(acts(r), 'Mua', () => prodAct('/luxury-buy', { item: x.id }, () => toast(`Đã mua ${x.name}`)), me.gold < x.price);
        else if (kind === 'title' || kind === 'frame') btn(acts(r), worn ? 'Bỏ' : 'Dùng', () => prodAct('/luxury-equip', { item: worn ? '' : x.id, kind }, () => toast(worn ? 'Đã bỏ' : `Đang dùng ${x.name}`)));
        else btn(acts(r), 'Đã có', () => {}, true);
      }
    }
    return true;
  }
  if (mode === 'lottery') {
    setTitle('Xổ số làng'); rows.innerHTML = '<div class="empty">Đang tải…</div>';
    api('/lottery').then((l) => {
      if (c.mode() !== 'lottery') return; rows.innerHTML = '';
      para(`Hũ hôm nay: ${nf.format(l.pot)} vàng · ${l.tickets} vé · ${l.players} người chơi. Vé ${nf.format(l.ticket)} vàng, tối đa ${l.maxPerDay} vé mỗi ngày. Ba người may mắn chia 70/20/10 khi chốt ngày.`);
      const box = document.createElement('div'); box.className = 'amounts';
      [1, 5, 10].forEach((q) => btn(box, `Mua ${q} vé`, () => prodAct('/lottery-buy', { qty: q }, () => toast(`Đã mua ${q} vé`)), me.gold < q * l.ticket));
      rows.appendChild(box);
      if (l.last) { para(`Kỳ trước (${l.last.day}): hũ ${nf.format(l.last.pot)} vàng`, true); l.last.winners.forEach((w, i) => el(`<span class="emo">${medal(i)}</span><div><b>${esc(w.name)}</b><small>+${nf.format(w.gold)} vàng</small></div>`)); }
    }).catch(fail);
    return true;
  }
  if (mode === 'collections') {
    setTitle('Bộ sưu tập'); para('Thu thập đủ các món trong bộ để nhận thưởng.');
    for (const col of me.collections) {
      const have = col.items.filter((i) => i.found).length, full = have === col.items.length;
      const r = el(`<span class="emo">${col.emoji || '📚'}</span><div><b>${col.name}</b> ${col.claimed ? '<span class="state-chip done">Đã nhận</span>' : ''}<small>${have}/${col.items.length} · ${reward(col)}</small></div><div class="acts"></div>`);
      if (!col.claimed) btn(acts(r), 'Nhận', () => prodAct('/collection-claim', { id: col.id }, () => toast(`Đã nhận bộ ${col.name}`)), !full);
    }
    return true;
  }
  if (mode === 'energy') {
    const e = me.energy; setTitle('Năng lượng và kim cương');
    para(`Năng lượng: ${e.current}/${e.max}${e.nextRegenMs ? ` · +1 sau ${fmtDur(e.nextRegenMs)}` : ''}. Kim cương: ${me.gems}.`);
    let r = el(`<span class="emo">⚡</span><div><b>+${e.buyAmount} năng lượng</b><small>${e.buyGems} kim cương</small></div><div class="acts"></div>`);
    btn(acts(r), 'Mua', () => prodAct('/buy-energy', {}, () => toast(`Đã mua ${e.buyAmount} năng lượng`)), me.gems < e.buyGems);
    para('Đổi vàng lấy kim cương', true);
    for (const p of cat().gemPacks) { r = el(`<span class="emo">💎</span><div><b>${p.gems} kim cương</b><small>${nf.format(p.gold)} vàng</small></div><div class="acts"></div>`); btn(acts(r), 'Đổi', () => prodAct('/buy-gems', { pack: p.id }, () => toast(`Đã đổi ${p.gems} kim cương`)), me.gold < p.gold); }
    return true;
  }
  if (mode === 'fish') {
    const fc = cat().fishing, pond = me.pond, farm = me.fishFarm; setTitle('Ao cá');
    if (me.level < fc.level) { para(`Ao cá mở ở cấp ${fc.level}.`); return true; }
    para(`Năng lượng: ${me.energy.current}/${me.energy.max}. Mỗi lần câu tốn ${fc.energyCost} năng lượng, được ${pond.fishPerCast} cá.`);
    let r = el(`<span class="emo">🎣</span><div><b>Câu cá</b><small>Ao cấp ${pond.level} · ${pond.fishPerCast} cá mỗi lần</small></div><div class="acts"></div>`);
    btn(acts(r), 'Câu', () => prodAct('/fish', {}, (x) => toast(`Câu được ${x.caught.map((id) => c.itemName(id)).join(', ')}`)), me.energy.current < fc.energyCost);
    if (pond.next) { r = el(`<span class="emo">⬆️</span><div><b>Nâng ao lên cấp ${pond.next.level}</b><small>${pond.next.fishPerCast} cá mỗi lần · ${nf.format(pond.next.gold)} vàng</small></div><div class="acts"></div>`); btn(acts(r), 'Nâng cấp', () => prodAct('/upgrade-pond', {}, () => toast('Đã nâng cấp ao')), me.gold < pond.next.gold); }
    para(`Nuôi thủy sản: ${farm.used}/${farm.capacity} chỗ`, true);
    for (const b of farm.batches) {
      const sp = cat().fishFarm[b.species], left = Math.max(0, b.readyAt - serverNow());
      r = el(`${art(itemSprite(sp.product), sp.emoji)}<div><b>${sp.name} ×${b.qty}</b> ${b.ready ? '<span class="state-chip done">Chín rồi</span>' : `<span class="state-chip run">Còn ${fmtDur(left)}</span>`}</div><div class="acts"></div>`);
      btn(acts(r), 'Thu hoạch', () => prodAct('/fish-harvest', { id: b.id }, () => toast(`Đã thu ${sp.name}`)), !b.ready);
    }
    for (const sp of Object.values(cat().fishFarm).sort((a, b) => a.level - b.level)) {
      const locked = sp.level > me.level;
      r = el(`${art(itemSprite(sp.product), sp.emoji)}<div><b>${sp.name}</b><small>${locked ? `Mở ở cấp ${sp.level}` : `${nf.format(sp.fry)} vàng mỗi con · ${fmtDur(sp.growMs)}`}</small></div><div class="acts"></div>`);
      btn(acts(r), 'Thả 1', () => prodAct('/fish-stock', { species: sp.id, qty: 1 }, () => toast(`Đã thả ${sp.name}`)), locked || me.gold < sp.fry || farm.used >= farm.capacity);
      btn(acts(r), 'Thả tối đa', () => prodAct('/fish-stock', { species: sp.id, qty: 'max' }, () => toast(`Đã thả đầy ${sp.name}`)), locked || me.gold < sp.fry || farm.used >= farm.capacity);
    }
    return true;
  }
  if (mode === 'trees') {
    setTitle('Trồng cây ăn quả');
    const taken = new Set(me.plots.filter((p) => p.crop).map((p) => p.idx)); let empty = -1;
    for (let i = 0; i < me.plotsCount; i += 1) if (!taken.has(i)) { empty = i; break; }
    para(empty < 0 ? 'Không còn ô trống để trồng cây.' : `Cây ăn quả cho trái nhiều lần. Cây sẽ trồng ở ô trống số ${empty + 1}.`);
    for (const t of Object.values(cat().trees).sort((a, b) => a.level - b.level)) {
      const locked = t.level > me.level;
      const r = el(`${art(itemSprite(t.id), t.emoji)}<div><b>${t.name}</b><small>${locked ? `Mở ở cấp ${t.level}` : `${nf.format(t.price)} vàng · lớn sau ${fmtDur(t.growMs)} · ${t.yield} quả mỗi mùa`}</small></div><div class="acts"></div>`);
      btn(acts(r), 'Trồng', () => prodAct('/plant-tree', { idx: empty, tree: t.id }, () => toast(`Đã trồng cây ${t.name}`)), locked || empty < 0 || me.gold < t.price);
    }
    const own = me.plots.filter((p) => p.tree); if (!own.length) return true;
    para('Cây đang trồng', true);
    for (const p of own) {
      const t = cat().trees[p.crop], sure = uproot === p.idx;
      const r = el(`${art(itemSprite(p.crop), t?.emoji)}<div><b>${t?.name} · ô ${p.idx + 1}</b><small>${sure ? `Nhổ là mất hẳn cây${p.fruits ? ` cùng ${p.fruits} quả` : ''}, không hoàn vàng.` : `${p.fruits || 0} quả trên cây`}</small></div><div class="acts"></div>`);
      if (!sure) { btn(acts(r), 'Nhổ cây', () => { uproot = p.idx; c.redraw(); }); continue; }
      const version = me.mutationVersion;
      btn(acts(r), 'Giữ cây', () => { uproot = null; c.redraw(); }); btn(acts(r), 'Nhổ hẳn', () => { uproot = null; prodAct('/remove-tree', { idx: p.idx, expectedVersion: version }, () => toast(`Đã nhổ cây ${t?.name}`)); });
    }
    return true;
  }
  if (mode === 'speed') {
    const step = cat().speedupStepMs; setTitle('Tăng tốc bằng kim cương');
    const gems = (ms) => Math.max(1, Math.ceil(ms / step));
    para(`Kim cương: ${me.gems}. Giá tính theo thời gian còn lại, server quyết định giá cuối cùng.`);
    let n = 0;
    for (const p of me.plots) if (p.crop && !p.ready) { n += 1; const ms = Math.max(0, p.readyAt - serverNow()); const r = el(`<span class="emo">🌱</span><div><b>Ô ${p.idx + 1}</b><small>Còn ${fmtDur(ms)} · khoảng ${gems(ms)} kim cương</small></div><div class="acts"></div>`); btn(acts(r), 'Tăng tốc', () => prodAct('/speedup', { target: 'plot', idx: p.idx }, () => toast('Đã tăng tốc')), me.gems < gems(ms)); }
    for (const [kind, jobs] of Object.entries(me.machines || {})) for (const j of Object.values(jobs)) if (!j.ready) { n += 1; const ms = Math.max(0, (j.currentReadyAt || j.readyAt) - serverNow()); const rec = cat().machines[kind]?.recipes[j.recipe]; const r = el(`<span class="emo">⚙️</span><div><b>${cat().machines[kind]?.name} · ${rec?.name || j.recipe}</b><small>Còn ${fmtDur(ms)} · khoảng ${gems(ms)} kim cương</small></div><div class="acts"></div>`); btn(acts(r), 'Tăng tốc', () => prodAct('/speedup', { target: 'machine', kind, recipe: j.recipe }, () => toast('Đã tăng tốc')), me.gems < gems(ms)); }
    if (!n) rows.innerHTML += '<div class="empty">Không có gì đang chờ.</div>';
    return true;
  }
  if (mode === 'dog') {
    const d = cat().dog, left = me.dog.until - serverNow(); setTitle('Chó canh vườn');
    para(`Chó canh vườn có cơ hội tóm người hái ké nhà bạn, người bị tóm nộp phạt. ${me.dog.active ? `Đang canh, còn ${fmtDur(left)}.` : 'Chưa thuê.'}`);
    for (const h of d.hoursOptions) { const r = el(`<span class="emo">🐕</span><div><b>Thuê ${h} giờ</b><small>${nf.format(d.pricePerHour * h)} vàng</small></div><div class="acts"></div>`); btn(acts(r), 'Thuê', () => prodAct('/dog-hire', { hours: h }, () => toast(`Đã thuê chó ${h} giờ`)), me.gold < d.pricePerHour * h); }
    return true;
  }
  return false;
}
