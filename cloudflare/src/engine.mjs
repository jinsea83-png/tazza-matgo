/* AUTO-GENERATED from ../../../engine.js by cloudflare/scripts/sync-engine.mjs — do not edit directly.
   Same rule code as root engine.js; only the final CommonJS export line is converted to ESM `export`. */
/* ============================================================
   타짜의 한판 (19+) — 2인 전용 · 어르신 초간단 실시간 맞고 엔진
   기존 2단계 엔진(규칙·점수·폭탄·흔들기·국진·정산)을 그대로 유지하되,
   모든 상태는 서버가 소유하고 각 플레이어에게는 자기 손패만 내려준다.
   - 2인 실시간 대전 전용 (1인 COM 없음 · 캐릭터/아바타 없음)
   - 흐름은 제너레이터(pump)로 진행: emit(이벤트+스냅샷) / wait(입력 대기)
   - 이벤트마다 '받는 사람 기준으로 비밀을 지운 스냅샷'을 붙여 전송
   ============================================================ */
'use strict';

/* ---------------- 덱 51장 = 기존 48장 + 보너스 패 3장 (art.js와 동일 정의) ----------------
   보너스 패: 보너스 쌍피 2장(각 2피) · 보너스 3피 1장(3피) — month 0(어느 달과도 짝 없음), kind 'pi', bonus = 피 값 */
const RIB_OF = { 1: 'h', 2: 'h', 3: 'h', 4: 'g', 5: 'g', 7: 'g', 6: 'c', 9: 'c', 10: 'c', 12: 'x' };
const PI_COUNT = { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2, 10: 2, 11: 3, 12: 1 };
const BONUS_CARDS = [
  { key: 'bonus:pi2:1', month: 0, kind: 'pi', piIdx: 6, dbl: true, bonus: 2, piVal: 2 },
  { key: 'bonus:pi2:2', month: 0, kind: 'pi', piIdx: 7, dbl: true, bonus: 2, piVal: 2 },
  { key: 'bonus:pi3:1', month: 0, kind: 'pi', piIdx: 8, dbl: true, bonus: 3, piVal: 3 }
];
const BONUS_KEYS = BONUS_CARDS.map(c => c.key);
const DECK48 = (() => {
  const d = [];
  [1, 3, 8, 11, 12].forEach(m => d.push({ key: m + ':gwang', month: m, kind: 'gwang' }));
  [2, 4, 5, 6, 7, 8, 9, 10, 12].forEach(m => d.push({ key: m + ':yeol', month: m, kind: 'yeol' }));
  [1, 2, 3, 4, 5, 6, 7, 9, 10, 12].forEach(m => d.push({ key: m + ':tti:' + RIB_OF[m], month: m, kind: 'tti', ribbon: RIB_OF[m] }));
  for (let m = 1; m <= 12; m++) for (let i = 1; i <= PI_COUNT[m]; i++) {
    const dbl = (m === 12) || (m === 11 && i === 2);
    d.push({ key: m + ':pi:' + i, month: m, kind: 'pi', piIdx: i, dbl, piVal: dbl ? 2 : 1 });
  }
  BONUS_CARDS.forEach(c => d.push(Object.assign({}, c)));
  d.forEach((c, i) => c.idx = i);
  return d;
})();
const DECK51 = DECK48;   // 덱 전체(51장) 별칭
const CARD_BY_KEY = {};
DECK48.forEach(c => { CARD_BY_KEY[c.key] = c; });

/* ---------------- 판돈 고정 규칙 ----------------
   - 점당 100냥 고정 · 각자 보유 판돈(기본 1,000만 냥)으로 대국 · 오링 시 하루 3회 1,000만 냥 무료 충전
   - 판돈(안테) 선택은 없고, 보유 판돈은 각 플레이어의 기기에 저장된 값을 방 입장 시 받아 좌석별로 반영한다. */
const START_MONEY = 10000000;          // 기본 보유 판돈 · 무료 충전 금액 (1,000만 냥)
const FREE_CHARGE_AMOUNT = 10000000;   // 오링 무료 충전 금액 (1,000만 냥)
const POINT_VALUE = 100;               // 점당 100냥 고정
const FREE_CHARGE_MAX = 3;             // 하루 무료 충전 횟수
const MONEY_MAX = 1000000000000;       // 보유 판돈 안전 상한 (1조 냥)
const ANTE_PRESETS = [{ money: START_MONEY, point: POINT_VALUE }];
const THRESHOLD = 7;
const ROUND_ITEM_MAX = 3;

function antePoint() { return POINT_VALUE; }
function card(k) { return CARD_BY_KEY[k]; }
function monthOf(k) { const c = CARD_BY_KEY[k]; return c ? c.month : 0; }
function isBombPassKey(k) { const c = CARD_BY_KEY[k]; return !!(c && c.bombPass); }
function isBonusCard(c) { return !!(c && c.bonus); }
function isBonusKey(k) { const c = CARD_BY_KEY[k]; return !!(c && c.bonus); }
function isKukjinCard(c) { return !!(c && c.kind === 'yeol' && c.month === 9); }
function isKukjinKey(k) { return isKukjinCard(CARD_BY_KEY[k]); }

