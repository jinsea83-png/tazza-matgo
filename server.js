/* ============================================================
   타짜의 한판 (19+) 2단계 — 1:1 실시간 웹 멀티플레이 서버
   Node.js + express + ws · GitHub + Render 배포용 (외부 CDN 0)
   - 정적 파일: public/ (화투패 WebP 48장·음성·1단계 UI 그대로)
   - WebSocket /ws: 방 생성·입장·대기실·서버 권한형 대국
   - 패 비공개: 각 플레이어에게 자기 손패(myHand)만, 상대는 장수(oppHandCount)만 전송
   ============================================================ */
'use strict';

const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const engine = require('./engine');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

/* ---------------- 방 저장소 (메모리) ---------------- */
const rooms = new Map();      // code -> room
const sockets = new Map();    // ws -> { code, token }

function randToken() { return crypto.randomBytes(16).toString('hex'); }
function code4() {
  for (let i = 0; i < 500; i++) {
    const c = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(c)) return c;
  }
  throw new Error('no free room code');
}
function cleanName(s, dflt) {
  const v = String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
  return v || dflt;
}
function charName(id) { const c = engine.CHARS.find(x => x.id === id); return c ? c.name : id; }
function validChar(c) { return engine.CHARS.some(x => x.id === c); }
function validAnte(a) { return engine.ANTE_PRESETS.some(x => x.money === a); }

function roomPublic(room) {
  return {
    code: room.code, ante: room.ante, pointValue: room.pointValue, allowItems: room.allowItems, status: room.status,
    round: room.g ? room.g.round : 0, hostSeat: 0,
    players: room.players.map(p => ({ seat: p.seat, name: p.name, char: p.char, connected: !!p.connected, ready: !!p.ready }))
  };
}
function roomInfo(room) {
  if (!room) return { ok: false, exists: false };
  const h = room.players[0];
  return {
    ok: true, exists: true, code: room.code, ante: room.ante, pointValue: room.pointValue, allowItems: room.allowItems,
    status: room.status, guestJoined: room.players.length > 1, host: { name: h.name, char: h.char }, hostConnected: !!h.connected
  };
}

function send(ws, obj) {
  if (!ws || ws.readyState !== 1) return;
  try { ws.send(JSON.stringify(obj)); } catch (e) { /* ignore */ }
}
function playerOf(room, seat) { return room.players.find(p => p.seat === seat); }
function peerOf(room, player) { return room.players.find(p => p !== player); }
function broadcastRoom(room) {
  for (const p of room.players) {
    // you.token은 각자 본인 소켓에만 내려보낸다(재접속 복구용 · 상대에게는 절대 전달하지 않음)
    send(p.ws, { type: 'room', room: roomPublic(room), you: { seat: p.seat, name: p.name, char: p.char, token: p.token } });
  }
}

/* 이벤트 배치를 받는 사람별로 비밀을 지워 전송한다 */
function flushUpdate(room) {
  const g = room.g; if (!g) return;
  const evs = engine.takeEvents(room);
  for (const p of room.players) {
    if (!p.ws || p.ws.readyState !== 1) continue;
    const out = evs.map(e => {
      const o = Object.assign({}, e);
      if (o.snap) o.snap = engine.redact(o.snap, p.seat);
      return o;
    });
    const state = engine.snapshotFor(room, p.seat);
    send(p.ws, { type: 'update', events: out, state, pending: engine.pendingFor(room, p.seat) });
  }
}
function sendState(ws, room, seat) {
  send(ws, { type: 'update', events: [], state: engine.snapshotFor(room, seat), pending: engine.pendingFor(room, seat) });
}

