/* ============================================================
   타짜의 한판 (19+) — Cloudflare Durable Object (RoomDurableObject)
   기존 Render/Node 배포(server.js · express + ws)의 방·대전 로직을 그대로 이식했다.
   프로토콜 100% 호환:
     · WebSocket  /ws           — peekRoom · createRoom · joinRoom · roomUpdate · start · rejoin · action · leave
     · HTTP       /api/health   — {"ok":true}
                  /api/room/:code — 방 정보(200/404)
                  /api/stats     — 방 수 통계
   설계 메모
     · 방 상태는 이 DO 인스턴스의 rooms Map(= server.js 의 rooms Map)에 두고,
       대기실 메타(room:<code>)만 DO 저장소(SQLite-backed KV API)에 영속한다.
       → DO가 유휴로 내려갔다 깨어나도 "대기실"은 남아 재접속(rejoin)이 된다.
     · engine.js 의 흐름 제어는 제너레이터(room.g._gen)라 직렬화할 수 없어서
       WebSocket Hibernation API(ctx.acceptWebSocket) 대신 일반 accept() 를 쓴다.
       접속이 열려 있는 동안 DO가 메모리에 상주하므로 게임 중 콜드 스타트는 0이다.
       (전원이 끊겨 DO가 내려가면 진행 중 대국은 Render 재시작 때와 같이 종료된다 — 대기실은 보존)
     · 정리(TTL): 대기실 30분 무연결 · 대국 2시간 무연결 → 삭제.
       접속이 있는 동안은 2초 스윕 타이머(engine.tick 국진 자동 해제 + TTL 정리),
       접속이 모두 끊기면 타이머를 멈추고 ctx.storage.setAlarm 으로만 깨워 정리한다.
     · 보안: 방 코드 6자리 + 방마다 16바이트(hex 32자) 비밀 초대 토큰 · 상수시간 비교 ·
       IP당 joinRoom/peekRoom//api/room/:code 실패 10회/10분 → 10분 차단(HTTP 429 + Retry-After).
     · 판돈(P0): 클라이언트 localStorage 신고값을 쓰지 않는다. 서버가 `wallet:<id>` 지갑으로 보유 판돈(START_MONEY)과
       무료 충전 횟수를 발급·영속하고, 방 생성·입장 요청에 실린 money/stake/bet/ante/pointValue 가
       허용 목록(0 또는 START_MONEY · POINT_VALUE) 밖(1조·음수·NaN·문자열·임의 큰 수)이면 STAKE_NOT_ALLOWED 로 거부한다.
   ============================================================ */
import * as engine from './engine.mjs';

const ROOM_KEY_PREFIX = 'room:';
const WAIT_IDLE_MS = 30 * 60 * 1000;      // 대기실: 30분 이상 아무도 연결 없음 → 삭제 (server.js 와 동일)
const PLAY_IDLE_MS = 2 * 60 * 60 * 1000;  // 대국 중: 2시간 이상 전원 끊김 → 삭제 (server.js 와 동일)
const SWEEP_MS = 2000;                    // server.js 의 setInterval 주기와 동일
const RATE_LIMIT_PER_SEC = 30;            // 초당 30개 초과 무시 (server.js chatGuard 와 동일)
const CODE_LEN = 6;
const TOKEN_BYTES = 16;                   // 16바이트 = hex 32자
const FAIL_LIMIT = 10;                    // 실패 허용 횟수 (이 횟수에 도달하면 차단)
const FAIL_WINDOW_MS = 10 * 60 * 1000;    // 10분 누적
const FAIL_BLOCK_MS = 10 * 60 * 1000;     // 10분 임시 차단
const WALLET_KEY_PREFIX = 'wallet:';      // 서버 발급 판돈 지갑 (DO 저장소 영속)
const WALLET_ID_RE = /^[0-9a-f]{32}$/;    // 익명 지갑 키 16바이트 hex (플레이어 비밀 토큰과 별개 · 본인에게만 내려감)
const WALLET_TTL_MS = 30 * 24 * 60 * 60 * 1000;   // 30일 미사용 지갑은 스윕에서 정리
const ALLOWED_STAKES = [0, engine.START_MONEY];   // 서버가 발급·허용하는 판돈 티어 (오링 0 · 기본 1,000만 냥)

function json(data, status = 200, extraHeaders) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (extraHeaders) Object.assign(headers, extraHeaders);
  return new Response(JSON.stringify(data), { status, headers });
}
function randToken() {
  const b = new Uint8Array(TOKEN_BYTES); crypto.getRandomValues(b);
  let s = ''; for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}