let _bpSeq = 0;
function makeBombPass() {
  const key = 'bp:' + (++_bpSeq);
  CARD_BY_KEY[key] = { key, month: 99, kind: 'bombpass', bombPass: true };
  return key;
}
const KIND_RANK = { gwang: 4, yeol: 3, tti: 2, pi: 1, bombpass: 0 };
function sortKeys(keys) {
  return keys.slice().sort((a, b) => {
    const A = card(a), B = card(b);
    if (!A || !B) return 0;
    const am = A.bonus ? 99 : A.month, bm = B.bonus ? 99 : B.month;
    return am - bm || KIND_RANK[B.kind] - KIND_RANK[A.kind] || (A.piIdx || 0) - (B.piIdx || 0);
  });
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function todayKey(d = new Date()) {
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  return k.toISOString().slice(0, 10);
}
function ev(room, name, data) { room.g.log.push(Object.assign({ name, round: room.g.round, at: Date.now() }, data || {})); if (room.g.log.length > 200) room.g.log.shift(); }

/* ---------------- 점수 (1단계와 동일) ---------------- */
function effKind(g, c, seat) { return (isKukjinCard(c) && g.kukjinPi[seat]) ? 'pi' : c.kind; }
function effPiVal(g, c, seat) { return (isKukjinCard(c) && g.kukjinPi[seat]) ? 2 : (c.piVal || 0); }
function hasKukjin(room, seat) { const e = room.g.eaten[seat]; return e.some(isKukjinKey); }
function scoreBreakdown(room, seat) {
  const g = room.g;
  const e = g.eaten[seat].map(card).filter(Boolean);
  const gwang = e.filter(c => effKind(g, c, seat) === 'gwang');
  const yeol = e.filter(c => effKind(g, c, seat) === 'yeol');
  const tti = e.filter(c => effKind(g, c, seat) === 'tti');
  const pis = e.filter(c => effKind(g, c, seat) === 'pi');
  const items = [];
  const gc = gwang.length;
  if (gc >= 3) {
    if (gc === 5) items.push({ name: '광', pts: 15, detail: '5광' });
    else if (gc === 4) items.push({ name: '광', pts: 4, detail: '4광' });
    else if (gwang.some(c => c.month === 12)) items.push({ name: '광', pts: 2, detail: '3광(비광 포함)' });
    else items.push({ name: '광', pts: 3, detail: '3광' });
  }
  const yc = yeol.length;
  if (yc >= 5) items.push({ name: '열', pts: yc - 4, detail: yc + '장' });
  const godeuli = [2, 4, 8].every(m => yeol.some(c => c.month === m));
  if (godeuli) items.push({ name: '고도리', pts: 5, detail: '2·4·8월 열' });
  const tc = tti.length;
  if (tc >= 5) items.push({ name: '띠', pts: tc - 4, detail: tc + '장' });
  const hong = [1, 2, 3].every(m => tti.some(c => c.month === m && c.ribbon === 'h'));
  const cheong = [6, 9, 10].every(m => tti.some(c => c.month === m && c.ribbon === 'c'));
  const cho = [4, 5, 7].every(m => tti.some(c => c.month === m && c.ribbon === 'g'));
  if (hong) items.push({ name: '홍단', pts: 3, detail: '1·2·3월 띠' });
  if (cheong) items.push({ name: '청단', pts: 3, detail: '6·9·10월 띠' });
  if (cho) items.push({ name: '초단', pts: 3, detail: '4·5·7월 띠' });
  const piSum = pis.reduce((a, c) => a + effPiVal(g, c, seat), 0);
  if (piSum >= 10) items.push({ name: '피', pts: piSum - 9, detail: piSum + '피(쌍피·보너스 패 포함)' });
  const raw = items.reduce((a, i) => a + i.pts, 0);
  return { items, raw, gwangCount: gc, yeolCount: yc, ttiCount: tc, piSum, godeuli, hong, cheong, cho };
}
function applyGo(raw, gc) {
  if (gc <= 0) return { score: raw, desc: '고 없음' };
  if (gc === 1) return { score: raw + 1, desc: '1고 +1점' };
  if (gc === 2) return { score: raw + 2, desc: '2고 +2점' };
  const m = Math.pow(2, gc - 2);
  return { score: raw * m, desc: gc + '고 ×' + m };
}
function currentScore(room, seat) { return applyGo(scoreBreakdown(room, seat).raw, room.g.goCount[seat] || 0).score; }
function jokboFlags(room, seat) { const b = scoreBreakdown(room, seat); return { godeuli: b.godeuli, hong: b.hong, cheong: b.cheong, cho: b.cho }; }
function othersOf(seat) { return seat === 0 ? [1] : [0]; }

/* ---------------- 족보 임박(비상) 판정 ----------------
   초단(4·5·7월 띠)·홍단(1·2·3월 띠)·청단(6·9·10월 띠)·고도리(2·4·8월 열)
   - 상대가 그 족보 2장을 모았고(1장만 남음), 내가 그 족보 패를 1장도 먹지 않았을 때만 경고 */
const JOKBO_SETS = {
  cho: { label: '초단', kind: 'tti', ribbon: 'g', months: [4, 5, 7] },
  hong: { label: '홍단', kind: 'tti', ribbon: 'h', months: [1, 2, 3] },
  cheong: { label: '청단', kind: 'tti', ribbon: 'c', months: [6, 9, 10] },
  godeuli: { label: '고도리', kind: 'yeol', months: [2, 4, 8] }
};
function jokboSetCount(room, seat, kind) {
  const def = JOKBO_SETS[kind]; if (!def) return 0;
  const g = room.g;
  const e = g.eaten[seat].map(card).filter(Boolean);
  return def.months.filter(m => e.some(c => effKind(g, c, seat) === def.kind && c.month === m && (def.kind !== 'tti' || c.ribbon === def.ribbon))).length;
}
function jokboSetProgress(room, seat) {
  const out = {};
  Object.keys(JOKBO_SETS).forEach(k => { out[k] = jokboSetCount(room, seat, k); });
  return out;
}

/* ---------------- 마지막 턴 판정 ----------------
   양쪽 모두 남은 손패(폭탄패 제외)가 없고 덱이 0~1장(이번 뒤집기로 소진)인 마지막 수.
   이 턴에는 쪽(피 뺏기)과 쓸(판쓸이) 보너스를 주지 않는다. */
function willBeFinalTurn(room) {
  const g = room.g;
  // 양쪽 모두 남은 손패(폭탄패 제외)가 없으면 마지막 턴(마지막 손패를 내는 턴 ~ 덱이 마지막으로 소진되는 마지막 수)
  return !g.hands.some(h => h.some(k => !isBombPassKey(k)));
}

/* ---------------- 피 이동 ----------------
   표준 처리: 1피를 우선 가져오고, 1피가 없으면 쌍피·보너스 패(2피·3피) 중 피 값이 가장 낮은 1장을 가져온다 */
function takeOnePi(room, victim) {
  const e = room.g.eaten[victim];
  let idx = e.findIndex(k => { const c = card(k); return c && c.kind === 'pi' && !c.dbl && !c.bonus; });
  if (idx < 0) {
    // 1피가 없으면 쌍피·보너스 패 중 피 값이 가장 낮은 1장 (같은 값이면 일반 쌍피를 먼저)
    let bestVal = 99, bestBonus = 2;
    e.forEach((k, i) => { const c = card(k); if (!c || c.kind !== 'pi' || !c.dbl) return; const v = c.piVal || 1, b = c.bonus ? 1 : 0; if (v < bestVal || (v === bestVal && b < bestBonus)) { bestVal = v; bestBonus = b; idx = i; } });
  }
  if (idx < 0) return null;
  return e.splice(idx, 1)[0];
}
function stealPiFor(room, thief, victims) {
  const g = room.g; let moved = 0; const keys = [];
  victims.forEach(v => {
    if (v === thief) return;
    const k = takeOnePi(room, v);
    if (k) { g.eaten[thief].push(k); keys.push(k); moved++; }
  });
  if (keys.length) g.just = keys;
  return moved;
}
function givePiFrom(room, from, toList) {
  const g = room.g; let moved = 0; const keys = [];
  toList.forEach(v => {
    if (v === from) return;
    const k = takeOnePi(room, from);
    if (k) { g.eaten[v].push(k); keys.push(k); moved++; }
  });
  if (keys.length) g.just = keys;
  return moved;
}

/* ---------------- 스냅샷 / 비밀 유지 ---------------- */
function rawSnap(room) {
  const g = room.g;
  return {
    round: g.round, roundMult: g.roundMult, pendingMult: g.pendingMult,
    pointValue: room.pointValue, startMoney: room.startMoney, allowItems: room.allowItems,
    turn: g.turn, turnStart: g.turnStart, roundOver: g.roundOver,
    floor: g.floor.slice(), just: g.just.slice(), deckCount: g.deck.length, drawn: g.drawn || null,
    hands: [g.hands[0].slice(), g.hands[1].slice()],
    eaten: [g.eaten[0].slice(), g.eaten[1].slice()],
    goCount: g.goCount.slice(), lastGoScore: g.lastGoScore.slice(), mult: g.mult.slice(),
    shaken: g.shaken.slice(), bombBy: Object.assign({}, g.bombBy), shakeBy: Object.assign({}, g.shakeBy),
    kukjinPi: g.kukjinPi.slice(), peekLeftArr: g.peekLeft.slice(), peekUsedArr: g.peekUsed.slice(),
    settlement: g.settlement ? JSON.parse(JSON.stringify(g.settlement)) : null,
    nagari: !!g.nagari, readyNext: g.readyNext.slice(),
    freeLeftArr: room.players.map(p => { const today = todayKey(); const used = (p.free && p.free.date === today) ? p.free.used : 0; return Math.max(0, FREE_CHARGE_MAX - used); }),
    names: room.players.map(p => p.name), money: room.players.map(p => p.money)
  };
}
/* 받는 사람(seat) 기준으로 상대 손패·더미 순서·상대 아이템 사용을 지운다 */
function redact(raw, seat) {
  const o = Object.assign({}, raw);
  delete o.hands; delete o.peekLeftArr; delete o.peekUsedArr; delete o.freeLeftArr;
  o.mySeat = seat;
  o.freeLeft = raw.freeLeftArr[seat];
  o.myHand = raw.hands[seat].slice();            // 내 손패만
  o.oppHandCount = raw.hands[1 - seat].length;   // 상대는 장수만
  // 상대 손패 키는 하이라이트 목록(just)에서도 제거 — 보너스 패 보충으로 받은 더미 패가 여기로 새지 않게 한다
  o.just = raw.just.filter(k => !raw.hands[1 - seat].includes(k));
  o.peekLeft = raw.peekLeftArr[seat]; o.peekUsed = raw.peekUsedArr[seat];
  return o;
}
function snapshotFor(room, seat) { return redact(rawSnap(room), seat); }
function pendingFor(room, seat) {
  const p = room.g && room.g.pending;
  if (!p) return null;
  if (p.seat === seat) return p;
  return { type: p.type, seat: p.seat };
}

/* ---------------- 이벤트(프레임) ---------------- */
function emit(room, evt) {
  room.g.events.push(Object.assign({}, evt, { snap: rawSnap(room) }));
}
function pause(room, ms) { room.g.events.push({ t: 'wait', ms }); }
function takeEvents(room) { const e = room.g ? room.g.events.slice() : []; if (room.g) room.g.events = []; return e; }
function EV(evt) { return { emit: evt }; }
function WAIT(p) { return { wait: p }; }
function SLEEP(ms) { return { sleep: ms }; }

/* ---------------- 흐름 드라이버 ---------------- */
function pump(room, input) {
  const g = room.g; const gen = g._gen; if (!gen) return;
  let r;
  try {
    r = gen.next(input);
    while (true) {
      if (r.done) { g._gen = null; g.pending = null; return; }
      const y = r.value;
      if (y && y.wait) { g.pending = y.wait; g.pendingSince = Date.now(); return; }
      if (y && y.sleep) { pause(room, y.sleep); }
      else if (y && y.emit) { emit(room, y.emit); }
      r = gen.next();
    }
  } catch (err) {
    console.error('[engine] flow error:', err);
    g._gen = null; g.pending = null;
  }
}
function startFlow(room, genFn, ...args) { room.g._gen = genFn(room, ...args); pump(room, undefined); }
function resumeFlow(room, input) { room.g.pending = null; pump(room, input); }

/* ---------------- 게임 초기화 ---------------- */
function newGame(room) {
  return {
    round: 1, roundMult: 1, pendingMult: null,
    turn: 0, turnStart: false, roundOver: true,
    deck: [], floor: [], drawn: null, hands: [[], []], eaten: [[], []],
    goCount: [0, 0], lastGoScore: [null, null], mult: [1, 1],
    shaken: [], beokkBy: {}, lastTaker: null, bombBy: {}, shakeBy: {},
    kukjinPi: [false, false], peekUsed: [0, 0], peekLeft: [ROUND_ITEM_MAX, ROUND_ITEM_MAX],
    settlement: null, nagari: false, readyNext: [false, false],
    turnIsFinal: false, lastTakeFinal: false, threat: [{}, {}],
    just: [], log: [], events: [], pending: null, pendingSince: 0, _gen: null
  };
}
function startGame(room) {
  room.g = newGame(room);
  room.g.events = [];
  room.status = 'playing';
  startFlow(room, flowStartRound);
}

/* ============================================================
   턴 진행 플로우 (1단계 app.js 의 async 흐름을 제너레이터로 이식)
   ============================================================ */
function fixTripleFloor(g) {
  let guard = 0;
  while (guard++ < 40) {
    const cnt = {}; g.floor.forEach(k => { const m = monthOf(k); if (m > 0) cnt[m] = (cnt[m] || 0) + 1; });
    const bad = Object.keys(cnt).find(m => cnt[m] >= 3);
    if (!bad) break;
    const m = +bad;
    const move = g.floor.filter(k => monthOf(k) === m);
    g.floor = g.floor.filter(k => monthOf(k) !== m);
    g.deck.push(...move);
    for (let i = 0; i < move.length && g.deck.length; i++) g.floor.push(g.deck.shift());
  }
}

/* 첫 딜에서 바닥에 깔린 보너스 패: 즉시 보충(선이 피로 먹고, 빈자리는 덱에서 1장 채움 — 그 패가 다시 보너스면 반복) */
function settleFloorBonus(g) {
  const taken = [];
  let guard = 0;
  while (guard++ < 30) {
    const bi = g.floor.findIndex(k => isBonusKey(k));
    if (bi < 0) break;
    if (g.deck.length === 0) {   // 안전장치: 채울 패가 없으면 덱 맨 뒤로 보내 바닥엔 두지 않는다
      g.eaten[g.turn].push(g.floor[bi]); taken.push(g.floor[bi]); g.floor.splice(bi, 1); continue;
    }
    const bk = g.floor[bi];
    g.floor[bi] = g.deck.shift();
    g.eaten[g.turn].push(bk); taken.push(bk);
  }
  return taken;
}

function* flowStartRound(room) {
  const g = room.g;
  g.roundOver = false; g.turnStart = false; g.drawn = null;
  g.roundMult = g.pendingMult || 1; g.pendingMult = null;
  g.floor = []; g.beokkBy = {}; g.lastTaker = null; g.shaken = []; g.bombBy = {}; g.shakeBy = {};
  g.kukjinPi = [false, false]; g.peekUsed = [0, 0]; g.peekLeft = [ROUND_ITEM_MAX, ROUND_ITEM_MAX];
  g.readyNext = [false, false]; g.settlement = null; g.nagari = false; g.just = [];
  g.turnIsFinal = false; g.lastTakeFinal = false; g.threat = [{}, {}];
  for (let i = 0; i < 2; i++) { g.hands[i] = []; g.eaten[i] = []; g.goCount[i] = 0; g.lastGoScore[i] = null; g.mult[i] = 1; }
  const deck = shuffle(DECK48.map(c => c.key));   // 51장(48장 + 보너스 패 3장)
  for (let r = 0; r < 10; r++) for (let p = 0; p < 2; p++) g.hands[p].push(deck.shift());
  for (let i = 0; i < 8; i++) g.floor.push(deck.shift());
  g.deck = deck;
  fixTripleFloor(g);
  g.turn = ((g.round - 1) % 2 + 2) % 2;
  const bonusDealt = settleFloorBonus(g);   // 바닥에 깔린 보너스 패는 즉시 보충
  ev(room, 'round_start', { round: g.round, turn: g.turn });
  yield EV({ t: 'deal', round: g.round, turn: g.turn });
  if (bonusDealt.length) {
    ev(room, 'bonus_deal', { seat: g.turn, keys: bonusDealt.slice() });
    yield EV({ t: 'bonusDeal', seat: g.turn, keys: bonusDealt.slice() });
    yield SLEEP(520);
  }
  // 총통(손패 같은 월 4장) 즉시 승리 — 보너스 패는 월이 없으므로 제외
  let tt = -1;
  for (let i = 0; i < 2; i++) {
    const cnt = {}; g.hands[i].forEach(k => { if (!isBonusKey(k)) { const m = monthOf(k); cnt[m] = (cnt[m] || 0) + 1; } });
    if (Object.values(cnt).some(v => v >= 4)) { tt = i; break; }
  }
  if (tt >= 0) {
    yield EV({ t: 'chongtong', seat: tt });
    yield* flowSettleWin(room, tt, { via: 'chongtong', override: { items: [{ name: '총통', pts: 10, detail: '같은 월 4장' }] }, extraMult: 2 });
    return;
  }
  yield SLEEP(280);
  yield* flowBeginTurn(room);
}

function* flowBeginTurn(room) {
  const g = room.g;
  if (g.roundOver) return;
  const seat = g.turn;
  const hand = g.hands[seat];
  // 더미가 비었는데 손에 폭탄 패만 남은 경우
  if (g.deck.length === 0 && hand.length > 0 && hand.every(isBombPassKey)) {
    g.hands[seat] = []; g.turnStart = false;
    yield EV({ t: 'sync' });
    yield SLEEP(160);
    if (g.hands[0].length === 0 && g.hands[1].length === 0) { yield* flowFinishByExhaustion(room); return; }
    g.turn = (g.turn + 1) % 2;
    yield* flowBeginTurn(room);
    return;
  }
  if (hand.length === 0) {
    if (g.deck.length === 0) {
      // 상대가 아직 낼 패(보너스 패 등)를 들고 있으면 상대 차례로 넘기고, 양쪽 다 비었으면 판 종료
      const oppHas = g.hands[1 - seat].some(k => !isBombPassKey(k));
      if (oppHas) { g.turnStart = false; yield EV({ t: 'sync' }); g.turn = 1 - seat; yield* flowBeginTurn(room); return; }
      yield* flowFinishByExhaustion(room); return;
    }
    // 폭탄 보너스 패 등으로 손패가 비었는데 더미가 남은 경우: 더미 한 장만 뒤집어 처리
    g.turnStart = false;
    yield EV({ t: 'sync' });
    yield SLEEP(220);
    yield* flowFlipDeckCard(room, seat, {});
    yield* flowEndTurn(room, seat);
    return;
  }
  g.turnStart = true;
  ev(room, 'turn_start', { seat });
  yield EV({ t: 'turn', seat });
  const action = yield WAIT({ type: 'play', seat });
  yield* flowHandlePlay(room, seat, action);
}

function* flowHandlePlay(room, seat, action) {
  const g = room.g;
  const key = action.key;
  const hand = g.hands[seat];
  const c = card(key);
  if (!c || !hand.includes(key)) { yield EV({ t: 'sync' }); return; }
  // 1) 폭탄 조건: 손패 같은 월 3장 + 바닥 같은 월 1장 → 그 월 패 중 어느 것을 눌러도 자동 폭탄
  if (!c.bombPass && findBombMonths(room, seat).includes(c.month)) {
    yield* flowDoBomb(room, seat, c.month);
    if (g.roundOver) return;
    yield* flowEndTurn(room, seat);
    return;
  }
  // 2) 흔들기 조건: 확인 팝업 → 흔들기 적용(3장 공개) 또는 그냥 1장 내기
  if (!c.bombPass && findShakeMonths(room, seat).includes(c.month)) {
    g.turnStart = false;
    yield EV({ t: 'sync' });
    const ans = yield WAIT({ type: 'shake', seat, month: c.month, key });
    if (ans && ans.value === 'shake') {
      yield* flowDeclareShake(room, seat, c.month);
      yield* flowRevealShake(room, seat, c.month);
    }
  } else {
    g.turnStart = false;
  }
  if (g.roundOver) return;
  if (c.bombPass) {
    // 폭탄 패: 바닥에 내지 않고 더미 1장만 뒤집어 바닥과 맞춘다
    if (g.deck.length === 0) {
      g.turnStart = true;
      yield EV({ t: 'sync' });
      const again = yield WAIT({ type: 'play', seat });
      yield* flowHandlePlay(room, seat, again);
      return;
    }
    g.hands[seat] = g.hands[seat].filter(k => k !== key);
    ev(room, 'bombpass', { seat });
    yield EV({ t: 'bombpass', seat });
    yield* flowFlipDeckCard(room, seat, {});
    yield* flowEndTurn(room, seat);
    return;
  }
  if (c.bonus) {
    // 보너스 패: 바닥에 내지 않고 즉시 내 피(먹은 패)로 들어가고, 상대 피 1장 가져오기 + 덱에서 1장 보충해 손패 장수 유지.
    // 턴을 넘기지 않고 내 차례를 유지한다 — 보충한 패가 다시 보너스 패여도 같은 규칙으로 계속 낼 수 있고,
    // 보충받은 패(또는 남은 손패)로 일반 패를 낼 수 있다.
    // 덱이 비어 보충할 패가 없고 내 손패도 0장이 된 극단적 엣지 케이스에서만 턴 종료/정산 흐름으로 넘긴다.
    g.hands[seat] = g.hands[seat].filter(k => k !== key);
    yield EV({ t: 'sync' });
    yield* flowResolveBonusPlay(room, seat, key);
    if (g.roundOver) return;
    if (g.hands[seat].length === 0 && g.deck.length === 0) {
      yield* flowEndTurn(room, seat);
      return;
    }
    // 같은 좌석(g.turn === seat)의 턴을 이어서 연다 → pending play(seat) → 보충받은 패 포함 내 손패에서 계속 내기
    yield* flowBeginTurn(room);
    return;
  }
  g.hands[seat] = g.hands[seat].filter(k => k !== key);
  yield EV({ t: 'sync' });
  yield* flowResolvePlayedCard(room, seat, key);
  if (g.roundOver) return;
  yield* flowEndTurn(room, seat);
}

/* 보너스 패를 손패에서 냈을 때: 즉시 내 피로 들어가고 → 상대 피 1장 가져오기 → 덱에서 1장 보충
   보충한 패는 내 손패로만 들어가고 이벤트·스냅샷에는 카드 키를 싣지 않는다(bonusSupply 는 seat 만 전달, 상대 스냅샷은 redact 로 상대 손패 키 제거) */
function* flowResolveBonusPlay(room, seat, key) {
  const g = room.g;
  const c = card(key);
  g.just = [key];
  g.eaten[seat].push(key);
  ev(room, 'bonus_play', { seat, key, piVal: c.piVal });
  yield EV({ t: 'bonusPlay', seat, key, piVal: c.piVal });
  yield SLEEP(520);
  // 상대 피 1장 가져오기 (상대 피가 없으면 가져오지 않음 · 1피 우선, 없으면 쌍피/보너스 중 1장)
  const stolen = stealPiFor(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: stolen > 0, kind: 'steal', ms: stolen ? 320 : 160 });
  yield SLEEP(stolen ? 320 : 160);
  // 덱 맨 위에서 1장 보충해 손패 장수를 맞춘다 (덱이 비었으면 보충 없음) — 보충 카드 키는 내 손패에만 두고 메시지에 노출하지 않는다
  if (g.deck.length > 0) {
    const sup = g.deck.shift();
    g.hands[seat].push(sup);
    g.just = g.just.filter(k => k !== sup);   // 보충 패는 하이라이트(just)로도 새지 않게
    ev(room, 'bonus_supply', { seat });
    yield EV({ t: 'bonusSupply', seat });
    yield SLEEP(360);
  }
  g.turnIsFinal = willBeFinalTurn(room);
}

function* flowDeclareShake(room, seat, month) {
  const g = room.g;
  ev(room, 'shake', { seat, month });
  g.mult[seat] = (g.mult[seat] || 1) * 2;
  g.shakeBy[seat] = (g.shakeBy[seat] || 0) + 1;
  g.shaken.push(seat + ':' + month);
}
function* flowRevealShake(room, seat, month) {
  const g = room.g;
  const three = sortKeys(g.hands[seat].filter(k => monthOf(k) === month && !isBombPassKey(k))).slice(0, 3);
  yield EV({ t: 'shakeReveal', seat, month, cards: three });
  yield SLEEP(1250);
}

/* 수거 애니메이션 타이밍:
   1) 손패를 바닥에 내면(slap) 짝이 있어도 바로 먹지 않고 바닥에 둔 채 대기(pending)
   2) 덱에서 패를 뒤집어(flip → flipLand) 3) 뻑이 아니면 그때 손패 짝 + 뒤집은 패 짝을 한꺼번에 수거(eat),
   4) 뻑이 나면 대기하던 손패 짝도 수거하지 않고 바닥에 쌓여 남긴다
   ※ 쪽 판정을 위해 방금 낸 손패(playedKey)를 뒤집기(ctx)로 넘긴다 — 바닥에 짝이 없어 pending 이 null 이어도
     뒤집은 패가 방금 낸 손패와 같은 월이면 쪽이다. */