/* ---------------- WebSocket ---------------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

function bind(ws, room, player) {
  if (player.ws && player.ws !== ws) { const old = player.ws; try { old._replaced = true; old.close(4001, 'replaced'); } catch (e) { } }
  player.ws = ws; player.connected = true;
  player.lastSeen = Date.now();
  room.updatedAt = Date.now();
  ws._bind = { code: room.code, token: player.token };
  sockets.set(ws, ws._bind);
}

function handleMessage(ws, msg) {
  if (!msg || typeof msg !== 'object') return;
  const type = msg.type;
  const b = ws._bind;
  const room = b ? rooms.get(b.code) : null;
  const me = room ? room.players.find(p => p.token === b.token) : null;

  switch (type) {
    /* ---- 대기실 정보 조회 (입장 코드 / 초대 링크) ---- */
    case 'peekRoom': {
      const code = String(msg.code || '').replace(/\D/g, '').slice(0, 4);
      send(ws, Object.assign({ type: 'roomInfo', code }, roomInfo(rooms.get(code))));
      return;
    }

    /* ---- 방 만들기 (방장 = seat 0) ---- */
    case 'createRoom': {
      if (room && me) handleLeave(ws, room, me, true);
      const char = validChar(msg.char) ? msg.char : 'tiger';
      const ante = validAnte(+msg.ante) ? +msg.ante : 5000;
      const r = {
        code: code4(), createdAt: Date.now(), updatedAt: Date.now(), status: 'waiting',
        ante, startMoney: ante, pointValue: engine.antePoint(ante), allowItems: msg.allowItems !== false,
        players: [], g: null
      };
      const host = {
        token: randToken(), name: cleanName(msg.name, '플레이어 1'), char, seat: 0, ws: null, connected: true, ready: false,
        money: ante, free: null
      };
      r.players.push(host); rooms.set(r.code, r); bind(ws, r, host);
      send(ws, { type: 'room', room: roomPublic(r), you: { seat: 0, token: host.token, name: host.name, char: host.char }, created: true });
      return;
    }

    /* ---- 방 입장 (초대 링크 ?room=XXXX / 코드 입력) ---- */
    case 'joinRoom': {
      const code = String(msg.code || '').replace(/\D/g, '').slice(0, 4);
      const r = rooms.get(code);
      if (!r) { send(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: '입장 코드 ' + code + '인 방을 찾을 수 없어요' }); return; }
      // 같은 token으로 재입장(새로고침 등)
      const again = msg.token ? r.players.find(p => p.token === msg.token) : null;
      if (again) {
        bind(ws, r, again);
        const peer = peerOf(r, again);
        if (peer) send(peer.ws, { type: 'peer', connected: true, name: again.name });
        if (r.status === 'waiting') send(ws, { type: 'room', room: roomPublic(r), you: { seat: again.seat, token: again.token, name: again.name, char: again.char } });
        else sendState(ws, r, again.seat);
        return;
      }
      if (r.players.length >= 2) { send(ws, { type: 'error', code: 'ROOM_FULL', message: '방이 이미 가득 찼어요' }); return; }
      if (r.status !== 'waiting') { send(ws, { type: 'error', code: 'IN_PROGRESS', message: '이미 대전이 시작된 방이에요' }); return; }
      const host = r.players[0];
      const char = validChar(msg.char) ? msg.char : null;
      if (!char) { send(ws, { type: 'error', code: 'BAD_CHAR', message: '캐릭터를 선택해 주세요' }); return; }
      if (char === host.char) {
        send(ws, { type: 'error', code: 'CHAR_TAKEN', message: host.name + ' 님이 선택한 캐릭터(' + charName(host.char) + ')는 고를 수 없어요' });
        return;
      }
      const guest = {
        token: randToken(), name: cleanName(msg.name, '플레이어 2'), char, seat: 1, ws: null, connected: true, ready: false,
        money: r.startMoney, free: null
      };
      r.players.push(guest); bind(ws, r, guest);
      broadcastRoom(r);
      return;
    }

    /* ---- 대기실: 닉네임·캐릭터 변경 / 방 설정(방장) ---- */
    case 'roomUpdate': {
      if (!room || !me || room.status !== 'waiting') return;
      if (msg.name !== undefined) me.name = cleanName(msg.name, me.seat === 0 ? '플레이어 1' : '플레이어 2');
      if (msg.char !== undefined) {
        if (!validChar(msg.char)) { send(ws, { type: 'error', message: '없는 캐릭터예요' }); return; }
        const other = peerOf(room, me);
        if (other && other.char === msg.char) { send(ws, { type: 'error', code: 'CHAR_TAKEN', message: other.name + ' 님이 이미 선택한 캐릭터예요' }); return; }
        me.char = msg.char;
      }
      if (me.seat === 0) {
        if (msg.ante !== undefined && validAnte(+msg.ante)) {
          room.ante = +msg.ante; room.startMoney = room.ante; room.pointValue = engine.antePoint(room.ante);
          room.players.forEach(p => { p.money = room.startMoney; });
        }
        if (typeof msg.allowItems === 'boolean') room.allowItems = msg.allowItems;
      }
      room.updatedAt = Date.now();
      broadcastRoom(room);
      return;
    }

    /* ---- 대기실: 준비 ---- */
    case 'ready': {
      if (!room || !me || room.status !== 'waiting') return;
      me.ready = msg.value === undefined ? !me.ready : !!msg.value;
      room.updatedAt = Date.now();
      broadcastRoom(room);
      return;
    }

    /* ---- 대기실: 게임 시작(방장) ---- */
    case 'start': {
      if (!room || !me || room.status !== 'waiting') return;
      if (me.seat !== 0) { send(ws, { type: 'error', message: '방장만 시작할 수 있어요' }); return; }
      if (room.players.length < 2) { send(ws, { type: 'error', message: '상대방이 입장하기를 기다리는 중이에요' }); return; }
      const guest = playerOf(room, 1);
      if (!guest.connected) { send(ws, { type: 'error', message: '상대방 연결을 기다리는 중이에요' }); return; }
      if (!guest.ready) { send(ws, { type: 'error', code: 'NOT_READY', message: '상대방이 준비를 누르면 시작할 수 있어요' }); return; }
      room.updatedAt = Date.now();
      engine.startGame(room);
      flushUpdate(room);   // 첫 update(deal…) → 양쪽 클라이언트가 대국 화면으로 전환
      return;
    }

    /* ---- 재접속 (새로고침·일시 끊김) ---- */
    case 'rejoin': {
      const code = String(msg.code || '').replace(/\D/g, '').slice(0, 4);
      const r = rooms.get(code);
      const p = r && msg.token ? r.players.find(x => x.token === msg.token) : null;
      if (!r || !p) { send(ws, { type: 'rejoinFail', code: msg.code || '' }); return; }
      bind(ws, r, p);
      const peer = peerOf(r, p);
      if (peer) send(peer.ws, { type: 'peer', connected: true, name: p.name });
      if (r.status === 'waiting') {
        send(ws, { type: 'room', room: roomPublic(r), you: { seat: p.seat, token: p.token, name: p.name, char: p.char }, rejoined: true });
      } else {
        const seat = p.seat;
        send(ws, {
          type: 'update', resync: true,
          events: [{ t: 'sync', snap: engine.snapshotFor(r, seat) }],
          state: engine.snapshotFor(r, seat), pending: engine.pendingFor(r, seat)
        });
      }
      return;
    }

    /* ---- 대국 액션 ---- */
    case 'action': {
      if (!room || !me) { send(ws, { type: 'error', message: '방에 입장해 있지 않아요' }); return; }
      const res = engine.handleAction(room, me.seat, msg.action);
      if (res.peek) {
        send(ws, { type: 'peek', key: res.peek.key, left: res.peek.left, used: res.peek.used });
        return;
      }
      if (!res.ok) {
        send(ws, { type: 'error', message: res.error || '요청을 처리할 수 없어요' });
        if (room.status === 'playing' && room.g) sendState(ws, room, me.seat);
        return;
      }
      room.updatedAt = Date.now();
      if (res.noop) { sendState(ws, room, me.seat); return; }
      flushUpdate(room);
      return;
    }

    /* ---- 방 나가기 ---- */
    case 'leave': {
      if (room && me) handleLeave(ws, room, me, false);
      else send(ws, { type: 'left' });
      return;
    }
    default:
      return;
  }
}

