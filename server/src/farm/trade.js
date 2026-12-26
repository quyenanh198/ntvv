// Selling, buying, wanted ads and gold between farmers.
import { GOLD_MULT, GOODS, WANT_MARKUP, WANT_MAX_OPEN, WANT_MAX_QTY, itemInfo } from '../game.js';

export function tradeRoutes(api, {
  runJournaledMutation, getFarmer, invTake, saleQuote, grant, addSold, recordEconomySale, saleCategory,
  markFirstSale, bumpSaturation, bumpQuest, fresh, invAdd, db, logEvent, pushTo,
}) {
  // ---- Kho & cửa hàng ----
  api.post('/sell', async (request, reply) => {
    const { item, qty } = request.body ?? {};
    const info = itemInfo(item);
    const me = request.farmer;
    // Nút "Hết" có thể bán toàn bộ kho; số lượng vẫn phải là số nguyên dương.
    if (!info || !info.sell || !Number.isSafeInteger(qty) || qty < 1) {
      return reply.code(400).send({ error: 'bad_request' });
    }
    const n = qty;
    const sale = runJournaledMutation(request, 'sell', () => {
      const me = getFarmer.get(request.farmer.user_id);
      if (!invTake(me.user_id, item, n)) return { error: 'not_enough_items' };
      const quote = saleQuote(me, item);
      const pm = quote.marketMult;
      const gained = Math.round(quote.unitGold * n);
      grant(me.user_id, { gold: gained });
      addSold.run(gained, me.user_id);
      recordEconomySale('direct', saleCategory(item), n, gained);
      markFirstSale.run(Date.now(), me.user_id);
      bumpSaturation(item, info.sell * n * GOLD_MULT);
      bumpQuest(me.user_id, 'sell', n);
      return { gained, pm };
    });
    if (sale.error) return reply.code(sale.error === 'idempotency_conflict' ? 409 : 400).send({ error: sale.error });
    const { gained, pm } = sale.outcome;
    return { me: fresh(me.user_id), gained, priceMult: Math.round(pm * 100) / 100 };
  });

  api.post('/buy', async (request, reply) => {
    const { item, qty } = request.body ?? {};
    const info = GOODS[item];
    const me = request.farmer;
    if (!info || !info.buy || !Number.isSafeInteger(qty) || qty < 1 || qty > 999) {
      return reply.code(400).send({ error: 'bad_request' });
    }
    const n = qty;
    const purchase = runJournaledMutation(request, 'buy', () => {
      if (getFarmer.get(me.user_id).gold < info.buy * n) return { error: 'not_enough_gold' };
      grant(me.user_id, { gold: -info.buy * n });
      invAdd(me.user_id, item, n);
      return { bought: n };
    });
    if (purchase.error) return reply.code(purchase.error === 'idempotency_conflict' ? 409 : 400).send({ error: purchase.error });
    return { me: fresh(me.user_id) };
  });

  // ---- Thu mua từ bạn bè: đăng tin cần hàng, vàng ký quỹ lúc đăng ----
  const wantPrice = (item) => Math.round(itemInfo(item).sell * GOLD_MULT * WANT_MARKUP);
  function wantsView(meId) {
    const rows = db.prepare('SELECT w.*, f.name AS owner_name FROM wants w JOIN farmers f ON f.user_id = w.owner_id ORDER BY w.created_at DESC').all();
    const view = (w) => ({ id: w.id, ownerId: w.owner_id, ownerName: w.owner_name, item: w.item, qty: w.qty, filled: w.filled, price: w.price, createdAt: w.created_at });
    return { mine: rows.filter((w) => w.owner_id === meId).map(view), others: rows.filter((w) => w.owner_id !== meId).map(view) };
  }
  api.get('/wants', async (request) => wantsView(request.farmer.user_id));

  api.post('/want-create', async (request, reply) => {
    const { item, qty } = request.body ?? {};
    const me = request.farmer;
    const info = itemInfo(item);
    if (!info || !info.sell || !Number.isSafeInteger(qty) || qty < 1 || qty > WANT_MAX_QTY) {
      return reply.code(400).send({ error: 'bad_request' });
    }
    const n = qty;
    const price = wantPrice(item);
    const created = runJournaledMutation(request, 'want-create', () => {
      const open = db.prepare('SELECT COUNT(*) c FROM wants WHERE owner_id = ?').get(me.user_id).c;
      if (open >= WANT_MAX_OPEN) return { error: 'too_many_wants' };
      if (getFarmer.get(me.user_id).gold < price * n) return { error: 'not_enough_gold' };
      grant(me.user_id, { gold: -price * n });
      const row = db.prepare('INSERT INTO wants (owner_id, item, qty, filled, price, created_at) VALUES (?, ?, ?, 0, ?, ?)').run(me.user_id, item, n, price, Date.now());
      return { wantId: Number(row.lastInsertRowid) };
    });
    if (created.error) return reply.code(created.error === 'idempotency_conflict' ? 409 : 400).send({ error: created.error });
    if (!created.replay) {
      logEvent(`🤝 ${me.name} cần mua ${n} ${info.name} ${info.emoji} — trả ${price.toLocaleString('vi')} vàng/cái`);
      const others = db.prepare('SELECT user_id FROM farmers WHERE user_id != ?').all(me.user_id).map((r) => r.user_id);
      pushTo(others, 'Ăn trộm dzui dzẻ 😋', `🤝 ${me.name} cần mua ${n} ${info.name} ${info.emoji} — trả ${price.toLocaleString('vi')} vàng/cái (130% giá chợ). Có hàng thì vào Thu mua bán ngay!`);
    }
    return { me: fresh(me.user_id), wants: wantsView(me.user_id) };
  });

  api.post('/want-cancel', async (request, reply) => {
    const me = request.farmer;
    const id = request.body?.id;
    if (!Number.isSafeInteger(id) || id < 1) return reply.code(400).send({ error: 'bad_request' });
    const cancelled = runJournaledMutation(request, 'want-cancel', () => {
      const w = db.prepare('SELECT * FROM wants WHERE id = ? AND owner_id = ?').get(id, me.user_id);
      if (!w) return { error: 'no_want' };
      const refund = (w.qty - w.filled) * w.price;
      grant(me.user_id, { gold: refund });
      db.prepare('DELETE FROM wants WHERE id = ?').run(w.id);
      return { refund };
    });
    if (cancelled.error) return reply.code(cancelled.error === 'idempotency_conflict' ? 409 : 400).send({ error: cancelled.error });
    return { me: fresh(me.user_id), wants: wantsView(me.user_id), refund: cancelled.outcome.refund };
  });

  api.post('/want-fill', async (request, reply) => {
    const { id, qty } = request.body ?? {};
    const me = request.farmer;
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(qty) || qty < 1) {
      return reply.code(400).send({ error: 'bad_request' });
    }
    const fill = runJournaledMutation(request, 'want-fill', () => {
      const w = db.prepare('SELECT * FROM wants WHERE id = ?').get(id);
      if (!w) return { error: 'no_want' };
      if (w.owner_id === me.user_id) return { error: 'own_want' };
      const remaining = w.qty - w.filled;
      const n = Math.min(remaining, qty);
      if (!invTake(me.user_id, w.item, n)) return { error: 'not_enough_items' };
      invAdd(w.owner_id, w.item, n);
      grant(me.user_id, { gold: w.price * n });
      addSold.run(w.price * n, me.user_id);
      if (w.filled + n >= w.qty) db.prepare('DELETE FROM wants WHERE id = ?').run(w.id);
      else db.prepare('UPDATE wants SET filled = filled + ? WHERE id = ?').run(n, w.id);
      bumpQuest(me.user_id, 'sell', n);
      return { gained: w.price * n, sold: n, ownerId: w.owner_id, item: w.item, completed: w.filled + n >= w.qty };
    });
    if (fill.error) return reply.code(fill.error === 'idempotency_conflict' ? 409 : 400).send({ error: fill.error });
    const { gained, sold, ownerId, item, completed } = fill.outcome;
    if (!fill.replay) {
      const info = itemInfo(item);
      const owner = getFarmer.get(ownerId);
      logEvent(`🤝 ${me.name} bán ${sold} ${info.name} ${info.emoji} cho ${owner?.name || '?'} — ${gained.toLocaleString('vi')} vàng`);
      pushTo([ownerId], 'Ăn trộm dzui dzẻ 😋', `🤝 ${me.name} vừa bán cho bạn ${sold} ${info.name} ${info.emoji}${completed ? ' — đủ hàng rồi!' : ''}`);
    }
    return { me: fresh(me.user_id), wants: wantsView(me.user_id), gained, sold };
  });

  // ---- Cho tiền / xin tiền giữa người chơi (chuyển vàng, không tạo vàng mới) ----
  const GOLD_ASK_MAX_OPEN = 5;
  const parseAmount = (v) => { const n = v; return Number.isSafeInteger(n) && n >= 1 && n <= 1_000_000_000 ? n : 0; };
  api.post('/gold-give', async (request, reply) => {
    const { toId, amount } = request.body ?? {};
    const me = request.farmer;
    const n = parseAmount(amount);
    const to = getFarmer.get(toId);
    if (!to || to.user_id === me.user_id) return reply.code(400).send({ error: 'no_farm' });
    if (!n) return reply.code(400).send({ error: 'bad_amount' });
    const transfer = runJournaledMutation(request, 'gold-give', () => {
      if (getFarmer.get(me.user_id).gold < n) return { error: 'not_enough_gold' };
      grant(me.user_id, { gold: -n });
      grant(to.user_id, { gold: n });
      return { given: n };
    });
    if (transfer.error) return reply.code(transfer.error === 'idempotency_conflict' ? 409 : 400).send({ error: transfer.error });
    if (!transfer.replay) {
      logEvent(`💝 ${me.name} tặng ${to.name} ${n.toLocaleString('vi')} vàng`);
      pushTo([to.user_id], 'Ăn trộm dzui dzẻ 😋', `💝 ${me.name} vừa tặng bạn ${n.toLocaleString('vi')} vàng!`);
    }
    return { me: fresh(me.user_id), given: n };
  });
  api.post('/gold-ask', async (request, reply) => {
    const { toId, amount, note } = request.body ?? {};
    const me = request.farmer;
    const n = parseAmount(amount);
    if (!n) return reply.code(400).send({ error: 'bad_amount' });
    const ask = runJournaledMutation(request, 'gold-ask', () => {
      const to = getFarmer.get(toId);
      if (!to || to.user_id === me.user_id) return { error: 'no_farm' };
      const open = db.prepare("SELECT COUNT(*) n FROM gold_requests WHERE from_id = ? AND status = 'open'").get(me.user_id).n;
      if (open >= GOLD_ASK_MAX_OPEN) return { error: 'too_many_requests' };
      const text = String(note || '').slice(0, 80);
      const inserted = db.prepare('INSERT INTO gold_requests (from_id, to_id, amount, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(me.user_id, to.user_id, n, text, 'open', Date.now());
      return { asked: n, requestId: Number(inserted.lastInsertRowid), toId: to.user_id, note: text };
    });
    if (ask.error) return reply.code(ask.error === 'idempotency_conflict' ? 409 : 400).send({ error: ask.error });
    if (!ask.replay) pushTo([ask.outcome.toId], 'Ăn trộm dzui dzẻ 😋', `🙏 ${me.name} xin bạn ${n.toLocaleString('vi')} vàng${ask.outcome.note ? `: “${ask.outcome.note}”` : ''} — vào Xin/Cho để trả lời.`);
    return { me: fresh(me.user_id), asked: ask.outcome.asked };
  });
  function goldRequestsView(meId) {
    const q = (sql, ...a) => db.prepare(sql).all(...a).map((r) => ({ id: r.id, fromId: r.from_id, fromName: r.from_name, toId: r.to_id, toName: r.to_name, amount: r.amount, note: r.note, status: r.status, createdAt: r.created_at, resolvedAt: r.resolved_at }));
    const base = 'SELECT g.*, f.name AS from_name, t.name AS to_name FROM gold_requests g JOIN farmers f ON f.user_id = g.from_id JOIN farmers t ON t.user_id = g.to_id';
    return {
      incoming: q(`${base} WHERE g.to_id = ? AND g.status = 'open' ORDER BY g.created_at DESC`, meId),
      outgoing: q(`${base} WHERE g.from_id = ? ORDER BY g.created_at DESC LIMIT 20`, meId),
    };
  }
  api.get('/gold-requests', async (request) => goldRequestsView(request.farmer.user_id));
  api.post('/gold-request-act', async (request, reply) => {
    const { id, action } = request.body ?? {};
    const me = request.farmer;
    const act = runJournaledMutation(request, 'gold-request-act', () => {
      const row = db.prepare('SELECT * FROM gold_requests WHERE id = ?').get(id);
      if (!row || row.status !== 'open') return { error: 'request_closed' };
      const now = Date.now();
      if (action === 'cancel') {
        if (row.from_id !== me.user_id) return { error: 'forbidden' };
        db.prepare("UPDATE gold_requests SET status = 'cancelled', resolved_at = ? WHERE id = ?").run(now, row.id);
      } else if (action === 'decline') {
        if (row.to_id !== me.user_id) return { error: 'forbidden' };
        db.prepare("UPDATE gold_requests SET status = 'declined', resolved_at = ? WHERE id = ?").run(now, row.id);
      } else if (action === 'pay') {
        if (row.to_id !== me.user_id) return { error: 'forbidden' };
        if (getFarmer.get(me.user_id).gold < row.amount) return { error: 'not_enough_gold' };
        grant(me.user_id, { gold: -row.amount });
        grant(row.from_id, { gold: row.amount });
        db.prepare("UPDATE gold_requests SET status = 'paid', resolved_at = ? WHERE id = ?").run(now, row.id);
      } else return { error: 'bad_request' };
      return { action, fromId: row.from_id, amount: row.amount, askerName: getFarmer.get(row.from_id)?.name || '?' };
    });
    if (act.error) return reply.code(act.error === 'idempotency_conflict' ? 409 : act.error === 'forbidden' ? 403 : 400).send({ error: act.error });
    if (!act.replay && act.outcome.action === 'decline') pushTo([act.outcome.fromId], 'Ăn trộm dzui dzẻ 😋', `🙅 ${me.name} chưa cho được ${act.outcome.amount.toLocaleString('vi')} vàng bạn xin.`);
    if (!act.replay && act.outcome.action === 'pay') {
      logEvent(`💝 ${me.name} cho ${act.outcome.askerName} ${act.outcome.amount.toLocaleString('vi')} vàng theo lời xin`);
      pushTo([act.outcome.fromId], 'Ăn trộm dzui dzẻ 😋', `💝 ${me.name} đã cho bạn ${act.outcome.amount.toLocaleString('vi')} vàng như bạn xin!`);
    }
    return { me: fresh(me.user_id), requests: goldRequestsView(me.user_id) };
  });
}