function* flowResolvePlayedCard(room, seat, key) {
  const g = room.g;
  const c = card(key);
  g.just = [key];
  g.floor.push(key);
  const m = g.floor.filter(k => k !== key && !isBonusKey(k) && monthOf(k) === c.month);
  yield EV({ t: 'slap', seat, key, matched: m.length > 0 });
  yield SLEEP(350);
  let pending = null;
  if (m.length === 1) {
    pending = { keys: [key, m[0]], normal: true, fromDouble: false, month: c.month, triple: false };
  } else if (m.length === 2) {
    const ans = yield WAIT({ type: 'choose', seat, matches: m.slice(), played: key, month: c.month });
    let chosen = m[0];
    if (ans && ans.key && m.includes(ans.key)) chosen = ans.key;
    pending = { keys: [key, chosen], normal: true, fromDouble: true, month: c.month, triple: false };
  } else if (m.length >= 3) {
    pending = { keys: [key, ...m], normal: false, fromDouble: false, month: c.month, triple: true };
  }
  yield* flowFlipDeckCard(room, seat, { pending, playedKey: key });
}

function* flowDoTake(room, seat, keys) {
  const g = room.g;
  const before = jokboFlags(room, seat);
  g.floor = g.floor.filter(k => !keys.includes(k));
  g.eaten[seat].push(...keys);
  g.just = keys.slice();
  g.lastTaker = seat;
  if (g.floor.length === 0) g.lastTakeFinal = !!g.turnIsFinal;   // 바닥을 비운 순간이 마지막 턴인지 기록
  ev(room, 'take', { seat, keys: keys.slice() });
  yield EV({ t: 'eat', seat, keys: keys.slice() });
  yield SLEEP(170);
  if (keys.some(isKukjinKey)) {
    // 9월 국진 선택(열끗 1장 ↔ 쌍피 2장): 1단계처럼 팝업, 선택 없으면(타임아웃) 기본 열끗
    const ans = yield WAIT({ type: 'kukjin', seat, ask: true });
    if (ans && ans.asPi) {
      g.kukjinPi[seat] = true;
      ev(room, 'kukjin', { seat, pi: true });
      yield EV({ t: 'kukjinSet', seat, asPi: true });
    }
  }
  yield* flowCheckAnnounce(room, seat, before);
  yield* flowCheckThreat(room, seat);
  yield* flowCheckThreat(room, 1 - seat);
}