/* 100000~999999 범위의 암호학적 난수 6자리 코드 */
function randInt(min, max) {
  const range = max - min + 1;
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / range) * range;
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return min + (x % range);
}
function normCode(raw) { return String(raw == null ? '' : raw).replace(/\D/g, '').slice(0, CODE_LEN); }
/* 상수시간 문자열 비교 — 길이가 달라도 끝까지 XOR 누적해 조기 반환하지 않는다 */
function safeEqualStr(a, b) {
  a = String(a == null ? '' : a); b = String(b == null ? '' : b);
  const al = a.length, bl = b.length;
  const n = Math.max(al, bl);
  let diff = al ^ bl;
  for (let i = 0; i < n; i++) {
    diff |= (i < al ? a.charCodeAt(i) : 0) ^ (i < bl ? b.charCodeAt(i) : 0);
  }
  return diff === 0 && al > 0;
}
/* Cloudflare Workers: CF-Connecting-IP(신뢰 헤더) 우선 · 워커가 붙인 x-tazza-client-ip · X-Forwarded-For 마지막 값 */
function ipFromRequest(request) {
  try {
    const h = request.headers;
    const xff = String(h.get('x-forwarded-for') || '').split(',').map(s => s.trim()).filter(Boolean);
    let raw = h.get('cf-connecting-ip') || h.get('x-tazza-client-ip') || (xff.length ? xff[xff.length - 1] : '') || '';
    raw = String(raw || '').trim();
    if (raw.startsWith('::ffff:')) raw = raw.slice(7);
    return raw || 'unknown';
  } catch (e) { return 'unknown'; }
}
function rateLimitMessage(secs) {
  const s = Math.max(1, Math.ceil(Number(secs) || 0));
  return s >= 60 ? ('시도가 너무 많아요 · ' + Math.ceil(s / 60) + '분 뒤에 다시 시도해 주세요') : ('시도가 너무 많아요 · ' + s + '초 뒤에 다시 시도해 주세요');
}
/* 각자 본인에게만 내려보내는 값 — 방장에게만 초대 토큰(inviteToken)을 함께 준다 */
function youPayload(room, p) {
  const y = { seat: p.seat, name: p.name, token: p.token };
  if (p.wallet) y.wallet = p.wallet;   // 본인 지갑 키 (각자 본인 소켓에만 · roomPublic 에는 없음)
  if (p.seat === 0 && room && room.inviteToken) y.inviteToken = room.inviteToken;
  return y;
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
/* 서버가 허용하는 판돈 값: 숫자(정수)이면서 0(오링) 또는 START_MONEY(1,000만 냥) 뿐이다 */
function isAllowedStakeValue(v) {
  return typeof v === 'number' && Number.isSafeInteger(v) && ALLOWED_STAKES.indexOf(v) >= 0;
}
/* 방 생성·입장 요청의 판돈 주장 검증 — 통과해도 좌석 판돈은 서버 지갑 값만 쓴다 */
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
function peerOf(room, player) { return room.players.find(p => p !== player); }

export class RoomDurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env || {};
    this.rooms = new Map();          // code -> room (server.js 의 rooms Map)
    this.wallets = new Map();        // walletId -> { id, money, free, createdAt, updatedAt } (서버 발급 판돈)
    this.sockets = new Map();        // ws -> { code, token } (bind 된 소켓)
    this.wsMeta = new Map();         // ws -> { rate } (bind 전 소켓 포함)
    this.openSockets = new Set();    // 연결 유지 중인 모든 ws
    this.ipGuard = new Map();        // ip -> { fails: number[], blockedUntil: number }
    this._sweepTimer = null;
    this._alarmArmed = false;
    this._loaded = false;
    const load = async () => { await this.loadPersistedRooms(); };
    this._ready = (ctx && typeof ctx.blockConcurrencyWhile === 'function')
      ? ctx.blockConcurrencyWhile(load)
      : load();
    if (this._ready && this._ready.catch) this._ready = this._ready.catch((e) => { console.error('[room-do] load error', e); });
  }
  async ready() { try { await this._ready; } catch (e) { /* ignore */ } }

  /* ---------------- 저장소: 대기실 메타 영속 (room:<code>) ---------------- */
  async loadPersistedRooms() {
    if (this._loaded) return;
    this._loaded = true;
    let map = null, wmap = null;
    try { map = await this.ctx.storage.list({ prefix: ROOM_KEY_PREFIX }); } catch (e) { map = null; }
    try { wmap = await this.ctx.storage.list({ prefix: WALLET_KEY_PREFIX }); } catch (e) { wmap = null; }
    if (wmap) {
      for (const [, meta] of wmap) {
        if (!meta || !validWalletId(meta.id) || this.wallets.has(meta.id)) continue;
        const money = (Number.isSafeInteger(meta.money) && meta.money >= 0 && meta.money <= engine.MONEY_MAX) ? meta.money : engine.START_MONEY;
        this.wallets.set(meta.id, { id: meta.id, money, free: meta.free || null, createdAt: meta.createdAt || Date.now(), updatedAt: meta.updatedAt || Date.now() });
      }
    }
    if (!map) return;
    for (const [, meta] of map) {
      if (!meta || !meta.code || this.rooms.has(meta.code)) continue;
      const r = {
        code: meta.code, inviteToken: meta.inviteToken || randToken(), createdAt: meta.createdAt || Date.now(), updatedAt: meta.updatedAt || Date.now(),
        status: 'waiting', ante: meta.ante, startMoney: meta.startMoney, pointValue: meta.pointValue, allowItems: meta.allowItems !== false,
        players: (meta.players || []).map(p => ({ token: p.token, name: p.name, seat: p.seat, ws: null, connected: false, money: p.money, free: p.free || null, wallet: p.wallet || null })),
        g: null
      };
      if (r.players.length) this.rooms.set(r.code, r);
    }
    if (this.rooms.size) this.scheduleAlarm();
  }
  persistRoom(room) {
    if (!room || room.status !== 'waiting') return Promise.resolve();
    const meta = {
      code: room.code, inviteToken: room.inviteToken, createdAt: room.createdAt, updatedAt: room.updatedAt, ante: room.ante, startMoney: room.startMoney,
      pointValue: room.pointValue, allowItems: room.allowItems,
      players: room.players.map(p => ({ token: p.token, name: p.name, seat: p.seat, money: p.money, free: p.free || null, wallet: p.wallet || null }))
    };
    try { return Promise.resolve(this.ctx.storage.put(ROOM_KEY_PREFIX + room.code, meta)).catch(() => { }); } catch (e) { return Promise.resolve(); }
  }
  deletePersistedRoom(code) {
    try { return Promise.resolve(this.ctx.storage.delete(ROOM_KEY_PREFIX + code)).catch(() => { }); } catch (e) { return Promise.resolve(); }
  }

  /* ---------------- 판돈 지갑 (서버 발급 · 영속) ---------------- */
  walletFor(rawId) {
    const id = String(rawId == null ? '' : rawId).trim().toLowerCase();
    if (id && !validWalletId(id)) return { error: { code: 'INVALID_WALLET', message: '판돈 지갑 정보가 올바르지 않아요 · 새로고침 후 다시 시도해 주세요' } };
    const key = id || randToken();
    let w = this.wallets.get(key);
    if (!w) {
      w = newWallet(key);          // 서버가 기본 판돈(START_MONEY)으로 직접 발급
      this.wallets.set(key, w);
      this.persistWallet(w);
    }
    w.updatedAt = Date.now();
    return { wallet: w };
  }
  persistWallet(w) {
    if (!w || !validWalletId(w.id)) return Promise.resolve();
    try {
      return Promise.resolve(this.ctx.storage.put(WALLET_KEY_PREFIX + w.id, { id: w.id, money: w.money, free: w.free || null, createdAt: w.createdAt, updatedAt: w.updatedAt })).catch(() => { });
    } catch (e) { return Promise.resolve(); }
  }
  deletePersistedWallet(id) {
    try { return Promise.resolve(this.ctx.storage.delete(WALLET_KEY_PREFIX + id)).catch(() => { }); } catch (e) { return Promise.resolve(); }
  }
  /* 좌석의 최신 보유 판돈·무료 충전 기록을 서버 지갑에 반영한다 (정산·무료 충전·방 나가기 후 호출) */
  syncWallet(player) {
    if (!player || !player.wallet) return;
    const w = this.wallets.get(player.wallet);
    if (!w) return;
    const m = Number(player.money);
    if (Number.isFinite(m)) w.money = Math.max(0, Math.min(engine.MONEY_MAX, Math.floor(m)));
    w.free = walletFreeOf(player) ? { date: engine.todayKey(), used: walletFreeUsed(player) } : null;
    w.updatedAt = Date.now();
    this.persistWallet(w);
  }
  syncRoomWallets(room) {
    if (!room) return;
    for (const p of room.players) this.syncWallet(p);
  }
  pruneWallets(now = Date.now()) {
    if (!this.wallets.size) return;
    const inUse = new Set();
    for (const r of this.rooms.values()) for (const p of r.players) if (p.wallet) inUse.add(p.wallet);
    for (const [id, w] of this.wallets) {
      if (inUse.has(id)) continue;
      if (now - (w.updatedAt || 0) > WALLET_TTL_MS) { this.wallets.delete(id); this.deletePersistedWallet(id); }
    }
  }
  walletState(w) {
    return { type: 'wallet', ok: true, wallet: w.id, money: w.money, freeLeft: Math.max(0, engine.FREE_CHARGE_MAX - walletFreeUsed(w)) };
  }

  /* ---------------- IP 실패 차단 (실패 10회 / 10분 → 10분 차단) ---------------- */
  guardEntry(ip, now) {
    let g = this.ipGuard.get(ip);
    if (!g) { g = { fails: [], blockedUntil: 0 }; this.ipGuard.set(ip, g); }
    if (g.blockedUntil && now >= g.blockedUntil) { g.blockedUntil = 0; g.fails = []; }
    if (g.fails.length) g.fails = g.fails.filter(t => now - t < FAIL_WINDOW_MS);
    return g;
  }
  blockedFor(ip, now = Date.now()) {
    const g = this.guardEntry(ip, now);
    return g.blockedUntil > now ? Math.max(1, Math.ceil((g.blockedUntil - now) / 1000)) : 0;
  }
  recordFailure(ip, now = Date.now()) {
    const g = this.guardEntry(ip, now);
    g.fails.push(now);
    if (g.fails.length >= FAIL_LIMIT) { g.blockedUntil = now + FAIL_BLOCK_MS; return Math.max(1, Math.ceil(FAIL_BLOCK_MS / 1000)); }
    return 0;
  }
  pruneIpGuard(now = Date.now()) {
    for (const [ip, g] of this.ipGuard) {
      if (g.blockedUntil > now) continue;
      if (g.blockedUntil) { g.blockedUntil = 0; g.fails = []; }
      g.fails = g.fails.filter(t => now - t < FAIL_WINDOW_MS);
      if (!g.fails.length) this.ipGuard.delete(ip);
    }
  }
  rateLimitResponse(secs) {
    return json({ ok: false, code: 'RATE_LIMITED', error: 'RATE_LIMITED', message: rateLimitMessage(secs), retryAfter: secs },
      429, { 'Retry-After': String(secs) });
  }

  /* ---------------- HTTP ---------------- */
  async fetch(request) {
    await this.ready();
    const url = new URL(request.url);
    const p = url.pathname;
    const ip = ipFromRequest(request);
    if (p === '/ws') {
      const up = String(request.headers.get('Upgrade') || '').toLowerCase();
      if (up !== 'websocket') return json({ ok: false, error: 'expected websocket upgrade' }, 426);
      const secs = this.blockedFor(ip);
      if (secs) return this.rateLimitResponse(secs);   // 차단된 IP 는 업그레이드 거절(HTTP 429 + Retry-After)
      if (typeof WebSocketPair === 'undefined') return json({ ok: false, error: 'websocket not available in this runtime' }, 500);
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.acceptSocket(server, ip);
      return new Response(null, { status: 101, webSocket: client });
    }
    if (p === '/api/health') return json({ ok: true });
    if (p.startsWith('/api/room/')) {
      const now = Date.now();
      const blocked = this.blockedFor(ip, now);
      if (blocked) return this.rateLimitResponse(blocked);
      const code = normCode(p.slice('/api/room/'.length) || '');
      const r = this.rooms.get(code);
      const token = String(url.searchParams.get('t') || url.searchParams.get('token') || '').trim();
      const ok = !!(r && code.length === CODE_LEN && r.inviteToken && safeEqualStr(token, r.inviteToken));
      if (!ok) {
        const secs = this.recordFailure(ip, now);
        if (secs) return this.rateLimitResponse(secs);
        // 토큰 누락/불일치/없는 방 모두 같은 응답(방 상세정보 비노출)
        return json({ ok: false, exists: false }, 404);
      }
      return json(roomInfo(r), 200);
    }
    if (p === '/api/stats') {
      let playing = 0, waiting = 0;
      for (const r of this.rooms.values()) { if (r.status === 'playing') playing++; else waiting++; }
      return json({ ok: true, rooms: this.rooms.size, waiting, playing });
    }
    return json({ ok: false, error: 'not found' }, 404);
  }

  /* ---------------- WebSocket ---------------- */
  acceptSocket(ws, ip) {
    // Cloudflare Workers 서버 WebSocket (일반 accept · 하이버네이션 미사용: engine 제너레이터 상태 유지)
    if (typeof ws.accept === 'function') ws.accept();
    this.openSockets.add(ws);
    this.wsMeta.set(ws, { rate: { t: Date.now(), n: 0 }, ip: ip || 'unknown' });
    ws.addEventListener('message', (ev) => this.onSocketMessage(ws, ev.data));
    ws.addEventListener('close', () => this.onClose(ws));
    ws.addEventListener('error', () => { });
    this.touchActive();
  }
  onSocketMessage(ws, data) {
    if (!this.openSockets.has(ws)) return;
    let raw = data;
    if (typeof raw !== 'string') {
      try { raw = (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) ? new TextDecoder().decode(raw) : String(raw); } catch (e) { return; }
    }
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    if (!this.rateOk(ws)) return;
    try { this.handleMessage(ws, msg); } catch (e) { console.error('[ws] handler error', e); }
  }
  /* 아주 단순한 도배 방지 (초당 30개 초과 무시) — server.js chatGuard 와 동일 */
  rateOk(ws) {
    const m = this.wsMeta.get(ws); if (!m) return false;
    const now = Date.now();
    if (now - m.rate.t > 1000) { m.rate.t = now; m.rate.n = 0; }
    m.rate.n++;
    return m.rate.n <= RATE_LIMIT_PER_SEC;
  }
  send(ws, obj) {
    if (!ws || !this.openSockets.has(ws)) return;
    try { ws.send(JSON.stringify(obj)); } catch (e) { /* ignore */ }
  }
  bind(ws, room, player) {
    const meta = this.wsMeta.get(ws) || { rate: { t: Date.now(), n: 0 }, ip: 'unknown' };
    this.wsMeta.set(ws, meta);
    if (player.ws && player.ws !== ws) {
      const old = player.ws;
      try { old.close(4001, 'replaced'); } catch (e) { }
    }
    player.ws = ws; player.connected = true;
    player.lastSeen = Date.now();
    room.updatedAt = Date.now();
    this.sockets.set(ws, { code: room.code, token: player.token });
    this.touchActive();
  }
  broadcastRoom(room) {
    for (const p of room.players) {
      // you.token(플레이어 토큰) · you.inviteToken(방장 전용)은 각자 본인 소켓에만 내려보낸다
      this.send(p.ws, { type: 'room', room: roomPublic(room), you: youPayload(room, p) });
    }
  }
  /* 이벤트 배치를 받는 사람별로 비밀을 지워 전송한다 */
  flushUpdate(room) {
    const g = room.g; if (!g) return;
    const evs = engine.takeEvents(room);
    for (const p of room.players) {
      if (!p.ws || !this.openSockets.has(p.ws)) continue;
      const out = evs.map(e => {
        const o = Object.assign({}, e);
        if (o.snap) o.snap = engine.redact(o.snap, p.seat);
        return o;
      });
      const state = engine.snapshotFor(room, p.seat);
      this.send(p.ws, { type: 'update', events: out, state, pending: engine.pendingFor(room, p.seat) });
    }
  }
  sendState(ws, room, seat) {
    this.send(ws, { type: 'update', events: [], state: engine.snapshotFor(room, seat), pending: engine.pendingFor(room, seat) });
  }

  code6() {
    for (let i = 0; i < 500; i++) {
      const c = String(randInt(100000, 999999));
      if (!this.rooms.has(c)) return c;
    }
    throw new Error('no free room code');
  }

  handleMessage(ws, msg) {
    if (!msg || typeof msg !== 'object') return;
    const type = msg.type;
    const b = this.sockets.get(ws) || null;
    const room = b ? this.rooms.get(b.code) : null;
    const me = room ? room.players.find(p => p.token === b.token) : null;

    const ip = (this.wsMeta.get(ws) || {}).ip || 'unknown';

    switch (type) {
      /* ---- 판돈 지갑 조회 (로비 표시용 · 서버가 발급한 보유 판돈) ---- */
      case 'walletGet': {
        const wr = this.walletFor(msg.wallet);
        if (wr.error) { this.send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
        this.send(ws, this.walletState(wr.wallet));
        return;
      }

      /* ---- 로비 오링 무료 충전 (하루 3회 · 서버 지갑 기준) ---- */
      case 'walletFreeCharge': {
        const wr = this.walletFor(msg.wallet);
        if (wr.error) { this.send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
        const w = wr.wallet;
        const used = walletFreeUsed(w);
        if (w.money > 0) { this.send(ws, { type: 'wallet', ok: false, code: 'NOT_BROKE', message: '판돈이 남아 있어요', money: w.money, freeLeft: Math.max(0, engine.FREE_CHARGE_MAX - used), wallet: w.id }); return; }
        if (used >= engine.FREE_CHARGE_MAX) { this.send(ws, { type: 'wallet', ok: false, code: 'FREE_LIMIT', message: '오늘 무료 충전 3회를 모두 사용했어요', money: w.money, freeLeft: 0, wallet: w.id }); return; }
        w.money = engine.FREE_CHARGE_AMOUNT;
        w.free = { date: engine.todayKey(), used: used + 1 };
        w.updatedAt = Date.now();
        this.persistWallet(w);
        // 이 지갑이 이미 방 좌석에 앉아 있으면 좌석 판돈도 함께 채운다
        if (room && me && me.wallet === w.id) { me.money = w.money; me.free = { date: w.free.date, used: w.free.used }; room.updatedAt = Date.now(); this.broadcastRoom(room); this.persistRoom(room); }
        this.send(ws, { type: 'wallet', ok: true, charged: true, wallet: w.id, money: w.money, freeLeft: Math.max(0, engine.FREE_CHARGE_MAX - walletFreeUsed(w)) });
        return;
      }

      /* ---- 대기실 정보 조회 (입장 코드 + 비밀 토큰 일치 시에만 정보 반환) ---- */
      case 'peekRoom': {
        const now = Date.now();
        const secs0 = this.blockedFor(ip, now);
        if (secs0) { this.send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs0), retryAfter: secs0 }); return; }
        const code = normCode(msg.code);
        const r = this.rooms.get(code);
        const tok = String(msg.t == null ? '' : msg.t).trim();
        const ok = !!(r && code.length === CODE_LEN && r.inviteToken && safeEqualStr(tok, r.inviteToken));
        if (!ok) {
          const secs = this.recordFailure(ip, now);
          if (secs) { this.send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs), retryAfter: secs }); return; }
          // 토큰 누락/불일치/없는 방 모두 같은 응답(방 상세정보 비노출)
          this.send(ws, { type: 'roomInfo', code, ok: false, exists: false });
          return;
        }
        this.send(ws, Object.assign({ type: 'roomInfo', code }, roomInfo(r)));
        return;
      }

      /* ---- 방 만들기 (방장 = seat 0 · 이름 비우면 '방장') ---- */
      case 'createRoom': {
        // 판돈(P0): 클라이언트가 실어 보낸 money/stake/bet/ante 는 허용 목록 밖이면 거부하고,
        // 통과해도 좌석 판돈은 서버 지갑(wallet) 값만 쓴다.
        const stakeErr = stakeClaimError(msg);
        if (stakeErr) { this.send(ws, { type: 'error', code: stakeErr.code, message: stakeErr.message }); return; }
        const wr = this.walletFor(msg.wallet);
        if (wr.error) { this.send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
        if (room && me) this.handleLeave(ws, room, me, true);
        const w = wr.wallet;
        if (w.money <= 0) { this.send(ws, { type: 'error', code: 'BROKE', message: '보유 판돈이 0냥이에요 · 무료 충전 후 다시 시도해 주세요' }); return; }
        const start = engine.START_MONEY;
        const r = {
          code: this.code6(), inviteToken: randToken(), createdAt: Date.now(), updatedAt: Date.now(), status: 'waiting',
          ante: start, startMoney: start, pointValue: engine.POINT_VALUE, allowItems: true,
          players: [], g: null
        };
        const host = {
          token: randToken(), name: cleanName(msg.name, '방장'), seat: 0, ws: null, connected: true,
          money: w.money, free: walletFreeOf(w), wallet: w.id
        };
        r.players.push(host); this.rooms.set(r.code, r); this.bind(ws, r, host);
        this.send(ws, { type: 'room', room: roomPublic(r), you: youPayload(r, host), created: true });
        this.persistRoom(r);
        this.scheduleAlarm();
        return;
      }

      /* ---- 방 입장 (초대 링크 ?room=6자리&t=토큰 즉시 자동 입장) · 토큰 필수 ---- */
      case 'joinRoom': {
        const now = Date.now();
        const secs0 = this.blockedFor(ip, now);
        if (secs0) { this.send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs0), retryAfter: secs0 }); return; }
        // 판돈(P0): 클라이언트가 실어 보낸 money/stake/bet/ante 는 허용 목록 밖이면 즉시 거부
        const stakeErr = stakeClaimError(msg);
        if (stakeErr) { this.send(ws, { type: 'error', code: stakeErr.code, message: stakeErr.message }); return; }
        // 다른 방(로비 사전 생성 방 포함)에 붙어 있었다면 먼저 정리
        if (room && me) this.handleLeave(ws, room, me, true);
        const code = normCode(msg.code);
        const r = this.rooms.get(code);
        // 같은 플레이어 토큰으로 재입장(새로고침 등) — 본인 자리 복구
        let again = null;
        if (r && msg.token) { for (const p of r.players) { if (safeEqualStr(msg.token, p.token)) { again = p; break; } } }
        if (again) {
          this.bind(ws, r, again);
          const peer = peerOf(r, again);
          if (peer) this.send(peer.ws, { type: 'peer', connected: true, name: again.name });
          if (r.status === 'waiting') this.send(ws, { type: 'room', room: roomPublic(r), you: youPayload(r, again) });
          else this.sendState(ws, r, again.seat);
          return;
        }
        // 새 손님 입장은 방 비밀 토큰(초대 링크의 t)이 일치해야만 허용
        const invite = String(msg.t == null ? '' : msg.t).trim();
        const tokenOk = !!(r && code.length === CODE_LEN && r.inviteToken && safeEqualStr(invite, r.inviteToken));
        if (!r || !tokenOk) {
          const secs = this.recordFailure(ip, now);
          if (secs) { this.send(ws, { type: 'error', code: 'RATE_LIMITED', message: rateLimitMessage(secs), retryAfter: secs }); return; }
          // 토큰 누락/불일치/없는 방 모두 같은 메시지(방 존재 여부·상세정보 비노출 · 토큰 미노출)
          this.send(ws, { type: 'error', code: 'ROOM_NOT_FOUND', message: '입장 코드 ' + (code || '') + '인 방을 찾을 수 없어요 · 초대 링크를 다시 확인해 주세요' });
          return;
        }
        if (r.status !== 'waiting') { this.send(ws, { type: 'error', code: 'IN_PROGRESS', message: '이미 게임이 시작된 방이에요' }); return; }
        if (r.players.length >= 2) { this.send(ws, { type: 'error', code: 'ROOM_FULL', message: '방이 이미 가득 찼어요' }); return; }
        // 손님의 보유 판돈도 서버 지갑에서 발급·조회한다 (클라이언트 money 는 쓰지 않음)
        const wr = this.walletFor(msg.wallet);
        if (wr.error) { this.send(ws, { type: 'error', code: wr.error.code, message: wr.error.message }); return; }
        const w = wr.wallet;
        if (w.money <= 0) { this.send(ws, { type: 'error', code: 'BROKE', message: '보유 판돈이 0냥이에요 · 무료 충전 후 다시 시도해 주세요' }); return; }
        const guest = {
          token: randToken(), name: cleanName(msg.name, '손님'), seat: 1, ws: null, connected: true,
          money: w.money, free: walletFreeOf(w), wallet: w.id
        };
        r.players.push(guest); this.bind(ws, r, guest);
        this.broadcastRoom(r);
        this.persistRoom(r);
        return;
      }

      /* ---- 대기실: 이름 변경 (판돈·아이템은 고정 규칙) ---- */
      case 'roomUpdate': {
        if (!room || !me || room.status !== 'waiting') return;
        if (msg.name !== undefined) me.name = cleanName(msg.name, me.seat === 0 ? '방장' : '손님');
        room.updatedAt = Date.now();
        this.broadcastRoom(room);
        this.persistRoom(room);
        return;
      }

      /* ---- 대기실: 게임 시작(방장) — 게스트는 입장 즉시 준비 완료 ---- */
      case 'start': {
        if (!room || !me || room.status !== 'waiting') return;
        if (me.seat !== 0) { this.send(ws, { type: 'error', message: '방장만 시작할 수 있어요' }); return; }
        if (room.players.length < 2) { this.send(ws, { type: 'error', message: '손님이 입장하기를 기다리는 중이에요' }); return; }
        const guest = room.players.find(p => p.seat === 1);
        if (!guest.connected) { this.send(ws, { type: 'error', message: '손님 연결을 기다리는 중이에요' }); return; }
        room.updatedAt = Date.now();
        engine.startGame(room);
        this.flushUpdate(room);   // 첫 update(deal…) → 양쪽 클라이언트가 대국 화면으로 전환
        this.deletePersistedRoom(room.code);   // 대국 중 상태(제너레이터)는 복원 불가 → 대기실 메타 삭제
        this.scheduleAlarm();
        return;
      }

      /* ---- 재접속 (새로고침·일시 끊김) — 본인 플레이어 토큰 일치 시에만 ---- */
      case 'rejoin': {
        const code = normCode(msg.code);
        const r = this.rooms.get(code);
        let p = null;
        if (r && msg.token) { for (const x of r.players) { if (safeEqualStr(msg.token, x.token)) { p = x; break; } } }
        if (!r || !p) { this.send(ws, { type: 'rejoinFail', code: code || '' }); return; }
        this.bind(ws, r, p);
        const peer = peerOf(r, p);
        if (peer) this.send(peer.ws, { type: 'peer', connected: true, name: p.name });
        if (r.status === 'waiting') {
          this.send(ws, { type: 'room', room: roomPublic(r), you: youPayload(r, p), rejoined: true });
        } else {
          const seat = p.seat;
          this.send(ws, {
            type: 'update', resync: true,
            events: [{ t: 'sync', snap: engine.snapshotFor(r, seat) }],
            state: engine.snapshotFor(r, seat), pending: engine.pendingFor(r, seat)
          });
        }
        return;
      }

      /* ---- 대국 액션 ---- */
      case 'action': {
        if (!room || !me) { this.send(ws, { type: 'error', message: '방에 입장해 있지 않아요' }); return; }
        const res = engine.handleAction(room, me.seat, msg.action);
        this.syncRoomWallets(room);   // 정산·무료 충전으로 바뀐 보유 판돈을 서버 지갑에 즉시 반영
        if (res.peek) {
          this.send(ws, { type: 'peek', key: res.peek.key, left: res.peek.left, used: res.peek.used });
          return;
        }
        if (!res.ok) {
          this.send(ws, { type: 'error', message: res.error || '요청을 처리할 수 없어요' });
          if (room.status === 'playing' && room.g) this.sendState(ws, room, me.seat);
          return;
        }
        room.updatedAt = Date.now();
        if (res.noop) { this.sendState(ws, room, me.seat); return; }
        this.flushUpdate(room);
        return;
      }

      /* ---- 방 나가기 ---- */
      case 'leave': {
        if (room && me) this.handleLeave(ws, room, me, false);
        else this.send(ws, { type: 'left' });
        return;
      }
      default:
        return;
    }
  }

  handleLeave(ws, room, player, silent) {
    this.syncWallet(player);   // 방을 나가도 서버 지갑에 최신 보유 판돈이 남는다
    const idx = room.players.indexOf(player);
    if (idx >= 0) room.players.splice(idx, 1);
    player.ws = null; player.connected = false;
    // 소켓의 속도제한·IP 메타는 남겨 둔다 — 방에서 나간 뒤 같은 연결로 새 방을 다시 만들 수 있어야 한다 (server.js 와 동일)
    if (ws) { this.sockets.delete(ws); }
    if (!silent) this.send(ws, { type: 'left' });
    if (room.players.length === 0) {
      this.rooms.delete(room.code); this.deletePersistedRoom(room.code); this.scheduleAlarm();
      return;
    }
    room.updatedAt = Date.now();
    if (room.status === 'playing') {
      const rem = room.players[0];
      this.send(rem.ws, { type: 'opponentLeft', message: player.name + ' 님이 방을 나갔어요' });
      this.rooms.delete(room.code); this.deletePersistedRoom(room.code); this.scheduleAlarm();
      return;
    }
    // 대기실: 남은 사람이 방장이 된다 (기본 이름 '손님'이었다면 '방장'으로)
    const rem = room.players[0];
    rem.seat = 0;
    if (rem.name === '손님') rem.name = '방장';
    this.broadcastRoom(room);
    this.persistRoom(room);
  }

  onClose(ws) {
    this.openSockets.delete(ws);
    this.wsMeta.delete(ws);
    const b = this.sockets.get(ws) || null;
    this.sockets.delete(ws);
    if (b) {
      const room = this.rooms.get(b.code);
      if (room) {
        const p = room.players.find(x => x.token === b.token);
        if (p && p.ws === ws) {
          p.ws = null; p.connected = false; p.lastSeen = Date.now();
          room.updatedAt = Date.now();
          const peer = peerOf(room, p);
          if (peer) this.send(peer.ws, { type: 'peer', connected: false, name: p.name });
          this.persistRoom(room);
        }
      }
    }
    if (this.openSockets.size === 0) this.touchActive();   // 타이머 정지 + TTL 알람 예약
  }

  /* ---------------- 주기 작업: 국진 대기 자동 해제 · 방 청소 (server.js SWEEP_MS 루프와 동일) ---------------- */
  sweep(now = Date.now()) {
    this.pruneIpGuard(now);   // IP 실패 기록·만료 차단 정리
    let removed = 0;
    for (const room of [...this.rooms.values()]) {
      if (room.status === 'playing' && room.g) {
        if (engine.tick(room, now)) this.flushUpdate(room);
      }
      const anyConnected = room.players.some(p => p.connected);
      const idle = now - room.updatedAt;
      if (!anyConnected && ((room.status === 'waiting' && idle > WAIT_IDLE_MS) || idle > PLAY_IDLE_MS)) {
        this.syncRoomWallets(room);   // 방 정리 전 최신 보유 판돈을 지갑에 보존
        this.rooms.delete(room.code);
        this.deletePersistedRoom(room.code);
        removed++;
      }
    }
    this.pruneWallets(now);   // 30일 미사용 지갑 정리 (사용 중인 방 지갑은 유지)
    return removed;
  }
  touchActive() {
    if (this.openSockets.size > 0) {
      if (!this._sweepTimer) {
        this._sweepTimer = setInterval(() => {
          try { this.sweep(); } catch (e) { console.error('[room-do] sweep error', e); }
        }, SWEEP_MS);
      }
      if (this._alarmArmed) {
        this._alarmArmed = false;
        try { Promise.resolve(this.ctx.storage.deleteAlarm()).catch(() => { }); } catch (e) { }
      }
    } else if (this._sweepTimer) {
      clearInterval(this._sweepTimer); this._sweepTimer = null;
      this.scheduleAlarm();
    }
  }
  nextExpiry(now = Date.now()) {
    let next = null;
    for (const room of this.rooms.values()) {
      const anyConnected = room.players.some(p => p.connected);
      if (anyConnected) continue;
      const ttl = room.status === 'waiting' ? WAIT_IDLE_MS : PLAY_IDLE_MS;
      const exp = room.updatedAt + ttl + 500;
      if (next === null || exp < next) next = exp;
    }
    return next;
  }
  scheduleAlarm() {
    if (this.openSockets.size > 0) return Promise.resolve();   // 접속 중에는 2초 스윕 타이머가 정리
    const next = this.nextExpiry();
    try {
      if (next === null) {
        this._alarmArmed = false;
        return Promise.resolve(this.ctx.storage.deleteAlarm()).catch(() => { });
      }
      this._alarmArmed = true;
      return Promise.resolve(this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, next))).catch(() => { });
    } catch (e) { console.error('[room-do] alarm schedule error', e); return Promise.resolve(); }
  }
  /* DO 알람: 접속이 없는 방들의 TTL 정리 후 다음 만료 시각으로 다시 예약 */
  async alarm() {
    await this.ready();
    this.sweep();
    this._alarmArmed = false;
    await this.scheduleAlarm();
  }
}
