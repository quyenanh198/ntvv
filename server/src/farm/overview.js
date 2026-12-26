// The farmer's own state, the village boards and avatars.
import { createHash } from 'node:crypto';
import { GOLD_MULT, LUXURY, THIEF_REWARDS, levelFor, thiefDayKey, thiefEconomyMult } from '../game.js';

const ME_CACHE_MAX = 300;

export function overviewRoutes(api, {
  ensureOrders, settleThiefBoard, recentEvents, chatFetch, getFarmer, fresh, activeVisitors, catalog, db, BOOT_VERSION,
  invQty, thiefRows, villageGold, inventoryValue, invAll, runJournaledMutation,
}) {
  const familyCache = new Map(); // danh sách thành viên từ Chat, 60 giây mỗi phiên
  const FAMILY_TTL_MS = 60_000;

  api.get('/state', async (request) => {
    ensureOrders(request.farmer);
    settleThiefBoard();
    let others = [];
    const famKey = createHash('sha256').update(request.headers.cookie || String(request.chatUser.id)).digest('base64url');
    const famHit = familyCache.get(famKey);
    if (famHit && famHit.until > Date.now()) others = famHit.others;
    else {
      try {
        const res = await chatFetch('/api/users', { headers: { cookie: request.headers.cookie } });
        if (res.ok) {
          others = await res.json();
          if (familyCache.size >= ME_CACHE_MAX) familyCache.delete(familyCache.keys().next().value);
          familyCache.set(famKey, { others, until: Date.now() + FAMILY_TTL_MS });
        }
      } catch (err) {
        request.log.warn({ err }, 'chat /api/users unreachable');
      }
    }
    const family = [
      { id: request.chatUser.id, name: request.farmer.name, avatar_at: request.chatUser.avatar_at, me: true },
      ...others.map((u) => ({ id: u.id, name: u.display_name || u.username, avatar_at: u.avatar_at, me: false })),
    ].map((u) => {
      const f = getFarmer.get(u.id);
      return { ...u, level: f ? levelFor(f.xp) : null, title: (f && LUXURY[f.title_id]?.name) || null, frame: (f && LUXURY[f.frame_id] && f.frame_id) || null };
    });
    return {
      me: fresh(request.farmer.user_id),
      visitors: activeVisitors(request.farmer.user_id),
      family,
      ...(request.query.slim ? {} : { config: catalog.config }),
      catalogVersion: catalog.version,
      events: recentEvents(),
      // Phiên bản server lúc boot: client so với ?v= của app.js đang chạy,
      // lệch là tự tải lại (tránh tab mở sẵn chạy client cũ với server mới).
      boot: BOOT_VERSION,
      // Tin thu mua của người khác mà mình có hàng để bán → chấm đỏ nút Thu mua.
      wants: (() => {
        const rows = db.prepare('SELECT item, qty, filled FROM wants WHERE owner_id != ?').all(request.farmer.user_id);
        return { open: rows.length, canFill: rows.length ? db.transaction(() => rows.filter((w) => invQty(request.farmer.user_id, w.item) > 0).length)() : 0 };
      })(),
    };
  });

  api.get('/thief-board', async (request) => {
    settleThiefBoard();
    const yday = thiefDayKey(Date.now() - 24 * 60 * 60 * 1000);
    const row = db.prepare('SELECT winners_json FROM thief_awards WHERE day = ?').get(yday);
    const mine = db.prepare('SELECT count FROM theft_days WHERE owner_id = ? AND day = ?').get(request.farmer.user_id, thiefDayKey());
    return {
      today: thiefRows(thiefDayKey(), 10),
      myCount: mine ? mine.count : 0,
      yesterday: { day: yday.replace(/^la-/, ''), winners: row ? JSON.parse(row.winners_json) : [] },
      rewards: THIEF_REWARDS.map((r) => ({ gems: r.gems, gold: r.gold * GOLD_MULT * thiefEconomyMult(villageGold()) })),
      economy: { villageGold: villageGold(), mult: thiefEconomyMult(villageGold()) },
    };
  });

  api.get('/leaderboard', async () => {
    const worth = db.transaction((f) => (f.gold || 0) + inventoryValue(invAll(f.id)));
    return db.prepare('SELECT user_id AS id, name, gold, xp, stars, title_id, frame_id FROM farmers ORDER BY xp DESC, stars DESC LIMIT 20')
      .all()
      .map((f, i) => ({ ...f, level: levelFor(f.xp), rank: i + 1, title: LUXURY[f.title_id]?.name || null, frame: (LUXURY[f.frame_id] && f.frame_id) || null, netWorth: worth(f) }));
  });

  api.post('/away-ack', async (request, reply) => {
    const acknowledged = runJournaledMutation(request, 'away-ack', () => {
      db.prepare('UPDATE farmers SET away_report_json = NULL WHERE user_id = ?').run(request.farmer.user_id);
      return { acknowledged: true };
    });
    if (acknowledged.error) return reply.code(acknowledged.error === 'idempotency_conflict' ? 409 : 400).send({ error: acknowledged.error });
    return { me: fresh(request.farmer.user_id) };
  });

  // Avatar từ Chat
  api.get('/avatar/:id', async (request, reply) => {
    const uid = Number(request.params.id);
    if (!Number.isInteger(uid)) return reply.code(400).send({ error: 'invalid_id' });
    let res;
    try {
      res = await chatFetch(`/api/users/${uid}/avatar`, { headers: { cookie: request.headers.cookie } });
    } catch (err) {
      request.log.warn({ err, uid }, 'chat avatar unreachable');
      return reply.code(502).send({ error: 'chat_unavailable' });
    }
    if (!res.ok) return reply.code(res.status).send();
    reply.header('content-type', res.headers.get('content-type') || 'application/octet-stream');
    reply.header('cache-control', 'private, max-age=86400');
    return reply.send(Buffer.from(await res.arrayBuffer()));
  });
}