function* flowCheckAnnounce(room, seat, before) {
  const after = jokboFlags(room, seat);
  for (const k of ['godeuli', 'hong', 'cheong', 'cho']) {
    if (!before[k] && after[k]) {
      yield EV({ t: 'announce', kind: k, seat });
      yield SLEEP(520);
    }
  }
}

/* 족보 임박 비상 경고: 상대가 그 족보 2장을 모았고(1장만 남음) 상대(나)가 그 족보 패를 1장도 먹지 않았을 때만
   (내가 이미 1장 이상 먹어 족보가 깨진 경우에는 경고하지 않는다 — 실제 상대가 완성 가능할 때만) */
function* flowCheckThreat(room, seat) {
  const g = room.g;
  if (!g.threat) g.threat = [{}, {}];
  for (const kind of ['cho', 'hong', 'cheong', 'godeuli']) {
    const mine = jokboSetCount(room, seat, kind);
    const opp = jokboSetCount(room, 1 - seat, kind);
    const active = (mine === 2 && opp === 0);
    if (active && !g.threat[seat][kind]) {
      g.threat[seat][kind] = true;
      ev(room, 'threat', { seat, kind });
      yield EV({ t: 'threat', seat, kind });
      yield SLEEP(900);
    } else if (!active) {
      g.threat[seat][kind] = false;
    }
  }
}

function* flowFlipDeckCard(room, seat, ctx) {
  const g = room.g;
  const { pending = null, playedKey = null } = ctx || {};
  let flipped = null;
  if (g.deck.length === 0) {
    // 뒤집을 패가 없으면(마지막 수) 대기 중이던 손패 짝을 지금 수거
    g.turnIsFinal = willBeFinalTurn(room);
    if (pending) yield* flowDoTake(room, seat, pending.keys);
    return;
  }
  // 뒤집은 패가 보너스 패면 즉시 뒤집은 사람의 피로 들어가고, 덱에서 1장 보충해 다시 뒤집는다
  while (g.deck.length > 0) {
    g.turnIsFinal = willBeFinalTurn(room);
    flipped = g.deck.shift();
    g.drawn = flipped; g.just = [flipped];
    yield EV({ t: 'flip', key: flipped, seat });
    yield SLEEP(330);
    g.drawn = null;
    if (isBonusKey(flipped)) {
      const bkey = flipped; flipped = null;
      g.just = [bkey];
      g.eaten[seat].push(bkey);
      ev(room, 'bonus_flip', { seat, key: bkey });
      yield EV({ t: 'bonusFlip', seat, key: bkey, piVal: card(bkey).piVal });
      yield SLEEP(460);
      continue;
    }
    break;
  }
  if (!flipped) {
    // 보너스 패를 먹은 뒤 덱이 비었음 → 대기 중이던 손패 짝만 수거
    if (pending) yield* flowDoTake(room, seat, pending.keys);
    return;
  }
  const fMonth = monthOf(flipped);
  const baseFloor = g.floor.filter(k => !(pending && pending.keys.includes(k)));
  const fm = baseFloor.filter(k => !isBonusKey(k) && monthOf(k) === fMonth);
  g.floor.push(flipped); g.just = [flipped];

  /* ---- 정식 맞고 룰: 쪽 · 뻑 · 따닥 판정 (총 2장 / 3장 / 4장) ----
     - 쪽: 바닥에 같은 월 0장(짝 없음) + 내 손패 1장 + 뒤집기 같은 월 1장 = 2장 → 2장 수거 + 상대 피 1장
     - 뻑: 바닥에 같은 월 1장 + 내 손패 1장 + 뒤집기 같은 월 1장 = 3장 → 모두 바닥에 남김(수거 불가) + 상대에게 피 1장
     - 따닥: 바닥에 같은 월 2장 + 내 손패 1장 + 뒤집기 같은 월 1장 = 4장 → 모두 수거 + 상대 피 1장
     쪽은 두 조건이 모두 맞을 때만 발동한다:
       ① 손패를 냈을 때 바닥에 짝이 없었다(pending 없음 · playedKey 있음)
       ② 뒤집은 패가 방금 낸 그 손패(playedKey)와 같은 월이다
     손패로 바닥 패를 맞춘 뒤 뒤집기로 (다른 달이든 같은 달이든) 바닥 패를 또 맞춘 경우는 쪽이 아니다. */
  const isJjok = !pending && !!playedKey && monthOf(playedKey) === fMonth;
  const isBeokkFromPair = !!(pending && pending.normal && !pending.fromDouble && pending.month === fMonth);
  const isTtadak = !!(pending && pending.normal && pending.fromDouble && pending.month === fMonth);
  if (isJjok) {
    // 쪽: 방금 낸 손패 + 뒤집은 패 2장을 모두 수거하고(마지막 턴에도 수거는 한다) 상대 피 1장은 마지막 턴이 아니면 가져온다
    yield EV({ t: 'flipLand', slap: true, key: flipped });
    yield SLEEP(360);
    yield* flowDoTake(room, seat, [playedKey, flipped]);
    yield* flowJjokBonus(room, seat);
    return;
  }
  if (isBeokkFromPair) {
    // 뻑(설사/싸기): 바닥 1장 + 손패 짝 + 뒤집은 패 = 3장 모두 바닥에 남는다(수거하지 않음). 뻑친 사람은 상대에게 피 1장을 준다.
    g.just = pending.keys.concat([flipped]);
    g.beokkBy[fMonth] = seat;
    yield EV({ t: 'flipLand', slap: true, key: flipped });
    yield SLEEP(360);
    yield* flowBeokkPenalty(room, seat, fMonth, false);
    return;
  }
  if (isTtadak) {
    // 따닥: 바닥 2장 + 손패 짝 + 뒤집은 패 = 4장 모두 수거 + 상대 피 1장
    yield EV({ t: 'flipLand', slap: true, key: flipped });
    yield SLEEP(360);
    yield* flowDoTake(room, seat, [...pending.keys, flipped, ...fm]);
    yield* flowTtadakBonus(room, seat);
    return;
  }

  if (fm.length === 0) {
    yield EV({ t: 'flipLand', slap: false, key: flipped });
    yield SLEEP(140);
    // 뻑이 아니므로 대기 중이던 손패 짝을 이제 한꺼번에 수거
    if (pending) {
      yield* flowDoTake(room, seat, pending.keys);
      yield* flowTripleBeokkReward(room, seat, pending);
    }
    return;
  }
  yield EV({ t: 'flipLand', slap: true, key: flipped });
  yield SLEEP(360);
  if (fm.length === 1) {
    // 일반 수거: (손패 짝) + 뒤집은 패 + 바닥의 같은 월 1장 — 두 쌍이어도 쪽·따닥이 아니므로 보너스 없음
    const takeKeys = [...(pending ? pending.keys : []), flipped, fm[0]];
    yield* flowDoTake(room, seat, takeKeys);   // 손패 짝 + 뒤집은 패 짝을 한꺼번에 수거
    yield* flowTripleBeokkReward(room, seat, pending);
  } else if (fm.length === 2) {
    // 뻑! → 대기 중이던 손패 짝도 수거되지 않고 바닥에 쌓여 남는다
    if (pending) g.just = pending.keys.slice();
    g.beokkBy[fMonth] = seat;
    yield* flowBeokkPenalty(room, seat, fMonth, false);
  } else {
    const self = g.beokkBy[fMonth] === seat;
    const takeKeys = [...(pending ? pending.keys : []), flipped, ...fm];
    yield* flowDoTake(room, seat, takeKeys);
    delete g.beokkBy[fMonth];
    if (self) yield* flowJappeok(room, seat); else yield* flowBeokkEat(room, seat);
  }
}

/* 뻑 패 3장이 바닥에 쌓인 월을 손패로 맞춰 4장을 먹은 경우(뻑 먹기/자뻑)의 피 이동 */
function* flowTripleBeokkReward(room, seat, pending) {
  if (!pending || !pending.triple) return;
  const g = room.g;
  const month = pending.month;
  if (g.beokkBy[month] === undefined) return;
  const self = g.beokkBy[month] === seat;
  delete g.beokkBy[month];
  if (self) yield* flowJappeok(room, seat); else yield* flowBeokkEat(room, seat);
}

function* flowBeokkPenalty(room, seat, month, quiet) {
  const g = room.g;
  ev(room, 'bbeok', { seat, month, quiet: !!quiet });
  yield EV({ t: 'bbeok', seat, month, quiet: !!quiet });
  yield SLEEP(420);
  const moved = givePiFrom(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: moved > 0, kind: 'give', ms: moved ? 260 : 120 });
  yield SLEEP(moved ? 260 : 120);
}
function* flowBeokkEat(room, seat) {
  ev(room, 'bbeok_eat', { seat });
  yield EV({ t: 'bbeokEat', seat });
  yield SLEEP(420);
  const moved = stealPiFor(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: moved > 0, kind: 'steal', ms: 300 });
  yield SLEEP(300);
}
function* flowJappeok(room, seat) {
  ev(room, 'jappeok', { seat });
  yield EV({ t: 'jappeok', seat });
  yield SLEEP(420);
  const moved = givePiFrom(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: moved > 0, kind: 'give', ms: 300 });
  yield SLEEP(300);
}
function* flowJjokBonus(room, seat) {
  const g = room.g;
  // 마지막 턴 예외: 마지막 수에서는 쪽 없음 (피를 가져오지 않는다)
  if (g.turnIsFinal) { ev(room, 'jjok_skip_final', { seat }); return; }
  ev(room, 'jjok', { seat });
  yield EV({ t: 'jjok', seat });
  yield SLEEP(380);
  const moved = stealPiFor(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: moved > 0, kind: 'steal', ms: 300 });
  yield SLEEP(300);
}
function* flowTtadakBonus(room, seat) {
  ev(room, 'ttadak', { seat });
  yield EV({ t: 'ttadak', seat });
  yield SLEEP(380);
  const moved = stealPiFor(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: moved > 0, kind: 'steal', ms: 300 });
  yield SLEEP(300);
}
function* flowSseulBonus(room, seat) {
  ev(room, 'sseul', { seat });
  yield EV({ t: 'sseul', seat });
  yield SLEEP(400);
  const moved = stealPiFor(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: moved > 0, kind: 'steal', ms: 280 });
  yield SLEEP(280);
}

function findShakeMonths(room, seat) {
  const g = room.g;
  const cnt = {};
  g.hands[seat].forEach(k => { if (!isBombPassKey(k) && !isBonusKey(k)) { const m = monthOf(k); cnt[m] = (cnt[m] || 0) + 1; } });
  return Object.keys(cnt).map(Number).filter(m => cnt[m] >= 3 && !g.shaken.includes(seat + ':' + m) && !g.floor.some(k => monthOf(k) === m));
}
function findBombMonths(room, seat) {
  const g = room.g;
  const cnt = {};
  g.hands[seat].forEach(k => { if (!isBombPassKey(k) && !isBonusKey(k)) { const m = monthOf(k); cnt[m] = (cnt[m] || 0) + 1; } });
  return Object.keys(cnt).map(Number).filter(m => cnt[m] >= 3 && g.floor.some(k => monthOf(k) === m));
}

