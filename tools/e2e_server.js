/* ============================================================
   E2E 검증 전용 서버 래퍼 (테스트에서만 사용 · 배포 server.js 는 그대로)
   - 실제 server.js 를 그대로 띄우고(같은 PORT), 결정적 시나리오 검증을 위해
     로컬 제어 포트(PORT+1, 127.0.0.1)에 /patch · /room 만 추가한다.
   - /patch 는 진행 중인 방의 판 상태(손패·바닥·더미·먹은 패 등)를 바꾸고
     양쪽 클라이언트에 redact 된 스냅샷(sync)만 밀어준다 — 패 비공개 유지.
   ============================================================ */
'use strict';
const http = require('http');
const srv = require('../server');
const engine = require('../engine');
const { rooms } = srv;

const PORT = Number(process.env.PORT || 3000);
const CTRL_PORT = Number(process.env.E2E_CTRL_PORT || (PORT + 1));

function playingRoom(code) {
  if (code) { const r = rooms.get(String(code)); if (r && r.status === 'playing' && r.g) return r; }
  for (const r of rooms.values()) if (r.status === 'playing' && r.g) return r;
  return null;
}
function readBody(req) {
  return new Promise(res => {
    let s = '';
    req.on('data', d => { s += d; if (s.length > 200000) req.destroy(); });
    req.on('end', () => { try { res(JSON.parse(s || '{}')); } catch (e) { res(null); } });
    req.on('error', () => res(null));
  });
}
function pushSync(room) {
  for (const p of room.players) {
    if (!p.ws || p.ws.readyState !== 1) continue;
    const snap = engine.snapshotFor(room, p.seat);
    p.ws.send(JSON.stringify({ type: 'update', events: [{ t: 'sync', snap }], state: snap, pending: engine.pendingFor(room, p.seat) }));
  }
}
function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/patch') {
    const body = await readBody(req);
    const room = body && playingRoom(body.code);
    if (!room) return sendJson(res, 404, { ok: false, error: 'no playing room' });
    const g = room.g;
    const patch = (body && body.patch) || {};
    for (const k of ['hands', 'floor', 'deck', 'eaten', 'goCount', 'lastGoScore', 'mult', 'kukjinPi', 'beokkBy', 'drawn', 'threat']) {
      if (Object.prototype.hasOwnProperty.call(patch, k)) g[k] = JSON.parse(JSON.stringify(patch[k]));
    }
    if (patch.turn !== undefined) g.turn = patch.turn;
    if (patch.roundOver !== undefined) g.roundOver = patch.roundOver;
    pushSync(room);
    return sendJson(res, 200, {
      ok: true, code: room.code, roundOver: g.roundOver, turn: g.turn,
      pending: g.pending ? { type: g.pending.type, seat: g.pending.seat } : null
    });
  }
  if (req.method === 'GET' && req.url.startsWith('/room')) {
    const u = new URL(req.url, 'http://x');
    const room = playingRoom(u.searchParams.get('code'));
    if (!room) return sendJson(res, 404, { ok: false });
    const g = room.g;
    return sendJson(res, 200, {
      ok: true, code: room.code, roundOver: g.roundOver, turn: g.turn, round: g.round,
      pending: g.pending ? Object.assign({}, g.pending) : null,
      hands: g.hands, floor: g.floor, deck: g.deck, eaten: g.eaten, beokkBy: g.beokkBy, goCount: g.goCount
    });
  }
  sendJson(res, 404, { ok: false });
}).listen(CTRL_PORT, '127.0.0.1', () => {
  console.log('[e2e_server] control on http://127.0.0.1:' + CTRL_PORT);
});
