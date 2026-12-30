/* ============================================================
   Cloudflare 이식 코드 로컬 단위 테스트 (Node 20 · wrangler/workerd 없이 실행)
     실행: node cloudflare/test/room_do.test.mjs   (저장소 루트에서)
   - 실제 DurableObjectState / WebSocketPair 대신 최소 목(mock)을 주입해
     RoomDurableObject 의 프로토콜(createRoom·joinRoom·start·action·rejoin·leave)을
     기존 server.js 와 같은 메시지 흐름으로 검증한다.
   - 보안 패치: 6자리 방 코드 · 32자 비밀 초대 토큰 · 상수시간 비교 · 토큰 누락/불일치 시 정보 비노출 ·
     IP 실패 10회/10분 → 10분 차단(HTTP 429 + Retry-After) .
   - engine.mjs(ESM)가 루트 engine.js(CommonJS)와 같은 룰·같은 export 를 갖는지 검사한다.
   - worker.js 의 라우팅(/api/health · /api/* · /ws → DO 스텁 · ASSETS 폴백)을 검사한다.
   ※ 실제 Cloudflare 엣지 배포(wrangler deploy)·실 WebSocketPair·SQLite 저장소 동작은
     이 환경에서 실행할 수 없다 (CLOUDFLARE_MIGRATION_GUIDE.md 의 '검증 한계' 참고).
   ============================================================ */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoomDurableObject } from '../src/room-do.js';
import * as esmEngine from '../src/engine.mjs';
import worker from '../src/worker.js';

const ROOMS_INSTANCE_NAME = 'tazza-matgo-rooms-v1';   // worker.js 의 ROOMS.idFromName() 이름과 동일해야 함

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const cjsEngine = require(path.resolve(here, '..', '..', 'engine.js'));

let pass = 0, fail = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; fails.push(name); console.log('FAIL ' + name + (extra !== undefined ? ' | ' + JSON.stringify(extra).slice(0, 500) : '')); }
}
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
const HEX32 = /^[0-9a-f]{32}$/;
const JSON_HAS = (obj, needle) => JSON.stringify(obj).includes(needle);

/* ---------------- Durable Object 목 ---------------- */
class MockStorage {
  constructor(sharedMap) { this.map = sharedMap || new Map(); this.alarm = null; this.alarmDeleted = false; }
  async put(k, v) { this.map.set(k, JSON.parse(JSON.stringify(v))); }
  async get(k) { return this.map.has(k) ? JSON.parse(JSON.stringify(this.map.get(k))) : undefined; }
  async delete(k) { const had = this.map.delete(k); return had; }
  async list(opts = {}) { const out = new Map(); for (const [k, v] of this.map) if (!opts.prefix || k.startsWith(opts.prefix)) out.set(k, JSON.parse(JSON.stringify(v))); return out; }
  async setAlarm(t) { this.alarm = t; this.alarmDeleted = false; }
  async getAlarm() { return this.alarm; }
  async deleteAlarm() { this.alarm = null; this.alarmDeleted = true; }
}
class MockCtx {
  constructor(sharedMap) { this.storage = new MockStorage(sharedMap); }
  blockConcurrencyWhile(fn) { return Promise.resolve().then(fn); }
}
class FakeWs {
  constructor(name) { this.name = name; this.sent = []; this.listeners = {}; this.accepted = false; this.closed = false; this.closeCode = null; }
  accept() { this.accepted = true; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code, reason) { if (this.closed) return; this.closed = true; this.closeCode = code; queueMicrotask(() => (this.listeners.close || []).forEach(f => f({ code, reason }))); }
  receive(obj) { (this.listeners.message || []).forEach(f => f({ data: typeof obj === 'string' ? obj : JSON.stringify(obj) })); }
  ofType(t) { return this.sent.filter(m => m.type === t); }
  last() { return this.sent[this.sent.length - 1]; }
  clear() { this.sent = []; }
}
const roomReq = (code, token, ip) => {
  const q = token === undefined || token === null ? '' : ('?t=' + token);
  const headers = ip ? { 'CF-Connecting-IP': ip } : undefined;
  return new Request(`http://do/api/room/${code}${q}`, { headers });
};