/* 아주 단순한 도배 방지 (초당 30개 초과 무시) */
function chatGuard(ws) {
  const now = Date.now();
  if (!ws._rate) ws._rate = { t: now, n: 0 };
  if (now - ws._rate.t > 1000) { ws._rate.t = now; ws._rate.n = 0; }
  ws._rate.n++;
  return ws._rate.n <= 30;
}

function handleLeave(ws, room, player, silent) {
  const idx = room.players.indexOf(player);
  if (idx >= 0) room.players.splice(idx, 1);
  player.ws = null; player.connected = false;
  if (ws) { ws._bind = null; sockets.delete(ws); }
  if (!silent) send(ws, { type: 'left' });
  if (room.players.length === 0) { rooms.delete(room.code); return; }
  room.updatedAt = Date.now();
  if (room.status === 'playing') {
    const rem = room.players[0];
    send(rem.ws, { type: 'opponentLeft', message: player.name + ' 님이 방을 나갔어요' });
    rooms.delete(room.code);
    return;
  }
  // 대기실: 남은 사람이 방장이 된다
  const rem = room.players[0];
  rem.seat = 0; rem.ready = false;
  broadcastRoom(room);
}

function onClose(ws) {
  const b = ws._bind;
  if (!b) return;
  sockets.delete(ws);
  const room = rooms.get(b.code); if (!room) return;
  const p = room.players.find(x => x.token === b.token);
  if (!p || p.ws !== ws) return;
  p.ws = null; p.connected = false; p.lastSeen = Date.now();
  room.updatedAt = Date.now();
  const peer = peerOf(room, p);
  if (peer) send(peer.ws, { type: 'peer', connected: false, name: p.name });
  if (room.status === 'waiting' && p.seat === 0) {
    // 방장이 대기실에서 끊김 → 게스트에게 알림 (10분 유예 후 정리는 아래 청소 타이머)
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws._rate = { t: Date.now(), n: 0 };
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    let msg; try { msg = JSON.parse(data.toString()); } catch (e) { return; }
    if (!chatGuard(ws)) return;
    try { handleMessage(ws, msg); } catch (e) { console.error('[ws] handler error', e); }
  });
  ws.on('close', () => onClose(ws));
  ws.on('error', () => { });
});

/* ---------------- 주기 작업: 핑/퐁 · 국진 대기 자동 해제 · 방 청소 ---------------- */
const SWEEP_MS = 2000;
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.status === 'playing' && room.g) {
      if (engine.tick(room, now)) flushUpdate(room);
    }
    const anyConnected = room.players.some(p => p.connected);
    const idle = now - room.updatedAt;
    // 대기실: 30분 이상 아무도 연결 없음 → 삭제 / 대국 중: 2시간 이상 전원 끊김 → 삭제
    if (!anyConnected && ((room.status === 'waiting' && idle > 30 * 60 * 1000) || idle > 2 * 60 * 60 * 1000)) {
      rooms.delete(room.code);
    }
  }
}, SWEEP_MS);

setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) { try { ws.terminate(); } catch (e) { } return; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) { }
  });
}, 30000);

/* ---------------- HTTP ---------------- */
app.get('/api/health', (req, res) => { res.json({ ok: true }); });
app.get('/api/room/:code', (req, res) => {
  const code = String(req.params.code || '').replace(/\D/g, '').slice(0, 4);
  const info = roomInfo(rooms.get(code));
  res.status(info.exists ? 200 : 404).json(info);
});
app.get('/api/stats', (req, res) => {
  let playing = 0, waiting = 0;
  for (const r of rooms.values()) { if (r.status === 'playing') playing++; else waiting++; }
  res.json({ ok: true, rooms: rooms.size, waiting, playing });
});
app.use(express.static(PUB, { etag: true, maxAge: '1h', setHeaders(res, file) { if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
// SPA fallback (확장자 없는 GET)
app.get(/^\/(?!api\/|ws).*$/, (req, res, next) => {
  if (path.extname(req.path)) return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUB, 'index.html'));
});
app.use((req, res) => { res.status(404).json({ ok: false, error: 'not found' }); });

server.listen(PORT, () => { console.log('[tazza-multi] listening on http://localhost:' + PORT); });

module.exports = { app, server, rooms };