/* ---------------- 폭탄 (정식 룰) ---------------- */
function* flowDoBomb(room, seat, month) {
  const g = room.g;
  const hand = g.hands[seat];
  const three = hand.filter(k => monthOf(k) === month && !isBombPassKey(k)).slice(0, 3);
  const fourth = g.floor.find(k => monthOf(k) === month);
  if (three.length < 3 || !fourth) return false;
  // 1) 같은 월 3장을 한꺼번에 바닥에 내고, 바닥의 같은 월 1장과 함께 4장 모두 먹기
  g.hands[seat] = hand.filter(k => !three.includes(k));
  g.turnIsFinal = willBeFinalTurn(room);
  g.floor.push(...three); g.just = three.slice();
  yield EV({ t: 'bombPlay', seat, month, cards: three.slice() });
  yield SLEEP(260 + 560);
  const before = jokboFlags(room, seat);
  const taken = [...three, fourth];
  g.floor = g.floor.filter(k => !taken.includes(k));
  g.eaten[seat].push(...taken); g.just = taken.slice(); g.lastTaker = seat;
  if (g.floor.length === 0) g.lastTakeFinal = !!g.turnIsFinal;
  ev(room, 'bomb', { seat, month });
  yield EV({ t: 'bombEat', seat, keys: taken.slice() });
  yield SLEEP(220);
  if (taken.some(isKukjinKey)) {
    const ans = yield WAIT({ type: 'kukjin', seat, ask: true });
    if (ans && ans.asPi) {
      g.kukjinPi[seat] = true;
      ev(room, 'kukjin', { seat, pi: true });
      yield EV({ t: 'kukjinSet', seat, asPi: true });
    }
  }
  yield* flowCheckAnnounce(room, seat, before);
  yield* flowCheckThreat(room, seat);
  yield* flowCheckThreat(room, 1 - seat);
  // 2) 보상: 상대 피 1장 뺏기 + 폭탄 배수 ×2
  const stolen = stealPiFor(room, seat, othersOf(seat));
  yield EV({ t: 'piMove', seat, moved: stolen > 0, kind: 'steal', ms: stolen ? 320 : 200 });
  yield SLEEP(stolen ? 320 : 200);
  g.mult[seat] = (g.mult[seat] || 1) * 2; g.bombBy[seat] = (g.bombBy[seat] || 0) + 1;
  yield EV({ t: 'bombMult', seat });
  yield SLEEP(240);
  // 3) 뒤집기 전용 폭탄 패 2장 지급
  const p1 = makeBombPass(), p2 = makeBombPass();
  g.hands[seat].push(p1, p2); g.just = [p1, p2];
  yield EV({ t: 'bombPasses', seat });
  yield SLEEP(420);
  return true;
}

/* ---------------- 턴 종료 · 고/스톱 · 판 종료 ---------------- */
function* flowEndTurn(room, seat) {
  const g = room.g;
  g.turnStart = false;
  const anyHand = g.hands.some(h => h.some(k => !isBombPassKey(k)));
  if (!anyHand && g.deck.length === 0) { yield* flowFinishByExhaustion(room); return; }
  const sc = currentScore(room, seat), thr = THRESHOLD;
  const last = g.lastGoScore[seat];
  if (sc >= thr && (last == null || sc > last)) {
    yield EV({ t: 'sync' });
    const act = yield WAIT({ type: 'gostop', seat, score: sc });
    const v = act && act.value;
    if (v === 'stop') {
      ev(room, 'stop', { seat, score: sc });
      yield EV({ t: 'stop', seat, score: sc });
      yield SLEEP(460);
      yield* flowSettleWin(room, seat, { via: 'stop' });
      return;
    }
    if (v === 'go') {
      g.goCount[seat]++; g.lastGoScore[seat] = sc;
      ev(room, 'go', { seat, score: sc });
      yield EV({ t: 'go', seat });
      yield SLEEP(520);
    }
    /* v === 'skip' (국진 전환으로 점수가 내려간 경우) → 턴만 넘김 */
  }
  g.turn = (g.turn + 1) % 2;
  yield* flowBeginTurn(room);
}

function* flowFinishByExhaustion(room) {
  const g = room.g;
  // 판쓸이: 마지막까지 바닥에 패가 하나도 남지 않았을 때 마지막에 바닥을 쓴 사람이 피 1장씩 뺏기
  // 단, 마지막 턴(양쪽 마지막 손패/덱 소진 마지막 수)에 바닥을 비운 경우는 쓸 없음
  if (g.floor.length === 0 && g.lastTaker != null && !g.lastTakeFinal) {
    yield* flowSseulBonus(room, g.lastTaker);
  }
  const scores = [currentScore(room, 0), currentScore(room, 1)];
  let winner = -1;
  [0, 1].forEach(i => {
    if (scores[i] >= THRESHOLD && (winner < 0 || scores[i] > scores[winner] || (scores[i] === scores[winner] && (g.goCount[i] || 0) > (g.goCount[winner] || 0)))) winner = i;
  });
  if (winner < 0) { yield* flowNagari(room); return; }
  yield* flowSettleWin(room, winner, { via: 'exhaust' });
}

/* ---------------- 정산 ---------------- */
function computeSettlement(room, winner, opts) {
  opts = opts || {};
  const g = room.g;
  const bd = scoreBreakdown(room, winner);
  const items = (opts.override && opts.override.items) ? opts.override.items.map(i => ({ ...i })) : bd.items.map(i => ({ ...i }));
  const raw = items.reduce((a, i) => a + i.pts, 0);
  const gc = g.goCount[winner] || 0;
  const go = applyGo(raw, gc);
  const multPlayer = (g.mult[winner] || 1) * (opts.extraMult || 1);
  const multRound = g.roundMult || 1;
  const finalScore = go.score * multPlayer * multRound;
  const unit = room.pointValue;
  const per = finalScore * unit;
  const losers = [];
  [0, 1].forEach(i => {
    if (i === winner) return;
    const lb = scoreBreakdown(room, i);
    const flags = [];
    if (lb.gwangCount === 0) flags.push({ key: 'gwang', name: '광박', mult: 2, note: '광 0장' });
    if (lb.piSum <= 7) flags.push({ key: 'pi', name: '피박', mult: 2, note: '피 ' + lb.piSum + '장(7장 이하)' });
    if (lb.yeolCount >= 7) flags.push({ key: 'meong', name: '멍따', mult: 2, note: '열 ' + lb.yeolCount + '장' });
    if ((g.goCount[i] || 0) > 0) flags.push({ key: 'go', name: '고박', mult: 2, note: '고 ' + g.goCount[i] + '회' });
    const pm = flags.reduce((a, f) => a * f.mult, 1);
    // 소지 금액 한도 정산(올인): 계산 금액이 상대 보유 판돈보다 크면 실제 보유액만 정산하고 패자는 정확히 0냥
    const calcPay = per * pm;
    const have = Math.max(0, Math.floor(room.players[i].money || 0));
    const actualPay = Math.min(calcPay, have);
    losers.push({ seat: i, name: room.players[i].name, flags, mult: pm, share: calcPay, calcPay, pay: actualPay, allIn: calcPay > actualPay, solo: false });
  });
  const calcPot = losers.reduce((a, l) => a + l.calcPay, 0);
  const pot = losers.reduce((a, l) => a + l.pay, 0);
  const allIn = losers.some(l => l.allIn);
  return { winner, items, raw, gc, go, multPlayer, multRound, finalScore, unit, per, losers, pot, calcPot, allIn, soloSeat: -1, via: opts.via || 'stop', round: g.round };
}

function* flowSettleWin(room, winner, opts) {
  const g = room.g;
  g.roundOver = true; g.turnStart = false; g.drawn = null;
  const st = computeSettlement(room, winner, opts);
  g.settlement = st; g.nagari = false;
  ev(room, 'settle', { winner, via: st.via, finalScore: st.finalScore, pot: st.pot, calcPot: st.calcPot, allIn: st.allIn });
  room.players[winner].money += st.pot;                                  // 실제 한도 정산 금액만 획득
  st.losers.forEach(l => { room.players[l.seat].money = Math.max(0, room.players[l.seat].money - l.pay); });   // 패자는 음수 없이 정확히 0냥까지
  g.readyNext = [false, false];
  yield EV({ t: 'win', via: st.via, winner });
}

function* flowNagari(room) {
  const g = room.g;
  ev(room, 'nagari', {});
  const nextMult = Math.min(16, (g.roundMult || 1) * 2);
  g.roundOver = true; g.turnStart = false; g.drawn = null;
  g.pendingMult = nextMult;
  g.settlement = { nagari: true, round: g.round, nextMult, multRound: g.roundMult };
  g.nagari = true;
  g.readyNext = [false, false];
  yield EV({ t: 'nagari', nextMult });
}

/* ============================================================
   액션 처리
   ============================================================ */
function handleAction(room, seat, action) {
  const g = room.g;
  if (!g || room.status !== 'playing') return { ok: false, error: '게임이 진행 중이 아니에요' };
  if (!action || typeof action !== 'object') return { ok: false, error: '잘못된 요청' };
  const act = action.act;

  // 정산 후: 재대결 준비 / 오링 무료 충전
  if (act === 'nextRound') return nextRound(room, seat);
  if (act === 'freeCharge') return freeCharge(room, seat);

  // 뒷패보기: 아이템이 켜진 방에서만, 판마다 3회, 본인에게만 결과 전송
  if (act === 'peek') {
    if (!room.allowItems) return { ok: false, error: '이 방은 아이템 사용이 꺼져 있어요' };
    if (g.roundOver) return { ok: false, error: '판이 끝났어요' };
    if (g.deck.length === 0) return { ok: false, error: '더미가 비었어요' };
    if (g.peekLeft[seat] <= 0) return { ok: false, error: '이번 판 뒷패보기를 모두 사용했어요' };
    g.peekLeft[seat]--; g.peekUsed[seat]++;
    return { ok: true, peek: { seat, key: g.deck[0], left: g.peekLeft[seat], used: g.peekUsed[seat] } };
  }

  // 9월 국진 전환: 내 차례(내 입력 대기 중)에만
  if (act === 'kukjin') {
    if (g.roundOver) return { ok: false, error: '판이 끝났어요' };
    if (!hasKukjin(room, seat)) return { ok: false, error: '먹은 9월 국진이 없어요' };
    const p0 = g.pending;
    if (!(p0 && p0.seat === seat)) return { ok: false, error: '내 차례에만 바꿀 수 있어요' };
    if (p0.type === 'kukjin') {
      g.events = [];
      resumeFlow(room, { act: 'kukjin', asPi: !!action.asPi });
      return { ok: true };
    }
    g.events = [];
    const asPi = !!action.asPi;
    if (!!g.kukjinPi[seat] === asPi) return { ok: true, noop: true };
    g.kukjinPi[seat] = asPi;
    ev(room, 'kukjin', { seat, pi: asPi });
    emit(room, { t: 'kukjinSet', seat, asPi });
    if (p0.type === 'gostop') {
      const sc = currentScore(room, seat), last = g.lastGoScore[seat];
      if (sc >= THRESHOLD && (last == null || sc > last)) {
        p0.score = sc;   // 고/스톱 팝업 점수 갱신
      } else {
        resumeFlow(room, { act: 'gostop', value: 'skip' });
      }
    }
    return { ok: true };
  }

  const p = g.pending;
  if (!p || p.seat !== seat) return { ok: false, error: '지금은 내 차례가 아니에요' };
  switch (p.type) {
    case 'play':
      if (act !== 'play' || typeof action.key !== 'string' || !g.hands[seat].includes(action.key)) return { ok: false, error: '낼 수 없는 패예요' };
      g.events = [];
      resumeFlow(room, action);
      return { ok: true };
    case 'choose':
      if (act !== 'choose' || !p.matches.includes(action.key)) return { ok: false, error: '고를 수 없는 패예요' };
      g.events = [];
      resumeFlow(room, action);
      return { ok: true };
    case 'shake':
      if (act !== 'shake' || (action.value !== 'shake' && action.value !== 'no')) return { ok: false, error: '잘못된 선택이에요' };
      g.events = [];
      resumeFlow(room, action);
      return { ok: true };
    case 'gostop':
      if (act !== 'gostop' || !['stop', 'go', 'skip'].includes(action.value)) return { ok: false, error: '잘못된 선택이에요' };
      g.events = [];
      resumeFlow(room, action);
      return { ok: true };
    case 'kukjin':
      return { ok: false, error: '국진 선택을 기다리는 중이에요' };
    default:
      return { ok: false, error: '알 수 없는 요청이에요' };
  }
}

/* 정산 후: 다음 판(재대결) 준비 완료 */
function nextRound(room, seat) {
  const g = room && room.g;
  if (!g || !g.roundOver) return { ok: false, error: '아직 판이 끝나지 않았어요' };
  if (g.readyNext[seat]) return { ok: true, noop: true };
  g.events = [];
  g.readyNext[seat] = true;
  emit(room, { t: 'sync' });
  if (g.readyNext[0] && g.readyNext[1]) {
    g.round++;
    g.settlement = null; g.nagari = false;
    ev(room, 'rematch', { round: g.round });
    startFlow(room, flowStartRound);
  }
  return { ok: true };
}

/* 오링 무료 충전 (하루 3회, 1,000만 냥) + 다음 판 준비 */
function freeCharge(room, seat) {
  const g = room && room.g;
  if (!g || !g.roundOver) return { ok: false, error: '판이 끝난 뒤에 충전할 수 있어요' };
  const pl = room.players[seat];
  if (!pl) return { ok: false, error: '플레이어 없음' };
  if (pl.money > 0) return { ok: false, error: '판돈이 남아 있어요' };
  if (g.readyNext[seat]) return { ok: true, noop: true };
  const today = todayKey();
  if (!pl.free || pl.free.date !== today) pl.free = { date: today, used: 0 };
  if (pl.free.used >= FREE_CHARGE_MAX) return { ok: false, error: '오늘 무료 충전 3회를 모두 사용했어요' };
  pl.free.used++;
  pl.money = FREE_CHARGE_AMOUNT;
  g.events = [];
  g.readyNext[seat] = true;
  ev(room, 'free_charge', { seat, used: pl.free.used });
  emit(room, { t: 'sync' });
  if (g.readyNext[0] && g.readyNext[1]) {
    g.round++;
    g.settlement = null; g.nagari = false;
    startFlow(room, flowStartRound);
  }
  return { ok: true, left: FREE_CHARGE_MAX - pl.free.used };
}

/* 국진 팝업 등 입력 대기 자동 해제(끊김 대비) */
function tick(room, now) {
  const g = room && room.g; if (!g || !g.pending) return false;
  if (g.pending.type === 'kukjin' && now - g.pendingSince > 12000) {
    g.events = [];
    resumeFlow(room, { act: 'kukjin', asPi: false, auto: true });
    return true;
  }
  return false;
}

export {
  DECK48, DECK51, BONUS_CARDS, BONUS_KEYS, CARD_BY_KEY, ANTE_PRESETS, THRESHOLD, ROUND_ITEM_MAX,
  START_MONEY, FREE_CHARGE_AMOUNT, POINT_VALUE, FREE_CHARGE_MAX, MONEY_MAX,
  antePoint, startGame, newGame, handleAction, nextRound, freeCharge, tick,
  snapshotFor, rawSnap, redact, pendingFor, takeEvents, findShakeMonths, findBombMonths,
  scoreBreakdown, currentScore, applyGo, computeSettlement, monthOf, isBombPassKey, isBonusKey, isBonusCard, hasKukjin, todayKey,
  JOKBO_SETS, jokboSetCount, jokboSetProgress, willBeFinalTurn
};