async function main() {
  /* ================= 1) engine.mjs ↔ engine.js 동등성 ================= */
  const cjsKeys = Object.keys(cjsEngine).sort();
  const missing = cjsKeys.filter(k => !(k in esmEngine));
  check('engine.mjs export = engine.js export (누락 0)', missing.length === 0, missing);
  check('engine.mjs 룰 상수 동일 (DECK48 51장 · BONUS 3장 · START_MONEY · POINT_VALUE)',
    esmEngine.DECK48.length === 51 && cjsEngine.DECK48.length === 51 && esmEngine.BONUS_CARDS.length === 3 &&
    esmEngine.START_MONEY === cjsEngine.START_MONEY && esmEngine.POINT_VALUE === cjsEngine.POINT_VALUE && esmEngine.FREE_CHARGE_MAX === cjsEngine.FREE_CHARGE_MAX,
    { deck: esmEngine.DECK48.length, bonus: esmEngine.BONUS_CARDS.length });
  {
    // 같은 룸 모양에서 엔진 두 버전 모두 정상 시작·스냅샷 적색 처리되는지
    const mk = () => ({ code: '123456', status: 'waiting', pointValue: 100, startMoney: 10000000, allowItems: true, players: [{ token: 'a', name: '방장', seat: 0, money: 10000000, free: null }, { token: 'b', name: '손님', seat: 1, money: 10000000, free: null }], g: null });
    const r1 = mk(), r2 = mk();
    cjsEngine.startGame(r1); esmEngine.startGame(r2);
    const s2 = esmEngine.snapshotFor(r2, 0);
    check('engine.mjs startGame·snapshotFor·redact 동작 (상대 손패 비공개)',
      r2.status === 'playing' && s2.myHand.length === 10 && s2.oppHandCount === 10 && !('hands' in s2) &&
      typeof s2.floor.length === 'number' && r1.status === 'playing' && r2.status === 'playing', { my: s2.myHand.length, opp: s2.oppHandCount });
  }

  /* ================= 2) worker.js 라우팅 ================= */
  {
    const calls = [];
    const env = {
      ROOMS: {
        idFromName: (n) => ({ name: n }),
        get: (id) => ({ fetch: async (req) => { calls.push({ id: id.name, url: req.url, upgrade: req.headers.get('Upgrade') || '', ip: req.headers.get('x-tazza-client-ip') || '' }); return new Response(JSON.stringify({ proxied: true }), { status: 200 }); } })
      },
      ASSETS: {
        fetch: async (req) => {
          const u = new URL(req.url);
          if (u.pathname === '/' || u.pathname === '/index.html') return new Response('<html>index</html>', { status: 200, headers: { 'content-type': 'text/html' } });
          if (u.pathname === '/js/app.js') return new Response('js', { status: 200, headers: { 'content-type': 'application/javascript' } });
          return new Response('not found', { status: 404 });
        }
      }
    };
    const h = await worker.fetch(new Request('https://matgo.jinguni.com/api/health'), env);
    const hj = await h.json();
    check('worker: GET /api/health → 200 {"ok":true} (DO 호출 없음)', h.status === 200 && hj.ok === true && calls.length === 0, hj);
    const r = await worker.fetch(new Request('https://matgo.jinguni.com/api/room/123456?t=abc', { headers: { 'CF-Connecting-IP': '198.51.100.10' } }), env);
    check('worker: /api/room/:code?t= → ROOMS DO 스텁으로 전달 (+ CF-Connecting-IP 를 x-tazza-client-ip 로 전달)',
      r.status === 200 && calls.length === 1 && calls[0].id === ROOMS_INSTANCE_NAME && calls[0].url.endsWith('/api/room/123456?t=abc') && calls[0].ip === '198.51.100.10', calls);
    const wsReq = new Request('https://matgo.jinguni.com/ws', { headers: { Upgrade: 'websocket' } });
    const rw = await worker.fetch(wsReq, env);
    check('worker: /ws → ROOMS DO 스텁으로 전달 (Upgrade 헤더 유지)', rw.status === 200 && calls.length === 2 && calls[1].url.endsWith('/ws') && calls[1].upgrade.toLowerCase() === 'websocket', calls[1]);
    const ra = await worker.fetch(new Request('https://matgo.jinguni.com/api/stats'), env);
    check('worker: /api/stats → ROOMS DO 스텁으로 전달', ra.status === 200 && calls.length === 3 && calls[2].url.endsWith('/api/stats'));
    const rj = await worker.fetch(new Request('https://matgo.jinguni.com/js/app.js'), env);
    check('worker: 정적 자산(/js/app.js) → ASSETS 그대로 서빙', rj.status === 200 && (await rj.text()) === 'js');
    const rspa = await worker.fetch(new Request('https://matgo.jinguni.com/lobby/abc'), env);
    const spaTxt = await rspa.text();
    check('worker: 확장자 없는 미매칭 경로 → index.html SPA 폴백 + Cache-Control no-cache', rspa.status === 200 && spaTxt.includes('<html>index</html>') && rspa.headers.get('cache-control') === 'no-cache', rspa.headers.get('cache-control'));
    const r404 = await worker.fetch(new Request('https://matgo.jinguni.com/no.png'), env);
    check('worker: 없는 파일(.png) → 404 JSON', r404.status === 404 && (await r404.json()).ok === false);
    const noBind = await worker.fetch(new Request('https://matgo.jinguni.com/api/stats'), {});
    check('worker: ROOMS 바인딩 누락 시 500 JSON', noBind.status === 500 && (await noBind.json()).ok === false);
  }

  /* ================= 3) RoomDurableObject 프로토콜 ================= */
  const shared = new Map();
  const ctx = new MockCtx(shared);
  const do1 = new RoomDurableObject(ctx, {});
  await do1.ready();

  const hh = await do1.fetch(new Request('http://do/api/health'));
  check('DO: /api/health → {"ok":true}', hh.status === 200 && (await hh.json()).ok === true);
  const noUp = await do1.fetch(new Request('http://do/ws'));
  check('DO: /ws 업그레이드 헤더 없음 → 426', noUp.status === 426);
  const nf = await do1.fetch(roomReq('999999', undefined, '198.51.100.1'));
  const nfj = await nf.json();
  check('DO: 없는 방 /api/room/999999 (토큰 없음) → 404 {ok:false, exists:false}', nf.status === 404 && nfj.ok === false && nfj.exists === false && Object.keys(nfj).length === 2, nfj);

  const wsA = new FakeWs('A');
  do1.acceptSocket(wsA, '198.51.100.11');
  check('DO: acceptSocket → accept() 호출 · 스윕 타이머 가동', wsA.accepted === true && do1._sweepTimer !== null);
  wsA.receive({ type: 'peekRoom', code: '999998' });
  check('DO: peekRoom 없는 방 → roomInfo exists:false (상세 필드 없음)', wsA.last().type === 'roomInfo' && wsA.last().exists === false && !('host' in wsA.last()) && !('status' in wsA.last()), wsA.last());

  const walletA = 'a1'.repeat(16);   // 판돈 지갑 키(익명 32자 hex) — 금액은 보내지 않는다(서버가 발급)
  const walletB = 'b2'.repeat(16);
  wsA.receive({ type: 'createRoom', name: '할머니', wallet: walletA });
  const roomMsgA = wsA.ofType('room')[0];
  check('DO: createRoom → room(created) · 6자리 코드 · seat 0 · 플레이어 토큰 32자 · 초대 토큰 32자 별도 발급',
    !!roomMsgA && roomMsgA.created === true && /^\d{6}$/.test(roomMsgA.room.code) && roomMsgA.you.seat === 0 &&
    typeof roomMsgA.you.token === 'string' && HEX32.test(roomMsgA.you.token) &&
    typeof roomMsgA.you.inviteToken === 'string' && HEX32.test(roomMsgA.you.inviteToken) && roomMsgA.you.inviteToken !== roomMsgA.you.token &&
    roomMsgA.room.players[0].money === 10000000 && roomMsgA.you.wallet === walletA, roomMsgA && { code: roomMsgA.room.code, you: roomMsgA.you });
  check('DO: roomPublic 에 지갑 키(wallet)·inviteToken 없음 (본인 you 에만)', !JSON_HAS(roomMsgA.room, walletA) && !('wallet' in roomMsgA.room.players[0]));
  const code = roomMsgA.room.code, hostToken = roomMsgA.you.token, inviteToken = roomMsgA.you.inviteToken;
  check('DO: roomPublic 에 inviteToken 없음 (응답 어디에도 초대 토큰 미노출)', !JSON_HAS(roomMsgA.room, inviteToken) && !('inviteToken' in roomMsgA.room), Object.keys(roomMsgA.room));
  await tick(); // persistRoom(put) 마이크로태스크
  check('DO: createRoom → 저장소 room:<code> 영속 (inviteToken 포함)', shared.has('room:' + code) && shared.get('room:' + code).players.length === 1 && shared.get('room:' + code).inviteToken === inviteToken, [...shared.keys()]);

  const noTok = await do1.fetch(roomReq(code, undefined, '198.51.100.2'));
  const noTokJ = await noTok.json();
  check('DO: GET /api/room/:code 토큰 누락 → 404 · 방 상세정보(호스트·상태·인원) 비노출', noTok.status === 404 && noTokJ.ok === false && noTokJ.exists === false && !('host' in noTokJ) && !('status' in noTokJ) && !('guestJoined' in noTokJ), noTokJ);
  const badTok = await do1.fetch(roomReq(code, 'f'.repeat(32), '198.51.100.3'));
  const badTokJ = await badTok.json();
  check('DO: GET /api/room/:code 잘못된 토큰 → 404 · 상세정보 비노출 · 응답에 토큰/호스트 이름 없음', badTok.status === 404 && badTokJ.exists === false && !JSON_HAS(badTokJ, '할머니') && !JSON_HAS(badTokJ, 'f'.repeat(32)) && !JSON_HAS(badTokJ, inviteToken), badTokJ);
  const goodInfo = await do1.fetch(roomReq(code, inviteToken, '198.51.100.4'));
  const info = await goodInfo.json();
  check('DO: GET /api/room/:code + 일치 토큰 → 200 방 정보(host 이름·guestJoined false·status waiting) · 토큰 미노출', goodInfo.status === 200 && info.exists === true && info.host.name === '할머니' && info.guestJoined === false && info.status === 'waiting' && info.pointValue === 100 && !JSON_HAS(info, inviteToken), info);

  wsA.receive({ type: 'peekRoom', code });
  check('DO: peekRoom 토큰 누락 → exists:false · 상세정보 없음', wsA.last().type === 'roomInfo' && wsA.last().exists === false && !('host' in wsA.last()), wsA.last());
  wsA.receive({ type: 'peekRoom', code, t: '0'.repeat(32) });
  check('DO: peekRoom 잘못된 토큰 → exists:false · 상세정보 없음', wsA.last().type === 'roomInfo' && wsA.last().exists === false && !('host' in wsA.last()), wsA.last());
  wsA.receive({ type: 'peekRoom', code, t: inviteToken });
  check('DO: peekRoom 일치 토큰 → exists:true · hostConnected:true', wsA.last().type === 'roomInfo' && wsA.last().exists === true && wsA.last().hostConnected === true, wsA.last());

  /* 게스트 입장: 토큰 없이는 거부 */
  const wsB = new FakeWs('B');
  do1.acceptSocket(wsB, '198.51.100.12');
  wsB.receive({ type: 'joinRoom', code, name: '', wallet: walletB });
  const errNoTok = wsB.ofType('error').slice(-1)[0];
  check('DO: joinRoom 토큰 없음 → ROOM_NOT_FOUND · 방 정보/토큰 미노출 · room 메시지 없음',
    !!errNoTok && errNoTok.code === 'ROOM_NOT_FOUND' && !JSON_HAS(errNoTok, '할머니') && !JSON_HAS(errNoTok, inviteToken) && wsB.ofType('room').length === 0, errNoTok);
  wsB.receive({ type: 'joinRoom', code, t: 'a'.repeat(32), name: '', wallet: walletB });
  const errBadTok = wsB.ofType('error').slice(-1)[0];
  check('DO: joinRoom 잘못된 토큰 → ROOM_NOT_FOUND · 상세정보 미노출 · room 미발급', !!errBadTok && errBadTok.code === 'ROOM_NOT_FOUND' && !JSON_HAS(errBadTok, '할머니') && !JSON_HAS(errBadTok, 'a'.repeat(32)) && wsB.ofType('room').length === 0, errBadTok);

  wsB.clear(); wsA.clear();
  wsB.receive({ type: 'joinRoom', code, t: inviteToken, name: '', wallet: walletB });
  const roomMsgB = wsB.ofType('room')[0];
  check('DO: joinRoom 일치 토큰 → 손님 이름 기본값 "손님" · seat 1 · 양쪽에 room 브로드캐스트',
    !!roomMsgB && roomMsgB.you.seat === 1 && roomMsgB.you.name === '손님' && roomMsgB.room.players.length === 2 && wsA.ofType('room').some(m => m.room.players.length === 2), roomMsgB && roomMsgB.you);
  check('DO: 손님 응답에는 inviteToken 없음 · 손님에게 간 어떤 메시지에도 초대 토큰 미노출', !('inviteToken' in roomMsgB.you) && !JSON_HAS(wsB.sent, inviteToken), Object.keys(roomMsgB.you));
  check('DO: 방장 재브로드캐스트에는 inviteToken 유지', wsA.ofType('room').slice(-1)[0].you.inviteToken === inviteToken);
  await tick();
  check('DO: joinRoom → 저장소에 2명 기록', shared.get('room:' + code).players.length === 2);

  /* 가득 찬 방: 새 소켓이 토큰을 가지고도 ROOM_FULL */
  const wsX = new FakeWs('X');
  do1.acceptSocket(wsX, '198.51.100.13');
  wsX.receive({ type: 'joinRoom', code, t: inviteToken, name: '셋째', wallet: 'e5'.repeat(16) });
  check('DO: 만원인 방 joinRoom(토큰 일치) → ROOM_FULL error', wsX.sent.filter(m => m.type === 'error').some(m => m.code === 'ROOM_FULL'), wsX.sent.filter(m => m.type === 'error'));

  wsB.receive({ type: 'start' });
  check('DO: 손님 start → "방장만 시작할 수 있어요" error', wsB.ofType('error').some(m => m.message.includes('방장만')));
  wsA.receive({ type: 'roomUpdate', name: '방장님' });
  check('DO: roomUpdate → 이름 변경 양쪽 브로드캐스트', wsB.ofType('room').some(m => m.room.players[0].name === '방장님'));

  /* 재접속: 새 소켓으로 같은 토큰 → 자리 복구, 이전 소켓은 4001로 닫힘 */
  const wsA2 = new FakeWs('A2');
  do1.acceptSocket(wsA2, '198.51.100.11');
  wsA2.receive({ type: 'rejoin', code, token: hostToken });
  await tick();
  check('DO: rejoin(같은 토큰) → 방장 자리 복구(room.rejoined) · inviteToken 재전달 · 이전 소켓 4001 종료',
    wsA2.ofType('room').some(m => m.rejoined === true && m.you.seat === 0 && m.you.inviteToken === inviteToken) && wsA.closed === true && wsA.closeCode === 4001,
    { closed: wsA.closed, code: wsA.closeCode });

  /* 시작 → 딜 → 패 비공개 */
  wsA2.clear(); wsB.clear();
  wsA2.receive({ type: 'start' });
  const updA = wsA2.ofType('update')[0], updB = wsB.ofType('update')[0];
  check('DO: 방장 start → 양쪽 update(deal) 이벤트 · status playing', !!updA && !!updB && updA.events.some(e => e.t === 'deal') && updB.events.some(e => e.t === 'deal') && do1.rooms.get(code).status === 'playing', updA && updA.events.map(e => e.t));
  const stA = updA && updA.state, stB = updB && updB.state;
  check('DO: 딜 스냅샷 — 내 손패 10장(myHand)만 · 상대는 장수(oppHandCount)만 · hands 필드 없음',
    stA && stB && stA.myHand.length === 10 && stA.oppHandCount === 10 && stB.myHand.length === 10 && stB.oppHandCount === 10 && !('hands' in stA) && !('hands' in stB), stA && { my: stA.myHand.length, opp: stA.oppHandCount });
  const aKeys = new Set(stA.myHand), bKeys = new Set(stB.myHand);
  const leakedToB = [...aKeys].filter(k => bKeys.has(k));
  const q = (k) => '"' + k + '"';
  const leakB = stA.myHand.filter(k => JSON.stringify(updB).includes(q(k)));
  const leakA = stB.myHand.filter(k => JSON.stringify(updA).includes(q(k)));
  check('DO: 패 비공개 — 방장 손패 키가 손님 스냅샷·이벤트에 없음', leakedToB.length === 0 && leakB.length === 0 && leakA.length === 0, { leakedToB: leakedToB.length, leakB, leakA });
  check('DO: start 후 대기실 메타 삭제 (제너레이터 상태는 영속 불가)', !shared.has('room:' + code));

  /* 대국 액션: 차례인 쪽이 손패 1장 내기 — 단, 무작위 배분이 총통(같은 월 4장)이면 딜 직후 이미 정산(roundOver)이라 낼 차례가 없다 */
  if (stA.roundOver && stB.roundOver) {
    check('DO: 총통(손패 같은 월 4장) → 딜 직후 양쪽 즉시 정산(roundOver · settlement) · 낼 차례 없음(pending null)',
      stA.roundOver && stB.roundOver && !!stA.settlement && !!stB.settlement && updA.pending === null && updB.pending === null,
      { settlement: stA.settlement && stA.settlement.win });
  } else {
    const turn = stA.turn;
    const turnWs = turn === 0 ? wsA2 : wsB, turnSt = turn === 0 ? stA : stB;
    const playKey = turnSt.myHand.find(k => { const c = esmEngine.CARD_BY_KEY[k]; return c && !c.bonus; }) || turnSt.myHand[0];
    wsA2.clear(); wsB.clear();
    turnWs.receive({ type: 'action', action: { act: 'play', key: playKey } });
    const afterTurn = turnWs.ofType('update')[0];
    const otherWs = turn === 0 ? wsB : wsA2;
    const afterOther = otherWs.ofType('update')[0];
    // 무작위 배분에 따라 정상적으로 갈리는 갈래:
    //  - 같은 월 3장 → 흔들기 확인(shake) 대기(손패 10장 유지 · 상대 손패 그대로)
    //  - 폭탄(손패 3장+바닥 1장) → 3장 소진 후 폭탄 패 2장 보충(손패 9장) · 상대 손패 그대로
    const shookWait = !!(afterTurn && afterTurn.pending && afterTurn.pending.type === 'shake');
    const bombPlayed = !!(afterTurn && Array.isArray(afterTurn.events) && afterTurn.events.some(e => e && e.t === 'bombPlay'));
    const playHandled = !!afterTurn && (afterTurn.state.myHand.length === 9 || afterTurn.pending || bombPlayed);
    const oppSaw = !!afterOther && (afterOther.state.oppHandCount <= 9 || afterTurn.pending);
    check('DO: action(play) → 양쪽에 update 이벤트(손패 감소 또는 입력 대기)', playHandled && oppSaw, afterTurn && { hand: afterTurn.state.myHand.length, pending: afterTurn.pending, bombPlayed, shookWait });
  }

  /* 대국 중 leave → 상대 opponentLeft · 방 삭제 */
  wsB.receive({ type: 'leave' });
  await tick();
  check('DO: 대국 중 손님 leave → 방장 opponentLeft · 방 삭제 · 저장소 정리', wsA2.ofType('opponentLeft').length === 1 && !do1.rooms.has(code) && !shared.has('room:' + code), { left: wsA2.ofType('opponentLeft').length, rooms: do1.rooms.size });

  /* 통계 */
  const stats = await (await do1.fetch(new Request('http://do/api/stats'))).json();
  check('DO: /api/stats → 남은 방 0', stats.ok === true && stats.rooms === 0, stats);

  /* ================= 4) 대기실 영속 + DO 재기동(유휴 후 깨어남) 재접속 ================= */
  wsA2.clear(); wsA2.receive({ type: 'leave' });
  await tick();
  check('DO: 모든 소켓이 unbound 되어도 openSockets 에는 남아 있음(연결 유지 중)', do1.openSockets.size >= 1);

  const wsC = new FakeWs('C');
  do1.acceptSocket(wsC, '198.51.100.14');
  wsC.receive({ type: 'createRoom', name: '아버지', wallet: 'c3'.repeat(16) });
  const roomC = wsC.ofType('room')[0];
  const codeC = roomC.room.code, tokenC = roomC.you.token, inviteC = roomC.you.inviteToken;
  await tick();
  check('DO: 두 번째 대기실 생성 + 저장 (6자리 코드)', /^\d{6}$/.test(codeC) && do1.rooms.has(codeC) && shared.has('room:' + codeC));

  // DO 인스턴스 재생성 = 유휴로 내려갔다가 다음 요청에 깨어난 상황 (같은 storage)
  const do2 = new RoomDurableObject(new MockCtx(shared), {});
  await do2.ready();
  const infoC = await (await do2.fetch(roomReq(codeC, inviteC, '198.51.100.15'))).json();
  check('DO 재기동: 저장소에서 대기실 복원 → /api/room/:code(토큰 일치) exists:true·host 아버지', infoC.exists === true && infoC.host.name === '아버지' && infoC.hostConnected === false, infoC);
  const infoCNo = await do2.fetch(roomReq(codeC, undefined, '198.51.100.16'));
  check('DO 재기동: 토큰 없이 /api/room/:code → 404 (복원된 방도 비노출)', infoCNo.status === 404 && (await infoCNo.json()).exists === false);
  const wsD = new FakeWs('D');
  do2.acceptSocket(wsD, '198.51.100.14');
  wsD.receive({ type: 'rejoin', code: codeC, token: tokenC });
  const rej = wsD.ofType('room')[0];
  check('DO 재기동: 저장된 토큰으로 rejoin → 방장 자리 복구(rejoined · seat 0) · inviteToken 유지', !!rej && rej.rejoined === true && rej.you.seat === 0 && rej.you.name === '아버지' && rej.you.inviteToken === inviteC, rej && rej.you);

  /* ================= 5) IP 실패 차단 (10회 / 10분 → 429 + Retry-After) ================= */
  {
    const ipBad = '203.0.113.7';
    const wsBad = new FakeWs('bad');
    do2.acceptSocket(wsBad, ipBad);
    wsBad.receive({ type: 'peekRoom', code: codeC, t: 'b'.repeat(32) });   // 1회차 실패
    check('DO: 잘못된 토큰 peekRoom 1회차 → roomInfo exists:false (아직 차단 전)', wsBad.last().type === 'roomInfo' && wsBad.last().exists === false, wsBad.last());
    for (let i = 2; i <= 9; i++) wsBad.receive({ type: 'peekRoom', code: codeC, t: 'b'.repeat(32) });
    check('DO: 실패 9회까지는 일반 exists:false 응답', wsBad.last().type === 'roomInfo' && wsBad.last().exists === false, wsBad.last());
    wsBad.receive({ type: 'peekRoom', code: codeC, t: 'b'.repeat(32) });   // 10회차 → 차단
    const ten = wsBad.last();
    check('DO: 실패 10회 누적 → RATE_LIMITED · retryAfter(초)·한국어 안내', ten.type === 'error' && ten.code === 'RATE_LIMITED' && ten.retryAfter >= 590 && ten.retryAfter <= 600 && /시도가 너무 많아요/.test(ten.message), ten);
    wsBad.receive({ type: 'peekRoom', code: codeC, t: inviteC });   // 차단 중엔 올바른 토큰도 거부
    check('DO: 차단된 IP 는 올바른 토큰으로도 peekRoom 거부(RATE_LIMITED)', wsBad.last().type === 'error' && wsBad.last().code === 'RATE_LIMITED', wsBad.last());
    const wsBad2 = new FakeWs('bad2');
    do2.acceptSocket(wsBad2, ipBad);
    wsBad2.receive({ type: 'joinRoom', code: codeC, t: inviteC, name: 'x', wallet: walletB });
    check('DO: 차단된 IP 의 joinRoom 도 RATE_LIMITED', wsBad2.last().type === 'error' && wsBad2.last().code === 'RATE_LIMITED', wsBad2.last());

    // HTTP: /api/room/:code — 10회째 429 + Retry-After + 친절한 한국어 메시지
    const ipHttp = '203.0.113.9';
    let lastRes = null, lastJson = null;
    for (let i = 1; i <= 10; i++) {
      lastRes = await do2.fetch(roomReq(codeC, 'c'.repeat(32), ipHttp));
      lastJson = await lastRes.json();
      if (i < 10 && lastRes.status !== 404) check('DO: HTTP 실패 ' + i + '회차는 404', false, lastRes.status);
    }
    check('DO: HTTP /api/room/:code 실패 10회째 → 429 · Retry-After 헤더 · RATE_LIMITED · 한국어 안내',
      lastRes.status === 429 && Number(lastRes.headers.get('retry-after')) >= 590 && lastJson.code === 'RATE_LIMITED' && lastJson.retryAfter >= 590 && /시도가 너무 많아요/.test(lastJson.message) && !JSON_HAS(lastJson, inviteC), { status: lastRes.status, ra: lastRes.headers.get('retry-after'), body: lastJson });
    const blockedOk = await do2.fetch(roomReq(codeC, inviteC, ipHttp));
    check('DO: 차단 중 HTTP 올바른 토큰 → 429 + Retry-After', blockedOk.status === 429 && Number(blockedOk.headers.get('retry-after')) > 0 && (await blockedOk.json()).code === 'RATE_LIMITED');
    // 다른 IP 는 정상
    const otherIp = await do2.fetch(roomReq(codeC, inviteC, '203.0.113.10'));
    check('DO: 다른 IP 는 영향 없음 → 200', otherIp.status === 200);
    // 차단된 IP 의 /ws 업그레이드 → 429 + Retry-After (WebSocketPair 검사 전 차단)
    const wsBlocked = await do2.fetch(new Request('http://do/ws', { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': ipHttp } }));
    check('DO: 차단된 IP /ws 업그레이드 → HTTP 429 + Retry-After + 한국어 안내', wsBlocked.status === 429 && Number(wsBlocked.headers.get('retry-after')) > 0 && /시도가 너무 많아요/.test((await wsBlocked.json()).message));
    // 차단 만료 후 허용 (시간 경과 시뮬레이션)
    const g = do2.ipGuard.get(ipHttp);
    g.blockedUntil = Date.now() - 1;
    const afterBlock = await do2.fetch(roomReq(codeC, inviteC, ipHttp));
    check('DO: 차단 시간(10분) 경과 후에는 다시 허용', afterBlock.status === 200 && g.fails.length === 0, { status: afterBlock.status, fails: g.fails && g.fails.length });
    // 오래된 실패 기록은 10분 창 밖이면 정리
    const ipOld = '203.0.113.11';
    const old = { fails: [Date.now() - 11 * 60 * 1000, Date.now() - 11 * 60 * 1000], blockedUntil: 0 };
    do2.ipGuard.set(ipOld, old);
    do2.pruneIpGuard();
    check('DO: 10분 지난 실패 기록은 pruneIpGuard 에서 제거', !do2.ipGuard.has(ipOld));
    wsBad.close(1000, 'bye'); wsBad2.close(1000, 'bye');
    await tick(10); await tick(10);
  }

  /* ================= 6) TTL 알람 정리 ================= */
  wsD.close(1000, 'bye');
  await tick(10);
  await tick(10);
  const do2b = do2;
  check('DO: 마지막 소켓 종료 → 2초 타이머 정지 · TTL 알람 예약', do2b._sweepTimer === null && do2b._alarmArmed === true && do2b.ctx.storage.alarm !== null, { timerNull: do2b._sweepTimer === null, armed: do2b._alarmArmed, alarmSet: do2b.ctx.storage.alarm !== null, open: do2b.openSockets.size });

  // 대기실 TTL 30분: 저장된 updatedAt 을 31분 전으로 돌리고, 새 DO 가 알람을 받은 상황
  const metaOld = shared.get('room:' + codeC);
  metaOld.updatedAt = Date.now() - 31 * 60 * 1000;
  const do3 = new RoomDurableObject(new MockCtx(shared), {});
  await do3.ready();
  check('DO: 31분 지난 대기실은 복원 후 스윕에서 삭제 예정 상태', do3.rooms.has(codeC));
  await do3.alarm();
  await tick(10);
  check('DO 알람: 30분 무연결 대기실 정리 · 저장소 키 삭제 · 다음 알람 없음(null)', !do3.rooms.has(codeC) && !shared.has('room:' + codeC) && do3.ctx.storage.alarm === null, { rooms: do3.rooms.size, shared: [...shared.keys()], alarm: do3.ctx.storage.alarm });

  // 대국 2시간 TTL: 진행 중 방이 2시간 넘게 전원 끊김 → 삭제
  const ctxP = new MockCtx(new Map());
  const doP = new RoomDurableObject(ctxP, {});
  await doP.ready();
  const wsP1 = new FakeWs('P1'), wsP2 = new FakeWs('P2');
  doP.acceptSocket(wsP1, '198.51.100.21'); doP.acceptSocket(wsP2, '198.51.100.22');
  wsP1.receive({ type: 'createRoom', name: '방장', wallet: 'd4'.repeat(16) });
  const pRoom = wsP1.ofType('room')[0];
  const codeP = pRoom.room.code, inviteP = pRoom.you.inviteToken;
  wsP2.receive({ type: 'joinRoom', code: codeP, t: inviteP, name: '손님', wallet: 'f6'.repeat(16) });
  wsP1.receive({ type: 'start' });
  check('DO: TTL 테스트용 대국 시작', doP.rooms.get(codeP).status === 'playing');
  wsP1.close(1000, 'bye'); wsP2.close(1000, 'bye');
  await tick(10); await tick(10);
  const roomP = doP.rooms.get(codeP);
  roomP.updatedAt = Date.now() - (2 * 60 * 60 * 1000 + 1000);   // 2시간+1초 전 (연결 없음)
  doP.sweep();
  check('DO: 대국 2시간 무연결 방 정리', !doP.rooms.has(codeP) && doP.rooms.size === 0, { rooms: doP.rooms.size });
  // 30분 미만 대기실은 유지되는지
  const doW = new RoomDurableObject(new MockCtx(new Map()), {});
  await doW.ready();
  const wsW = new FakeWs('W'); doW.acceptSocket(wsW, '198.51.100.23');
  wsW.receive({ type: 'createRoom', name: '방장', wallet: '07'.repeat(16) });
  const codeW = wsW.ofType('room')[0].room.code;
  wsW.close(1000, 'bye'); await tick(10); await tick(10);
  doW.rooms.get(codeW).updatedAt = Date.now() - 10 * 60 * 1000;   // 10분 전 → 아직 유지
  doW.sweep();
  check('DO: 10분 무연결 대기실은 유지 (30분 미만)', doW.rooms.has(codeW));
  // cleanup: 남은 타이머 정리
  for (const d of [do1, do2, doP, doW]) { if (d._sweepTimer) { clearInterval(d._sweepTimer); d._sweepTimer = null; } }

  /* ================= 7) P0 판돈 — 서버 발급 지갑 · 허용 목록 검증 ================= */
  {
    const sharedS = new Map();
    const doS = new RoomDurableObject(new MockCtx(sharedS), {});
    await doS.ready();
    const W1 = '1a'.repeat(16), W2 = '2b'.repeat(16), W3 = '3c'.repeat(16);
    const ipS = '198.51.100.31';

    /* 7-1) 비정상 판돈은 방 생성 자체가 거부된다 (JSON 으로 보낼 수 있는 모든 유형) */
    const badValues = [
      ['1조(1000000000000)', 1000000000000], ['1000조', 1e15], ['음수(-100)', -100], ['소수(1000.5)', 1000.5],
      ['문자열("10000000")', '10000000'], ['문자열("abc")', 'abc'], ['빈 문자열', ''], ['불리언', true],
      ['객체', {}], ['배열', [10000000]], ['null(NaN·Infinity 가 JSON 이 된 값)', null], ['허용 목록 밖 500만', 5000000], ['임의 큰 수 1억', 100000000]
    ];
    let badBlocked = 0;
    for (const [label, v] of badValues) {
      const ws = new FakeWs('bad');
      doS.acceptSocket(ws, ipS);
      ws.receive({ type: 'createRoom', name: '플레이어1', wallet: W1, money: v });
      const e = ws.ofType('error').slice(-1)[0];
      const blocked = !!e && e.code === 'STAKE_NOT_ALLOWED' && ws.ofType('room').length === 0 && /허용되지 않는 판돈/.test(e.message || '');
      if (blocked) badBlocked++; else console.log('  [P0] createRoom 미차단 값:', label, JSON.stringify(ws.sent).slice(0, 200));
      ws.close(1000, 'bye');
    }
    check('DO P0: createRoom 비정상 판돈 ' + badValues.length + '종(1조·음수·문자열·null·임의 큰 수 등) 전부 STAKE_NOT_ALLOWED 거부 · 방 미생성',
      badBlocked === badValues.length && doS.rooms.size === 0, { badBlocked, total: badValues.length, rooms: doS.rooms.size });
    {
      const wsRaw = new FakeWs('raw');
      doS.acceptSocket(wsRaw, ipS);
      wsRaw.receive('{"type":"createRoom","name":"플레이어1","wallet":"' + W1 + '","money":NaN}');
      check('DO P0: JSON 에 NaN 을 직접 써 보내도 파싱 실패로 무시 · 방 미생성', wsRaw.ofType('room').length === 0 && doS.rooms.size === 0);
      wsRaw.close(1000, 'bye');
    }
    /* 7-2) stake · bet · ante · pointValue 필드도 같은 허용 목록으로 거부 */
    {
      const ws = new FakeWs('fields'); doS.acceptSocket(ws, ipS);
      const bads = [{ stake: 1000000000000 }, { bet: 1000000000000 }, { ante: 123 }, { pointValue: 999 }, { stake: '10000000' }, { bet: -1 }];
      let n = 0;
      for (const f of bads) {
        ws.clear();
        ws.receive(Object.assign({ type: 'createRoom', name: '플레이어1', wallet: W1 }, f));
        const e = ws.ofType('error').slice(-1)[0];
        if (e && e.code === 'STAKE_NOT_ALLOWED' && ws.ofType('room').length === 0) n++;
      }
      check('DO P0: stake·bet·ante·pointValue 조작(' + bads.length + '종) 전부 STAKE_NOT_ALLOWED 거부', n === bads.length && doS.rooms.size === 0, { n, total: bads.length });
      ws.clear();
      ws.receive({ type: 'createRoom', name: '플레이어1', wallet: 'not-a-wallet' });
      check('DO P0: 형식이 틀린 지갑 키(wallet) → INVALID_WALLET 거부', (ws.ofType('error').slice(-1)[0] || {}).code === 'INVALID_WALLET' && doS.rooms.size === 0, ws.ofType('error').slice(-1)[0]);
      ws.close(1000, 'bye');
    }

    /* 7-3) 정상 — 지갑 키만 보낸 createRoom 통과 · 서버가 판돈 10,000,000냥 발급·영속 */
    const wsHost = new FakeWs('host'); doS.acceptSocket(wsHost, '198.51.100.32');
    wsHost.receive({ type: 'createRoom', name: '플레이어1', wallet: W1 });
    let hostRoom = wsHost.ofType('room').slice(-1)[0];
    check('DO P0: 정상 — 지갑 키만 보낸 createRoom 통과 · 서버 발급 판돈 10,000,000냥 · you.wallet 회신',
      !!hostRoom && hostRoom.room.players[0].money === 10000000 && hostRoom.you.wallet === W1 && /^\d{6}$/.test(hostRoom.room.code), hostRoom && hostRoom.room.players);
    await tick();
    check('DO P0: 지갑이 저장소에 영속 (wallet:<id> · money 10000000)', sharedS.has('wallet:' + W1) && sharedS.get('wallet:' + W1).money === 10000000, [...sharedS.keys()].filter(k => k.startsWith('wallet:')));
    check('DO P0: 방 응답(roomPublic·roomInfo)에 지갑 키 없음', !JSON_HAS(hostRoom.room, W1) && !JSON_HAS(hostRoom.room.players[0], W1));

    /* 7-4) 허용 티어(10,000,000 · 0) 주장은 통과하되 좌석 판돈은 서버 지갑 값 */
    wsHost.clear();
    wsHost.receive({ type: 'createRoom', name: '플레이어1', wallet: W1, money: 10000000 });
    hostRoom = wsHost.ofType('room').slice(-1)[0];
    check('DO P0: 정상 허용 판돈(10,000,000) createRoom 통과', !!hostRoom && hostRoom.room.players[0].money === 10000000, hostRoom && hostRoom.room.players);
    wsHost.clear();
    wsHost.receive({ type: 'createRoom', name: '플레이어1', wallet: W1, money: 0 });
    hostRoom = wsHost.ofType('room').slice(-1)[0];
    check('DO P0: money:0 을 주장해도 좌석 판돈은 서버 지갑 값 10,000,000 (클라이언트 신고값 무시)', !!hostRoom && hostRoom.room.players[0].money === 10000000, hostRoom && hostRoom.room.players);

    /* 7-5) joinRoom — 비정상 판돈 거부 · 정상 손님도 서버 지갑 판돈 */
    const codeS = hostRoom.room.code, inviteS = hostRoom.you.inviteToken;
    const wsBadJoin = new FakeWs('badjoin'); doS.acceptSocket(wsBadJoin, '198.51.100.33');
    wsBadJoin.receive({ type: 'joinRoom', code: codeS, t: inviteS, name: '플레이어2', wallet: W2, money: 1000000000000 });
    check('DO P0: joinRoom 1조 판돈 주장 → STAKE_NOT_ALLOWED · 좌석 미배정(players 1명 유지)',
      (wsBadJoin.ofType('error').slice(-1)[0] || {}).code === 'STAKE_NOT_ALLOWED' && doS.rooms.get(codeS).players.length === 1, wsBadJoin.sent);
    wsBadJoin.receive({ type: 'joinRoom', code: codeS, t: inviteS, name: '플레이어2', wallet: W2, money: -5 });
    check('DO P0: joinRoom 음수 판돈 주장 → STAKE_NOT_ALLOWED · 좌석 미배정',
      (wsBadJoin.ofType('error').slice(-1)[0] || {}).code === 'STAKE_NOT_ALLOWED' && doS.rooms.get(codeS).players.length === 1);
    wsBadJoin.close(1000, 'bye');
    const wsGuest = new FakeWs('guest'); doS.acceptSocket(wsGuest, '198.51.100.34');
    wsGuest.receive({ type: 'joinRoom', code: codeS, t: inviteS, name: '플레이어2', wallet: W2 });
    const gRoom = wsGuest.ofType('room').slice(-1)[0];
    check('DO P0: joinRoom 정상 — 손님 판돈도 서버 지갑 발급 10,000,000냥 · you.wallet 회신',
      !!gRoom && gRoom.you.seat === 1 && gRoom.room.players[1].money === 10000000 && gRoom.you.wallet === W2, gRoom && gRoom.room.players);
    check('DO P0: 상대 지갑 키 비노출 (손님 메시지에 방장 지갑 없음 · 방장 메시지에 손님 지갑 없음)',
      !JSON_HAS(wsGuest.sent, W1) && !JSON_HAS(wsHost.sent, W2), { toGuest: wsGuest.sent.length, toHost: wsHost.sent.length });

    /* 7-6) 정산 등으로 좌석 판돈이 바뀌면 서버 지갑에 반영되고, 다시 방을 만들어도 그 값이 기준 */
    wsGuest.receive({ type: 'leave' });
    doS.rooms.get(codeS).players[0].money = 7777777;   // 정산 결과 시뮬레이션
    wsHost.receive({ type: 'leave' });
    wsHost.close(1000, 'bye');
    await tick();
    check('DO P0: 방을 나가면 좌석 판돈이 서버 지갑에 동기화(wallet 7,777,777 · 저장소 반영)',
      doS.wallets.get(W1).money === 7777777 && sharedS.get('wallet:' + W1).money === 7777777, doS.wallets.get(W1));
    // leave 뒤 같은 소켓은 wsMeta 가 삭제되어 더 이상 메시지를 받지 않으므로 새 소켓으로 다시 접속
    const wsHost2 = new FakeWs('host2'); doS.acceptSocket(wsHost2, '198.51.100.32');
    wsHost2.receive({ type: 'createRoom', name: '플레이어1', wallet: W1, money: 10000000 });
    hostRoom = wsHost2.ofType('room').slice(-1)[0];
    check('DO P0: 다시 createRoom 해도 좌석 판돈은 서버 지갑 7,777,777 (10,000,000 주장으로 되돌릴 수 없음)',
      !!hostRoom && hostRoom.room.players[0].money === 7777777, hostRoom && hostRoom.room.players);
    wsHost2.receive({ type: 'leave' });
    wsHost2.close(1000, 'bye');

    /* 7-7) 지갑 조회 · 로비 무료 충전(하루 3회 · 서버 지갑 기준) · freeUsed 무시 */
    const wsW3 = new FakeWs('w3'); doS.acceptSocket(wsW3, '198.51.100.35');
    wsW3.receive({ type: 'walletGet', wallet: W3 });
    let wMsg = wsW3.ofType('wallet').slice(-1)[0];
    check('DO P0: walletGet → 서버 발급 지갑(money 10,000,000 · freeLeft 3) · 새 지갑이면 서버가 직접 발급',
      !!wMsg && wMsg.ok === true && wMsg.money === 10000000 && wMsg.freeLeft === 3 && wMsg.wallet === W3, wMsg);
    wsW3.receive({ type: 'walletFreeCharge', wallet: W3 });
    wMsg = wsW3.ofType('wallet').slice(-1)[0];
    check('DO P0: 판돈이 남아 있으면 로비 무료 충전 거부(NOT_BROKE)', wMsg.ok === false && wMsg.code === 'NOT_BROKE' && wMsg.money === 10000000, wMsg);
    doS.wallets.get(W3).money = 0;   // 오링 상태 시뮬레이션
    const freeSeq = [];
    for (let i = 1; i <= 3; i++) {
      wsW3.receive({ type: 'walletFreeCharge', wallet: W3 });
      const m = wsW3.ofType('wallet').slice(-1)[0];
      freeSeq.push({ ok: m.ok, charged: m.charged, money: m.money, freeLeft: m.freeLeft });
      if (i < 3) doS.wallets.get(W3).money = 0;
    }
    check('DO P0: 오링 로비 무료 충전 3회 — 매번 10,000,000냥 충전 · freeLeft 2→1→0',
      freeSeq.every(x => x.ok === true && x.charged === true && x.money === 10000000) && freeSeq[0].freeLeft === 2 && freeSeq[1].freeLeft === 1 && freeSeq[2].freeLeft === 0, freeSeq);
    doS.wallets.get(W3).money = 0;
    wsW3.receive({ type: 'walletFreeCharge', wallet: W3 });
    wMsg = wsW3.ofType('wallet').slice(-1)[0];
    check('DO P0: 무료 충전 4회째 → FREE_LIMIT 거부 · 판돈 0 유지', wMsg.ok === false && wMsg.code === 'FREE_LIMIT' && doS.wallets.get(W3).money === 0, wMsg);
    doS.wallets.get(W3).money = 10000000;
    wsW3.clear();
    wsW3.receive({ type: 'createRoom', name: '플레이어1', wallet: W3, freeUsed: 0 });   // 클라이언트가 무료 충전 횟수를 0으로 신고
    const w3Room = wsW3.ofType('room').slice(-1)[0];
    const w3Seat = w3Room && doS.rooms.get(w3Room.room.code) && doS.rooms.get(w3Room.room.code).players[0];
    check('DO P0: 클라이언트 freeUsed:0 신고 무시 — 서버 지갑의 오늘 사용 3회가 그대로 좌석에 반영', !!w3Seat && w3Seat.free && w3Seat.free.used === 3, w3Seat && w3Seat.free);
    wsW3.receive({ type: 'leave' });
    wsW3.clear();
    wsW3.receive({ type: 'walletGet', wallet: '8e'.repeat(16) });
    check('DO P0: 방에서 나간 뒤에도 같은 소켓으로 다음 메시지 정상 처리(leave 후 재이용 — server.js 와 동일)', (wsW3.ofType('wallet').slice(-1)[0] || {}).ok === true && wsW3.ofType('wallet').slice(-1)[0].money === 10000000, wsW3.ofType('wallet').slice(-1)[0]);
    wsW3.close(1000, 'bye');
    await tick();

    /* 7-8) DO 재기동(유휴 후 깸) 후에도 서버 지갑이 복원된다 */
    const doS2 = new RoomDurableObject(new MockCtx(sharedS), {});
    await doS2.ready();
    const wsR = new FakeWs('restart'); doS2.acceptSocket(wsR, '198.51.100.36');
    wsR.receive({ type: 'walletGet', wallet: W3 });
    const rMsg = wsR.ofType('wallet').slice(-1)[0];
    check('DO P0: 재기동 후에도 지갑 복원 (W3: money 10,000,000 · 무료 충전 3회 사용 → freeLeft 0)',
      !!rMsg && rMsg.money === 10000000 && rMsg.freeLeft === 0, rMsg);
    wsR.receive({ type: 'walletGet', wallet: W1 });
    check('DO P0: 재기동 후 W1 지갑도 복원 (7,777,777)', (wsR.ofType('wallet').slice(-1)[0] || {}).money === 7777777, wsR.ofType('wallet').slice(-1)[0]);

    /* 7-9) 30일 미사용 지갑은 스윕에서 정리 (사용 중인 방 지갑은 유지) */
    const W4 = '9d'.repeat(16);
    wsR.receive({ type: 'walletGet', wallet: W4 });   // 새 지갑 W4 (방에 없음) — doS2 지갑으로 생성
    await tick();
    doS2.wallets.get(W4).updatedAt = Date.now() - 31 * 24 * 60 * 60 * 1000;
    await tick();
    doS2.sweep();
    await tick();
    check('DO P0: 30일 지난 미사용 지갑은 sweep 에서 삭제 · 저장소 키도 삭제', !doS2.wallets.has(W4) && !sharedS.has('wallet:' + W4), { wallet: doS2.wallets.has(W4), stored: sharedS.has('wallet:' + W4) });
    check('DO P0: 최근 사용한 지갑(W1·W3)은 유지', doS2.wallets.has(W1) && doS2.wallets.has(W3));

    wsR.close(1000, 'bye');
    await tick(10);
    for (const d of [doS, doS2]) { if (d._sweepTimer) { clearInterval(d._sweepTimer); d._sweepTimer = null; } }
  }

  console.log(`\n=== CLOUDFLARE PORT TESTS: ${pass}/${pass + fail} PASS, ${fail} FAIL ===`);
  if (fail) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });
