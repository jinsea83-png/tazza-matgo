/* ============================================================
   타짜의 한판 (19+) — 2인 전용 · 어르신 초간단 실시간 멀티 서버
   Node.js + express + ws · GitHub + Render 배포용 (외부 CDN 0)
   - 2인 실시간 맞고 전용 (1인 COM 모드 없음 · 캐릭터/아바타 없음)
   - 초대 링크(?room=6자리&t=비밀토큰)를 누르면 토큰 입력 없이 저장된 이름(없으면 '손님')으로 바로 입장
   - 방 코드 6자리(100만 가지) + 방마다 16바이트(hex 32자) 비밀 초대 토큰 · 상수시간 비교
   - 토큰 누락/불일치 시 방 정보 비노출 + IP당 실패 10회/10분 → 10분 임시 차단(HTTP 429 · Retry-After)
   - 게스트는 입장 즉시 준비 완료 → 방장이 [▶ 게임 시작] 하나만 누르면 시작
   - 패 비공개: 각 플레이어에게 자기 손패(myHand)만, 상대는 장수(oppHandCount)만 전송
   - 판돈(P0): 보유 판돈·무료 충전 횟수는 클라이언트 localStorage 신고값이 아니라 서버 지갑(wallets Map)이 발급·보유한다.
     방 생성·입장 요청의 money/stake/bet/ante/pointValue 허용 목록(0 또는 START_MONEY · POINT_VALUE) 밖 값은 STAKE_NOT_ALLOWED 로 거부.
     (cloudflare/src/room-do.js 와 같은 규칙 — DO 쪽은 wallet:<id> 로 저장소 영속)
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
const wallets = new Map();    // walletId -> { id, money, free, createdAt, updatedAt } (서버 발급 판돈)

/* ---------------- 보안 상수 ---------------- */
const CODE_LEN = 6;
const TOKEN_BYTES = 16;                     // 16바이트 = hex 32자
const FAIL_LIMIT = 10;                     // 실패 허용 횟수 (이 횟수에 도달하면 차단)
const FAIL_WINDOW_MS = 10 * 60 * 1000;     // 10분 누적
const FAIL_BLOCK_MS = 10 * 60 * 1000;      // 10분 임시 차단
/* ---------------- 판돈(P0) 서버 발급 지갑 상수 ---------------- */
const WALLET_ID_RE = /^[0-9a-f]{32}$/;    // 익명 지갑 키 16바이트 hex (플레이어 비밀 토큰과 별개)
const WALLET_TTL_MS = 30 * 24 * 60 * 60 * 1000;   // 30일 미사용 지갑 정리
const ALLOWED_STAKES = [0, engine.START_MONEY];   // 서버가 발급·허용하는 판돈 티어 (오링 0 · 기본 1,000만 냥)

function randToken() { return crypto.randomBytes(TOKEN_BYTES).toString('hex'); }
function code6() {
  for (let i = 0; i < 500; i++) {
    const c = String(crypto.randomInt(100000, 1000000));
    if (!rooms.has(c)) return c;
  }
  throw new Error('no free room code');
}
function normCode(raw) { return String(raw == null ? '' : raw).replace(/\D/g, '').slice(0, CODE_LEN); }
/* 상수시간 문자열 비교 — 길이가 달라도 고정 길이 버퍼로 흡수해 타이밍 차이를 줄인다 */
function safeEqual(a, b) {
  const ab = Buffer.from(String(a == null ? '' : a), 'utf8');
  const bb = Buffer.from(String(b == null ? '' : b), 'utf8');
  if (ab.length === 0 || ab.length !== bb.length) {
    // 길이 불일치도 같은 비용의 비교를 한 번 수행한 뒤 false
    const n = Math.max(ab.length, bb.length, 32);
    const pa = Buffer.alloc(n), pb = Buffer.alloc(n);
    ab.copy(pa); bb.copy(pb); crypto.timingSafeEqual(pa, pb);
    return false;
  }
  return crypto.timingSafeEqual(ab, bb);
}

/* ---------------- IP 실패 차단 (실패 10회 / 10분 → 10분 차단) ---------------- */
const ipGuard = new Map();   // ip -> { fails: number[], blockedUntil: number }
function clientIp(req) {
  if (!req) return 'unknown';
  let raw = '';
  if (req.ip) raw = req.ip;   // Express (trust proxy 1)
  else {
    const h = req.headers || {};
    const xff = String(h['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    raw = h['cf-connecting-ip'] || (xff.length ? xff[xff.length - 1] : '') || (req.socket && req.socket.remoteAddress) || '';
  }
  raw = String(raw || '').trim();
  if (raw.startsWith('::ffff:')) raw = raw.slice(7);
  return raw || 'unknown';
}
function guardEntry(ip, now) {
  let g = ipGuard.get(ip);
  if (!g) { g = { fails: [], blockedUntil: 0 }; ipGuard.set(ip, g); }
  if (g.blockedUntil && now >= g.blockedUntil) { g.blockedUntil = 0; g.fails = []; }
  if (g.fails.length) g.fails = g.fails.filter(t => now - t < FAIL_WINDOW_MS);
  return g;
}
function blockedFor(ip, now = Date.now()) {
  const g = guardEntry(ip, now);
  return g.blockedUntil > now ? Math.max(1, Math.ceil((g.blockedUntil - now) / 1000)) : 0;
}
function recordFailure(ip, now = Date.now()) {
  const g = guardEntry(ip, now);
  g.fails.push(now);
  if (g.fails.length >= FAIL_LIMIT) { g.blockedUntil = now + FAIL_BLOCK_MS; return Math.max(1, Math.ceil(FAIL_BLOCK_MS / 1000)); }
  return 0;
}
function pruneIpGuard(now = Date.now()) {
  for (const [ip, g] of ipGuard) {
    if (g.blockedUntil > now) continue;
    if (g.blockedUntil) { g.blockedUntil = 0; g.fails = []; }
    g.fails = g.fails.filter(t => now - t < FAIL_WINDOW_MS);
    if (!g.fails.length) ipGuard.delete(ip);
  }
}
function rateLimitMessage(secs) {
  const s = Math.max(1, Math.ceil(Number(secs) || 0));
  return s >= 60 ? ('시도가 너무 많아요 · ' + Math.ceil(s / 60) + '분 뒤에 다시 시도해 주세요') : ('시도가 너무 많아요 · ' + s + '초 뒤에 다시 시도해 주세요');
}
function sendRateLimit(res, secs) {
  res.setHeader('Retry-After', String(secs));
  res.setHeader('Cache-Control', 'no-store');
  res.status(429).json({ ok: false, code: 'RATE_LIMITED', error: 'RATE_LIMITED', message: rateLimitMessage(secs), retryAfter: secs });
}
function cleanName(s, dflt) {
  const v = String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 10);
  return v || dflt;
}
/* ---------------- 판돈(P0) 서버 발급 지갑 ----------------
   이전: 클라이언트 localStorage(tajja_simple_money_v1)가 보내온 money 를 그대로 좌석 보유 판돈으로 사용 → 1조 조작 가능.
   이후: 128비트 익명 지갑 키(wallet)로 서버 지갑을 찾고, 없으면 서버가 START_MONEY 로 직접 발급한다.
         클라이언트가 보낸 money/stake/bet/ante 는 "허용 목록(0 · START_MONEY) 안의 숫자"일 때만 통과시키고 값은 쓰지 않는다.
         문자열·NaN·음수·소수·1조·임의 큰 수 등은 STAKE_NOT_ALLOWED 로 거부한다.
         무료 충전 사용 횟수(free)도 클라이언트 freeUsed 가 아니라 서버 지갑이 기준이다. */
function validWalletId(v) { return typeof v === 'string' && WALLET_ID_RE.test(v); }
function newWallet(id) { return { id, money: engine.START_MONEY, free: null, createdAt: Date.now(), updatedAt: Date.now() }; }
function isAllowedStakeValue(v) {
  return typeof v === 'number' && Number.isSafeInteger(v) && ALLOWED_STAKES.indexOf(v) >= 0;
}
function stakeClaimError(msg) {
  for (const key of ['money', 'stake', 'bet', 'ante']) {
    if (msg[key] === undefined) continue;
    if (!isAllowedStakeValue(msg[key])) {
      return { code: 'STAKE_NOT_ALLOWED', message: '허용되지 않는 판돈이에요 · 판돈은 서버가 발급한 값(0 또는 ' + engine.START_MONEY.toLocaleString('en-US') + '냥)만 쓸 수 있어요' };
    }
  }
  if (msg.pointValue !== undefined && !(typeof msg.pointValue === 'number' && msg.pointValue === engine.POINT_VALUE)) {
    return { code: 'STAKE_NOT_ALLOWED', message: '허용되지 않는 점당 단위예요 · 점당 ' + engine.POINT_VALUE + '냥 고정이에요' };
  }
  return null;
}
function walletFreeUsed(w) {
  if (!w || !w.free || w.free.date !== engine.todayKey()) return 0;
  const u = Math.floor(Number(w.free.used));
  return Number.isFinite(u) ? Math.max(0, Math.min(engine.FREE_CHARGE_MAX, u)) : 0;
}
function walletFreeOf(w) {
  const u = walletFreeUsed(w);
  return u > 0 ? { date: engine.todayKey(), used: u } : null;
}
function walletFor(rawId) {
  const id = String(rawId == null ? '' : rawId).trim().toLowerCase();
  if (id && !validWalletId(id)) return { error: { code: 'INVALID_WALLET', message: '판돈 지갑 정보가 올바르지 않아요 · 새로고침 후 다시 시도해 주세요' } };
  const key = id || randToken();
  let w = wallets.get(key);
  if (!w) { w = newWallet(key); wallets.set(key, w); }   // 서버가 기본 판돈(START_MONEY)으로 직접 발급
  w.updatedAt = Date.now();
  return { wallet: w };
}
function syncWallet(player) {
  if (!player || !player.wallet) return;
  const w = wallets.get(player.wallet);
  if (!w) return;
  const m = Number(player.money);
  if (Number.isFinite(m)) w.money = Math.max(0, Math.min(engine.MONEY_MAX, Math.floor(m)));
  w.free = walletFreeOf(player) ? { date: engine.todayKey(), used: walletFreeUsed(player) } : null;
  w.updatedAt = Date.now();
}
function syncRoomWallets(room) {
  if (!room) return;
  for (const p of room.players) syncWallet(p);
}
function pruneWallets(now = Date.now()) {
  if (!wallets.size) return;
  const inUse = new Set();
  for (const r of rooms.values()) for (const p of r.players) if (p.wallet) inUse.add(p.wallet);
  for (const [id, w] of wallets) {
    if (inUse.has(id)) continue;
    if (now - (w.updatedAt || 0) > WALLET_TTL_MS) wallets.delete(id);
  }
}
function walletState(w) {
  return { type: 'wallet', ok: true, wallet: w.id, money: w.money, freeLeft: Math.max(0, engine.FREE_CHARGE_MAX - walletFreeUsed(w)) };
}

function roomPublic(room) {
  return {
    code: room.code, ante: room.ante, pointValue: room.pointValue, allowItems: room.allowItems, status: room.status,
    round: room.g ? room.g.round : 0, hostSeat: 0,
    players: room.players.map(p => ({ seat: p.seat, name: p.name, connected: !!p.connected, money: p.money }))
  };
}
function roomInfo(room) {
  if (!room) return { ok: false, exists: false };
  const h = room.players[0];
  return {
    ok: true, exists: true, code: room.code, ante: room.ante, pointValue: room.pointValue, allowItems: room.allowItems,
    status: room.status, guestJoined: room.players.length > 1, host: { name: h ? h.name : '' }, hostConnected: !!(h && h.connected)
  };
}
/* 각자 본인에게만 내려보내는 값 — 방장에게만 초대 토큰(inviteToken)을 함께 준다 */
function youPayload(room, p) {
  const y = { seat: p.seat, name: p.name, token: p.token };
  if (p.wallet) y.wallet = p.wallet;   // 본인 지갑 키 (각자 본인 소켓에만 · roomPublic 에는 없음)
  if (p.seat === 0 && room && room.inviteToken) y.inviteToken = room.inviteToken;
  return y;
}

function send(ws, obj) {
  if (!ws || ws.readyState !== 1) return;
  try { ws.send(JSON.stringify(obj)); } catch (e) { /* ignore */ }
}
function playerOf(room, seat) { return room.players.find(p => p.seat === seat); }
function peerOf(room, player) { return room.players.find(p => p !== player); }
function broadcastRoom(room) {
  for (const p of room.players) {
    // you.token(플레이어 토큰) · you.inviteToken(방장 전용)은 각자 본인 소켓에만 내려보낸다
    send(p.ws, { type: 'room', room: roomPublic(room), you: youPayload(room, p) });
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
const wss = new WebSocketServer({
  server, path: '/ws', maxPayload: 64 * 1024,
  /* 차단된 IP 는 WebSocket 업그레이드 단계에서도 HTTP 429 + Retry-After 로 거절 */
  verifyClient: (info, cb) => {
    const secs = blockedFor(clientIp(info.req));
    if (secs) {
      cb(false, 429, JSON.stringify({ ok: false, code: 'RATE_LIMITED', message: rateLimitMessage(secs), retryAfter: secs }),
        { 'Retry-After': String(secs), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    } else cb(true);
  }
});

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
    /* ---- 판돈 지갑 조회 (로비 표시용 · 서버가 발급한 보유 판돈) ---- */
    case 'walletGet': {
      const wr = walletFor(msg.wallet);
      if (wr.error) { send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
      send(ws, walletState(wr.wallet));
      return;
    }

    /* ---- 로비 오링 무료 충전 (하루 3회 · 서버 지갑 기준) ---- */
    case 'walletFreeCharge': {
      const wr = walletFor(msg.wallet);
      if (wr.error) { send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
      const w = wr.wallet;
      const used = walletFreeUsed(w);
      if (w.money > 0) { send(ws, { type: 'wallet', ok: false, code: 'NOT_BROKE', message: '판돈이 남아 있어요', money: w.money, freeLeft: Math.max(0, engine.FREE_CHARGE_MAX - used), wallet: w.id }); return; }
      if (used >= engine.FREE_CHARGE_MAX) { send(ws, { type: 'wallet', ok: false, code: 'FREE_LIMIT', message: '오늘 무료 충전 3회를 모두 사용했어요', money: w.money, freeLeft: 0, wallet: w.id }); return; }
      w.money = engine.FREE_CHARGE_AMOUNT;
      w.free = { date: engine.todayKey(), used: used + 1 };
      w.updatedAt = Date.now();
      // 이 지갑이 이미 방 좌석에 앉아 있으면 좌석 판돈도 함께 채운다
      if (room && me && me.wallet === w.id) { me.money = w.money; me.free = { date: w.free.date, used: w.free.used }; room.updatedAt = Date.now(); broadcastRoom(room); }
      send(ws, { type: 'wallet', ok: true, charged: true, wallet: w.id, money: w.money, freeLeft: Math.max(0, engine.FREE_CHARGE_MAX - walletFreeUsed(w)) });
      return;
    }

    /* ---- 대기실 정보 조회 (입장 코드 + 비밀 토큰 일치 시에만 정보 반환) ---- */
    case 'peekRoom': {
      const ip = ws._ip || 'unknown'; const now = Date.now();
      const secs0 = blockedFor(ip, now);
      if (secs0) { send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs0), retryAfter: secs0 }); return; }
      const code = normCode(msg.code);
      const r = rooms.get(code);
      const tok = String(msg.t == null ? '' : msg.t).trim();
      const ok = !!(r && code.length === CODE_LEN && r.inviteToken && safeEqual(tok, r.inviteToken));
      if (!ok) {
        const secs = recordFailure(ip, now);
        if (secs) { send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs), retryAfter: secs }); return; }
        // 토큰 누락/불일치/없는 방 모두 같은 응답(방 상세정보 비노출)
        send(ws, { type: 'roomInfo', code, ok: false, exists: false });
        return;
      }
      send(ws, Object.assign({ type: 'roomInfo', code }, roomInfo(r)));
      return;
    }

    /* ---- 방 만들기 (방장 = seat 0 · 이름 비우면 '방장') ---- */
    case 'createRoom': {
      // 판돈(P0): 클라이언트가 실어 보낸 money/stake/bet/ante 는 허용 목록 밖이면 거부하고,
      // 통과해도 좌석 판돈은 서버 지갑(wallet) 값만 쓴다.
      const stakeErr = stakeClaimError(msg);
      if (stakeErr) { send(ws, { type: 'error', code: stakeErr.code, message: stakeErr.message }); return; }
      const wr = walletFor(msg.wallet);
      if (wr.error) { send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
      if (room && me) handleLeave(ws, room, me, true);
      const w = wr.wallet;
      if (w.money <= 0) { send(ws, { type: 'error', code: 'BROKE', message: '보유 판돈이 0냥이에요 · 무료 충전 후 다시 시도해 주세요' }); return; }
      const start = engine.START_MONEY;
      const r = {
        code: code6(), inviteToken: randToken(), createdAt: Date.now(), updatedAt: Date.now(), status: 'waiting',
        ante: start, startMoney: start, pointValue: engine.POINT_VALUE, allowItems: true,
        players: [], g: null
      };
      const host = {
        token: randToken(), name: cleanName(msg.name, '방장'), seat: 0, ws: null, connected: true,
        money: w.money, free: walletFreeOf(w), wallet: w.id
      };
      r.players.push(host); rooms.set(r.code, r); bind(ws, r, host);
      send(ws, { type: 'room', room: roomPublic(r), you: youPayload(r, host), created: true });
      return;
    }

    /* ---- 방 입장 (초대 링크 ?room=6자리&t=토큰 즉시 자동 입장) · 토큰 필수 ---- */
    case 'joinRoom': {
      const ip = ws._ip || 'unknown'; const now = Date.now();
      const secs0 = blockedFor(ip, now);
      if (secs0) { send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs0), retryAfter: secs0 }); return; }
      // 판돈(P0): 클라이언트가 실어 보낸 money/stake/bet/ante 는 허용 목록 밖이면 즉시 거부
      const stakeErr = stakeClaimError(msg);
      if (stakeErr) { send(ws, { type: 'error', code: stakeErr.code, message: stakeErr.message }); return; }
      // 다른 방(로비 사전 생성 방 포함)에 붙어 있었다면 먼저 정리
      if (room && me) handleLeave(ws, room, me, true);
      const code = normCode(msg.code);
      const r = rooms.get(code);
      // 같은 플레이어 토큰으로 재입장(새로고침 등) — 본인 자리 복구
      let again = null;
      if (r && msg.token) { for (const p of r.players) { if (safeEqual(msg.token, p.token)) { again = p; break; } } }
      if (again) {
        bind(ws, r, again);
        const peer = peerOf(r, again);
        if (peer) send(peer.ws, { type: 'peer', connected: true, name: again.name });
        if (r.status === 'waiting') send(ws, { type: 'room', room: roomPublic(r), you: youPayload(r, again) });
        else sendState(ws, r, again.seat);
        return;
      }
      // 새 손님 입장은 방 비밀 토큰(초대 링크의 t)이 일치해야만 허용
      const invite = String(msg.t == null ? '' : msg.t).trim();
      const tokenOk = !!(r && code.length === CODE_LEN && r.inviteToken && safeEqual(invite, r.inviteToken));
      if (!r || !tokenOk) {
        const secs = recordFailure(ip, now);
        if (secs) { send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs), retryAfter: secs }); return; }
        // 토큰 누락/불일치/없는 방 모두 같은 메시지(방 존재 여부·상세정보 비노출 · 토큰 미노출)
        send(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: '입장 코드 ' + (code || '') + '인 방을 찾을 수 없어요 · 초대 링크를 다시 확인해 주세요' });
        return;
      }
      if (r.status !== 'waiting') { send(ws, { type: 'error', code: 'IN_PROGRESS', message: '이미 게임이 시작된 방이에요' }); return; }
      if (r.players.length >= 2) { send(ws, { type: 'error', code: 'ROOM_FULL', message: '방이 이미 가득 찼어요' }); return; }
      // 손님의 보유 판돈도 서버 지갑에서 발급·조회한다 (클라이언트 money 는 쓰지 않음)
      const wr = walletFor(msg.wallet);
      if (wr.error) { send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
      const w = wr.wallet;
      if (w.money <= 0) { send(ws, { type: 'error', code: 'BROKE', message: '보유 판돈이 0냥이에요 · 무료 충전 후 다시 시도해 주세요' }); return; }
      const guest = {
        token: randToken(), name: cleanName(msg.name, '손님'), seat: 1, ws: null, connected: true,
        money: w.money, free: walletFreeOf(w), wallet: w.id
      };
      r.players.push(guest); bind(ws, r, guest);
      broadcastRoom(r);
      return;
    }

    /* ---- 대기실: 이름 변경 (판돈·아이템은 고정 규칙) ---- */
    case 'roomUpdate': {
      if (!room || !me || room.status !== 'waiting') return;
      if (msg.name !== undefined) me.name = cleanName(msg.name, me.seat === 0 ? '방장' : '손님');
      room.updatedAt = Date.now();
      broadcastRoom(room);
      return;
    }

    /* ---- 대기실: 게임 시작(방장) — 게스트는 입장 즉시 준비 완료 ---- */
    case 'start': {
      if (!room || !me || room.status !== 'waiting') return;
      if (me.seat !== 0) { send(ws, { type: 'error', message: '방장만 시작할 수 있어요' }); return; }
      if (room.players.length < 2) { send(ws, { type: 'error', message: '손님이 입장하기를 기다리는 중이에요' }); return; }
      const guest = playerOf(room, 1);
      if (!guest.connected) { send(ws, { type: 'error', message: '손님 연결을 기다리는 중이에요' }); return; }
      room.updatedAt = Date.now();
      engine.startGame(room);
      flushUpdate(room);   // 첫 update(deal…) → 양쪽 클라이언트가 대국 화면으로 전환
      return;
    }

    /* ---- 재접속 (새로고침·일시 끊김) — 본인 플레이어 토큰 일치 시에만 ---- */
    case 'rejoin': {
      const code = normCode(msg.code);
      const r = rooms.get(code);
      let p = null;
      if (r && msg.token) { for (const x of r.players) { if (safeEqual(msg.token, x.token)) { p = x; break; } } }
      if (!r || !p) { send(ws, { type: 'rejoinFail', code: code || '' }); return; }
      bind(ws, r, p);
      const peer = peerOf(r, p);
      if (peer) send(peer.ws, { type: 'peer', connected: true, name: p.name });
      if (r.status === 'waiting') {
        send(ws, { type: 'room', room: roomPublic(r), you: youPayload(r, p), rejoined: true });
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
      syncRoomWallets(room);   // 정산·무료 충전으로 바뀐 보유 판돈을 서버 지갑에 즉시 반영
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
  syncWallet(player);   // 방을 나가도 서버 지갑에 최신 보유 판돈이 남는다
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
  // 대기실: 남은 사람이 방장이 된다 (기본 이름 '손님'이었다면 '방장'으로)
  const rem = room.players[0];
  rem.seat = 0;
  if (rem.name === '손님') rem.name = '방장';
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
}

wss.on('connection', (ws, req) => {
  ws._ip = clientIp(req);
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
  pruneIpGuard(now);   // IP 실패 기록·만료 차단 정리
  pruneWallets(now);   // 30일 미사용 판돈 지갑 정리 (사용 중인 방 지갑은 유지)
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
  const now = Date.now(); const ip = clientIp(req);
  const blocked = blockedFor(ip, now);
  if (blocked) return sendRateLimit(res, blocked);
  const code = normCode(req.params.code);
  const r = rooms.get(code);
  const token = String(req.query.t != null ? req.query.t : (req.query.token != null ? req.query.token : '')).trim();
  const ok = !!(r && code.length === CODE_LEN && r.inviteToken && safeEqual(token, r.inviteToken));
  if (!ok) {
    const secs = recordFailure(ip, now);
    if (secs) return sendRateLimit(res, secs);
    return res.status(404).json({ ok: false, exists: false });
  }
  res.status(200).json(roomInfo(r));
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

server.listen(PORT, () => { console.log('[tazza-matgo-simple] listening on http://localhost:' + PORT); });

module.exports = { app, server, rooms, wallets };
