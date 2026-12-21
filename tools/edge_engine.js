/* 엔진 규칙 경계 테스트: 폭탄 / 나가리 / 판 소진 승리 / 고·스톱 / 국진 전환
   + 고정 규칙(점당 100냥 · 1,000만 냥) / 각자 보유 판돈 / 올인 한도 정산 / 무료 충전 3회 */
'use strict';
const engine = require('../engine');
const assert = require('assert');
function mkRoom(money0 = engine.START_MONEY, money1 = engine.START_MONEY) {
  return {
    code: '1234', status: 'waiting', ante: engine.START_MONEY, startMoney: engine.START_MONEY, pointValue: engine.POINT_VALUE, allowItems: true,
    players: [
      { token: 'a', name: '방장', seat: 0, connected: true, ready: true, money: money0, free: null },
      { token: 'b', name: '손님', seat: 1, connected: true, ready: true, money: money1, free: null }
    ], g: null
  };
}
function newActive(money0, money1) {
  // 첫 딜에서 총통(같은 월 4장)으로 즉시 정산되는 드문 경우를 피해 실제 턴이 있는 판을 시작한다
  for (let i = 0; i < 50; i++) {
    const room = mkRoom(money0, money1); engine.startGame(room);
    if (!room.g.roundOver && room.g.pending) return room;
    engine.takeEvents(room);
  }
  throw new Error('no active round deal');
}

// ---- 0) 고정 규칙 상수 & 각자 보유 판돈 스냅샷 반영 ----
{
  assert.strictEqual(engine.START_MONEY, 10000000);
  assert.strictEqual(engine.FREE_CHARGE_AMOUNT, 10000000);
  assert.strictEqual(engine.POINT_VALUE, 100);
  const room = newActive(1500000, 700);
  assert.strictEqual(room.pointValue, 100);
  const s0 = engine.snapshotFor(room, 0), s1 = engine.snapshotFor(room, 1);
  assert.deepStrictEqual(s0.money, [1500000, 700], 'per-player money in snapshot (seat 0)');
  assert.deepStrictEqual(s1.money, [1500000, 700], 'per-player money in snapshot (seat 1)');
  assert.strictEqual(s0.pointValue, 100, 'snapshot pointValue 100');
  assert.strictEqual(s0.startMoney, 10000000, 'snapshot startMoney 10,000,000');
  console.log('fixed rules + per-player money snapshot OK');
  engine.takeEvents(room);
}

// ---- 1) 폭탄: 손패 같은 월 3장 + 바닥 1장 → 자동 발동 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:yeol', '5:tti:g', '5:pi:1', '1:pi:1', '2:pi:1', '4:pi:1'];
  room.g.floor = ['5:pi:2', '6:pi:1'];
  room.g.deck = ['9:pi:1', '10:pi:1', '11:pi:1'];
  room.g.eaten[opp] = ['6:pi:2'];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '5:yeol' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  console.log('bomb events:', evs.map(e => e.t).join(','));
  assert(evs.some(e => e.t === 'bombPlay') && evs.some(e => e.t === 'bombEat') && evs.some(e => e.t === 'bombMult') && evs.some(e => e.t === 'bombPasses'));
  assert.strictEqual(room.g.eaten[seat].filter(k => k.startsWith('5:')).length, 4);
  assert.strictEqual(room.g.hands[seat].filter(k => k.startsWith('bp:')).length, 2);
  assert.strictEqual(room.g.eaten[seat].filter(k => k === '6:pi:2').length, 1, 'stole a pi');
  assert(room.g.mult[seat] >= 2);
  console.log('bomb path OK; pending now', JSON.stringify(room.g.pending && { t: room.g.pending.type, seat: room.g.pending.seat }));
}

// ---- 2) 나가리 (더미·손패 소진, 아무도 7점 미만) → 다음 판 ×2 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['1:pi:1'];
  room.g.floor = ['8:pi:1', '9:pi:1'];
  room.g.deck = [];
  room.g.hands[opp] = [];
  room.g.eaten = [[], []];
  room.g.goCount = [0, 0];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '1:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room).map(e => e.t);
  console.log('nagari events:', evs.join(','));
  assert(room.g.roundOver && room.g.nagari && room.g.settlement.nagari && room.g.pendingMult === 2);
  const rr = engine.nextRound(room, 0); const rr2 = engine.nextRound(room, 1);
  assert(rr.ok && rr2.ok);
  console.log('after nagari next round: round', room.g.round, 'roundMult', room.g.roundMult, 'turn', room.g.turn, 'pending', room.g.pending && room.g.pending.type);
  assert.strictEqual(room.g.round, 2); assert.strictEqual(room.g.roundMult, 2);
  assert.strictEqual(room.g.turn, 1);
}

// ---- 3) 판 소진 승리(스톱 없이 7점 이상) · 점당 100냥 정산 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['1:pi:1'];
  room.g.floor = ['8:pi:1'];
  room.g.deck = [];
  room.g.hands[opp] = [];
  room.g.eaten[seat] = ['1:gwang', '3:gwang', '8:gwang', '2:yeol', '4:yeol', '8:yeol', '1:tti:h', '2:tti:h', '3:tti:h'];
  room.g.eaten[opp] = ['6:pi:1'];
  room.g.goCount = [0, 0];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '1:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room).map(e => e.t);
  console.log('exhaust-win events:', evs.join(','));
  assert(room.g.roundOver && !room.g.nagari && room.g.settlement.winner === seat);
  const st = room.g.settlement;
  console.log('settlement:', JSON.stringify({ raw: st.raw, go: st.go, final: st.finalScore, unit: st.unit, per: st.per, pot: st.pot, allIn: st.allIn, losers: st.losers.map(l => ({ seat: l.seat, mult: l.mult, flags: l.flags.map(f => f.key), calcPay: l.calcPay, pay: l.pay, allIn: l.allIn })) }));
  console.log('money:', room.players.map(p => p.money));
  assert.strictEqual(st.unit, 100, 'unit 100');
  assert.strictEqual(st.per, st.finalScore * 100, 'per = finalScore × 100');
  assert.strictEqual(st.allIn, false, 'default 10M is not all-in');
  assert.strictEqual(room.players.reduce((a, p) => a + p.money, 0), 2 * engine.START_MONEY);
  assert.strictEqual(room.players[seat].money, engine.START_MONEY + st.pot);
  assert.strictEqual(room.players[opp].money, engine.START_MONEY - st.pot);
}

// ---- 4) 고/스톱: 스톱 → 정산 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['1:pi:1'];
  room.g.floor = ['8:pi:1'];
  room.g.deck = ['9:pi:1'];
  room.g.hands[opp] = ['2:pi:1'];
  room.g.eaten[seat] = ['1:gwang', '3:gwang', '8:gwang', '2:yeol', '4:yeol', '8:yeol', '1:tti:h', '2:tti:h', '3:tti:h'];
  room.g.eaten[opp] = ['6:pi:1'];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: '1:pi:1' });
  const p = room.g.pending;
  assert(p && p.type === 'gostop' && p.score >= 7, JSON.stringify(p));
  console.log('gostop prompt score', p.score);
  // 국진 전환으로 점수가 내려가면 프롬프트 자동 해제(skip) 경로 확인
  room.g.eaten[seat].push('9:yeol');
  room.g.kukjinPi[seat] = false;
  engine.takeEvents(room);
  const rk = engine.handleAction(room, seat, { act: 'kukjin', asPi: true });
  assert(rk.ok, JSON.stringify(rk));
  const afterK = room.g.pending;
  console.log('after kukjin toggled: pending =', afterK && afterK.type, 'score =', afterK && afterK.score);
  if (afterK && afterK.type === 'gostop') {
    const r = engine.handleAction(room, seat, { act: 'gostop', value: 'stop' });
    assert(r.ok && room.g.roundOver && room.g.settlement.via === 'stop');
    console.log('stop settle OK pot', room.g.settlement.pot);
  } else {
    console.log('kukjin lowered score below threshold → prompt skipped, pending =', JSON.stringify(afterK));
  }
}

// ---- 5) 소지 금액 한도 정산(올인): 계산 금액 > 패자 보유 판돈 → 보유액만 정산 · 패자 정확히 0냥 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.players[seat].money = 5000000; room.players[opp].money = 300;   // 승자 500만 냥 · 패자 300냥
  const winnerHave = room.players[seat].money, loserHave = room.players[opp].money;
  room.g.hands[seat] = ['1:pi:1'];
  room.g.floor = ['8:pi:1'];
  room.g.deck = [];
  room.g.hands[opp] = [];
  room.g.eaten[seat] = ['1:gwang', '3:gwang', '8:gwang', '2:yeol', '4:yeol', '8:yeol', '1:tti:h', '2:tti:h', '3:tti:h'];
  room.g.eaten[opp] = ['6:pi:1'];
  room.g.goCount = [0, 0];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '1:pi:1' });
  assert(r.ok, JSON.stringify(r));
  engine.takeEvents(room);
  const st = room.g.settlement;
  assert(st && st.winner === seat && !st.nagari);
  const l = st.losers.find(x => x.seat === opp);
  console.log('all-in settlement:', JSON.stringify({ finalScore: st.finalScore, per: st.per, calcPot: st.calcPot, pot: st.pot, allIn: st.allIn, loser: { calcPay: l.calcPay, pay: l.pay, allIn: l.allIn } }), 'money:', room.players.map(p => p.money));
  assert(l.calcPay > loserHave, 'calcPay exceeds loser money');
  assert.strictEqual(l.calcPay, st.per * l.mult);
  assert.strictEqual(l.pay, loserHave, 'actualPay = min(calcPay, loser money) = loser money');
  assert.strictEqual(l.allIn, true);
  assert.strictEqual(st.allIn, true);
  assert.strictEqual(st.calcPot, l.calcPay);
  assert.strictEqual(st.pot, loserHave, 'winner takes only loser actual money');
  assert.strictEqual(room.players[opp].money, 0, 'loser ends at exactly 0 (never negative)');
  assert.strictEqual(room.players[seat].money, winnerHave + loserHave, 'winner gains actualPay');
  assert.strictEqual(room.players.reduce((a, p) => a + p.money, 0), winnerHave + loserHave, 'total money preserved (no negative)');
}

// ---- 6) 무료 충전: 1,000만 냥 · 하루 3회 제한 · 충전 후 다음 판 ----
{
  const room = newActive();
  room.g.roundOver = true; room.g.settlement = { nagari: true };
  room.g.pending = null;
  const loserSeat = 1;
  const pl = room.players[loserSeat];
  room.players[0].money = 10000000; pl.money = 0; pl.free = null; room.players[0].free = null;
  assert.strictEqual(pl.money, 0);
  const r1 = engine.freeCharge(room, 1);
  assert(r1.ok, JSON.stringify(r1));
  assert.strictEqual(pl.money, 10000000, 'free charge refills 10,000,000');
  assert.strictEqual(r1.left, 2);
  room.g.readyNext[1] = false; pl.money = 0;
  const r2 = engine.freeCharge(room, 1); assert(r2.ok && r2.left === 1);
  room.g.readyNext[1] = false; pl.money = 0;
  const r3 = engine.freeCharge(room, 1); assert(r3.ok && r3.left === 0);
  room.g.readyNext[1] = false; pl.money = 0;
  const r4 = engine.freeCharge(room, 1);
  assert(!r4.ok && /모두 사용/.test(r4.error || ''), JSON.stringify(r4));
  assert.strictEqual(pl.free.used, 3, 'daily limit 3');
  // 충전 후 snapshot freeLeft 반영
  const s1 = engine.snapshotFor(room, 1);
  assert.strictEqual(s1.freeLeft, 0, 'freeLeft 0 after 3 charges');
  console.log('free charge OK (10,000,000 · 3/day limit)');
}
// ---- 7) 수거 애니메이션 타이밍: 손패 짝은 바로 먹지 않고, 덱 뒤집기 후 뻑이 아니면 한꺼번에 수거 ----
function allKeysOf(room) {
  const g = room.g; const out = [];
  out.push(...g.deck, ...g.floor, ...g.hands[0], ...g.hands[1], ...g.eaten[0], ...g.eaten[1]);
  if (g.drawn) out.push(g.drawn);
  return out.filter(k => !k.startsWith('bp:'));
}
function assertDeck51(room) {
  const ks = allKeysOf(room);
  assert.strictEqual(ks.length, 51, '51 cards conserved: ' + ks.length);
  assert.strictEqual(new Set(ks).size, 51, '51 cards unique');
  engine.BONUS_KEYS.forEach(bk => assert(ks.includes(bk), 'bonus missing ' + bk));
}
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:yeol', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:tti:g', '6:pi:1'];
  room.g.deck = ['9:pi:1', '10:pi:1'];
  room.g.eaten = [[], []];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '5:yeol' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('deferred-collect events:', names.join(','));
  const iSlap = evs.findIndex(e => e.t === 'slap'), iFlip = evs.findIndex(e => e.t === 'flip'), iEat = evs.findIndex(e => e.t === 'eat');
  assert(iSlap >= 0 && iFlip >= 0 && iEat >= 0, 'slap/flip/eat all present');
  assert(iSlap < iFlip && iFlip < iEat, 'order must be slap → flip → eat');
  assert.strictEqual(evs[iSlap].matched, true, 'slap matched flag');
  // slap 시점: 손패 카드가 바닥에 머물러 있고 아직 안 먹었다
  const sSlap = evs[iSlap].snap;
  assert(sSlap.floor.includes('5:yeol') && sSlap.floor.includes('5:tti:g'), 'hand card stays on floor at slap');
  assert.strictEqual(sSlap.eaten[seat].length, 0, 'nothing eaten at slap');
  // flip 시점에도 아직 바닥에 머물러 있다
  const sFlip = evs[iFlip].snap;
  assert(sFlip.floor.includes('5:yeol') && sFlip.floor.includes('5:tti:g'), 'hand pair still on floor while flipping');
  assert.strictEqual(sFlip.eaten[seat].length, 0, 'nothing eaten at flip');
  // eat 시점: 손패 짝을 한꺼번에 수거
  assert.deepStrictEqual(evs[iEat].keys.slice().sort(), ['5:tti:g', '5:yeol'].sort(), 'eat collects hand pair together');
  assert(room.g.eaten[seat].includes('5:yeol') && room.g.eaten[seat].includes('5:tti:g'));
  assert(!room.g.floor.includes('5:yeol') && !room.g.floor.includes('5:tti:g'));
  assert(room.g.floor.includes('9:pi:1'), 'unmatched flipped card lands on floor');
}

// ---- 8) 뻑이 나면 손패 짝도 수거되지 않고 바닥에 쌓여 남는다 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:yeol', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:tti:g', '7:pi:1', '7:pi:2'];
  room.g.deck = ['7:yeol', '9:pi:1'];
  room.g.eaten = [[], []];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '5:yeol' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bbeok-cancel events:', names.join(','));
  assert(evs.some(e => e.t === 'bbeok'), 'bbeok event');
  assert(!evs.some(e => e.t === 'eat'), 'no eat when bbeok cancels collection');
  assert.strictEqual(room.g.eaten[seat].length, 0, 'seat ate nothing on bbeok');
  assert(room.g.floor.includes('5:yeol') && room.g.floor.includes('5:tti:g'), 'hand pair remains on floor after bbeok');
  assert(room.g.floor.includes('7:yeol') && room.g.floor.includes('7:pi:1') && room.g.floor.includes('7:pi:2'), 'bbeok triplet on floor');
  assert.strictEqual(room.g.floor.length, 5, 'floor stacks 5 cards');
}

// ---- 9) 마지막 턴 예외: 쪽 없음 · 쓸 없음 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['1:pi:1'];
  room.g.hands[opp] = [];
  room.g.floor = ['1:pi:2', '2:yeol'];
  room.g.deck = ['2:pi:1'];
  room.g.eaten = [[], ['4:pi:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '1:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('last-turn events:', names.join(','));
  assert(evs.some(e => e.t === 'eat'), 'cards still collected');
  assert(!evs.some(e => e.t === 'jjok'), 'no jjok on final turn');
  assert(!evs.some(e => e.t === 'piMove' && e.moved), 'no pi steal on final turn');
  assert(!evs.some(e => e.t === 'sseul'), 'no sseul on final turn');
  assert.deepStrictEqual(room.g.eaten[opp], ['4:pi:1'], 'opponent keeps pi');
  assert(room.g.roundOver, 'round over after final turn');
}
// ---- 9b) 쪽(정식): 바닥에 같은 월 0장 + 손패 1장 + 덱 뒤집기 같은 월 1장 = 2장 → 2장 수거 + 상대 피 1장 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['9:pi:1', '3:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1', '6:pi:1'];
  room.g.deck = ['9:pi:2', '10:pi:1', '11:pi:1'];
  room.g.eaten = [[], ['4:pi:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('jjok events:', names.join(','));
  assert(evs.some(e => e.t === 'slap' && e.key === '9:pi:1' && e.matched === false), 'slap matched=false (바닥에 9월 짝 없음)');
  assert(evs.some(e => e.t === 'flip' && e.key === '9:pi:2'), 'flipped same month 9');
  const iEat = evs.findIndex(e => e.t === 'eat');
  const iJjok = evs.findIndex(e => e.t === 'jjok');
  assert(iEat >= 0 && iJjok > iEat, 'eat(2장 수거) → jjok 순서');
  assert.deepStrictEqual(evs[iEat].keys.slice().sort(), ['9:pi:1', '9:pi:2'], '방금 낸 패 + 뒤집은 패 2장 모두 수거');
  assert(evs.some(e => e.t === 'jjok'), 'jjok event');
  assert(evs.some(e => e.t === 'piMove' && e.moved && e.kind === 'steal'), 'piMove steal emitted');
  assert.deepStrictEqual(room.g.eaten[opp], [], 'opponent pi stolen');
  assert(room.g.eaten[seat].includes('4:pi:1'), 'seat stole 1 pi');
  assert(room.g.eaten[seat].includes('9:pi:1') && room.g.eaten[seat].includes('9:pi:2'), 'both jjok cards eaten');
  assert(!room.g.floor.includes('9:pi:1') && !room.g.floor.includes('9:pi:2'), 'jjok cards removed from floor');
  assert.strictEqual(room.g.pending && room.g.pending.seat, opp, 'turn passes to opponent (non-final turn)');
  // 상대 패 비공개: 쪽 진행 중 어느 스냅샷에도 상대 손패 키가 없어야 한다
  for (const e of evs) {
    if (!e.snap) continue;
    const forOpp = JSON.stringify(engine.redact(e.snap, opp));
    const forSeat = JSON.stringify(engine.redact(e.snap, seat));
    assert(!forOpp.includes('"3:pi:1"'), 'my remaining hand key hidden from opponent at ' + e.t);
    assert(!forSeat.includes('"12:pi:1"'), 'opponent hand key hidden from seat at ' + e.t);
  }
  const oppSnap = JSON.stringify(engine.snapshotFor(room, opp));
  assert(!oppSnap.includes('"3:pi:1"'), 'my remaining hand hidden from opponent state');
  assert(engine.snapshotFor(room, seat).myHand.includes('3:pi:1'), 'my remaining hand visible to me');
}

// ---- 9c) 마지막 손패를 내는 턴(덱이 남아도)에도 쪽 미발동: 2장은 수거, 피 1장은 안 가져온다 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['9:pi:1'];
  room.g.hands[opp] = [];
  room.g.floor = ['5:pi:1', '6:pi:1'];
  room.g.deck = ['9:pi:2', '10:pi:1'];
  room.g.eaten = [[], ['4:pi:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('last-hand-turn jjok-skip events:', names.join(','));
  const eat = evs.find(e => e.t === 'eat' && Array.isArray(e.keys) && e.keys.includes('9:pi:2'));
  assert(eat && eat.keys.includes('9:pi:1'), '칙 2장은 그대로 수거된다');
  assert(!evs.some(e => e.t === 'jjok'), '마지막 손패 턴: 쪽 없음(덱이 남아도)');
  assert(!evs.some(e => e.t === 'piMove' && e.moved), '마지막 손패 턴: 피 1장 안 가져옴');
  assert.deepStrictEqual(room.g.eaten[opp], ['4:pi:1'], 'opponent keeps pi on last hand turn');
  assert(room.g.log.some(l => l.name === 'jjok_skip_final'), 'jjok_skip_final logged');
  assert(room.g.eaten[seat].includes('9:pi:1') && room.g.eaten[seat].includes('9:pi:2'), '칙 2장 eaten');
}

// ---- 9d) 덱 마지막 장이자 마지막 턴: 쪽·쓸 모두 미발동(칙 2장 수거·바닥 빔) ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['9:pi:1'];
  room.g.hands[opp] = [];
  room.g.floor = [];
  room.g.deck = ['9:pi:2'];
  room.g.eaten = [[], ['4:pi:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('final-turn jjok-skip events:', names.join(','));
  assert(evs.some(e => e.t === 'eat' && e.keys.includes('9:pi:1') && e.keys.includes('9:pi:2')), '칙 2장 수거');
  assert(!evs.some(e => e.t === 'jjok'), '마지막 턴: 쪽 없음');
  assert(!evs.some(e => e.t === 'piMove' && e.moved), '마지막 턴: 피 1장 안 가져옴');
  assert(!evs.some(e => e.t === 'sseul'), '마지막 턴: 쓸 없음');
  assert.deepStrictEqual(room.g.eaten[opp], ['4:pi:1'], 'opponent keeps pi');
  assert(room.g.roundOver, 'round over after final turn');
}

// ---- 9e) 따닥(정식): 바닥 같은 월 2장 + 손패 1장 + 덱 뒤집기 같은 월 1장 = 4장 → 모두 수거 + 상대 피 1장 (쪽 아님) ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['10:pi:2', '3:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['10:pi:1', '10:yeol', '5:pi:1'];
  room.g.deck = ['10:tti:c', '11:pi:1'];
  room.g.eaten = [[], ['4:pi:1']];
  engine.takeEvents(room);
  const r1 = engine.handleAction(room, seat, { act: 'play', key: '10:pi:2' });
  assert(r1.ok && room.g.pending && room.g.pending.type === 'choose', '바닥 2장 중 선택 대기');
  const r2 = engine.handleAction(room, seat, { act: 'choose', key: '10:pi:1' });
  assert(r2.ok, JSON.stringify(r2));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('ttadak events:', names.join(','));
  assert(evs.some(e => e.t === 'ttadak'), 'ttadak event');
  assert(!evs.some(e => e.t === 'jjok'), '따닥은 쪽 아님');
  assert(!evs.some(e => e.t === 'bbeok'), '따닥은 뻑 아님');
  const eatT = evs.find(e => e.t === 'eat' && Array.isArray(e.keys) && e.keys.includes('10:tti:c'));
  assert(eatT && ['10:pi:2', '10:pi:1', '10:yeol', '10:tti:c'].every(k => eatT.keys.includes(k)), '4장 모두 수거');
  assert(evs.some(e => e.t === 'piMove' && e.moved && e.kind === 'steal'), '따닥 피 1장 steal');
  assert.deepStrictEqual(room.g.eaten[opp], [], 'opponent pi stolen');
  assert(room.g.eaten[seat].includes('4:pi:1'), 'seat stole 1 pi');
  assert(!room.g.floor.some(k => k.startsWith('10:')), '10월 패 바닥에 없음');
}

// ---- 9f) 뻑(정식): 바닥 같은 월 1장 + 손패 1장 + 덱 뒤집기 같은 월 1장 = 3장 → 모두 바닥에 남김 + 상대에게 피 1장 (쪽 아님) ----
//     이어서 상대가 그 월 4번째 패를 내서 4장을 먹으면 뻑 먹기(상대 피 1장 steal)
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:yeol', '3:pi:1'];
  room.g.hands[opp] = ['5:pi:2'];
  room.g.floor = ['5:tti:g', '7:pi:1'];
  room.g.deck = ['5:pi:1', '10:pi:1', '11:pi:1'];
  room.g.eaten = [['6:pi:1', '8:pi:1'], ['4:pi:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '5:yeol' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bbeok-from-pair events:', names.join(','));
  assert(evs.some(e => e.t === 'bbeok' && e.seat === seat && e.month === 5), 'bbeok event for month 5');
  assert(!evs.some(e => e.t === 'eat'), '뻑: 아무 패도 수거하지 않음');
  assert(!evs.some(e => e.t === 'jjok'), '뻑은 쪽 아님');
  assert(!evs.some(e => e.t === 'ttadak'), '뻑은 따닥 아님');
  assert.strictEqual(room.g.floor.filter(k => engine.monthOf(k) === 5).length, 3, '5월 패 3장이 바닥에 남는다');
  assert(['5:yeol', '5:tti:g', '5:pi:1'].every(k => room.g.floor.includes(k)), '낸 패·바닥 패·뒤집은 패 모두 바닥');
  assert.strictEqual(room.g.beokkBy[5], seat, 'beokkBy[5] = seat');
  assert(evs.some(e => e.t === 'piMove' && e.moved && e.kind === 'give'), '뻑친 사람이 상대에게 피 1장 준다');
  assert(!room.g.eaten[seat].includes('6:pi:1'), 'seat lost 1 pi');
  assert(room.g.eaten[opp].includes('6:pi:1') && room.g.eaten[opp].includes('4:pi:1'), 'opponent gained 1 pi');
  assert.strictEqual(room.g.pending && room.g.pending.seat, opp, 'turn passes to opponent');
  // 이어서 상대가 5월 4번째 패(5:pi:2)를 내어 4장을 먹는다 → 뻑 먹기: 상대에게서 피 1장 steal
  const r2 = engine.handleAction(room, opp, { act: 'play', key: '5:pi:2' });
  assert(r2.ok, JSON.stringify(r2));
  const evs2 = engine.takeEvents(room);
  const names2 = evs2.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bbeok-eat events:', names2.join(','));
  assert(evs2.some(e => e.t === 'eat' && ['5:yeol', '5:tti:g', '5:pi:1', '5:pi:2'].every(k => e.keys.includes(k))), '뻑 4장 한꺼번에 수거');
  assert(evs2.some(e => e.t === 'bbeokEat' && e.seat === opp), 'bbeokEat event');
  assert(evs2.some(e => e.t === 'piMove' && e.moved && e.kind === 'steal'), '뻑 먹기: 피 1장 steal');
  assert(!evs2.some(e => e.t === 'jjok'), '뻑 먹기는 쪽 아님');
  assert.strictEqual(room.g.beokkBy[5], undefined, 'beokkBy[5] cleared');
  assert(room.g.eaten[opp].includes('8:pi:1'), 'opponent stole seat pi (8:pi:1)');
  assert(!room.g.eaten[seat].includes('8:pi:1'), 'seat lost 1 pi to bbeok eat');
}

// ---- 9g) 회귀(라이브 버그): 손패로 바닥 1장(5월)을 맞춘 뒤, 뒤집은 패가 바닥의 다른 월(9월) 1장과 맞으면
//     쪽이 아니라 일반 수거(2쌍 먹기)다 — 쪽 이벤트·피 이동 없음 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:yeol', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:tti:g', '9:pi:1'];
  room.g.deck = ['9:pi:2', '10:pi:1'];
  room.g.eaten = [[], ['4:pi:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '5:yeol' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('two-pair (no jjok regression) events:', names.join(','));
  assert(evs.some(e => e.t === 'slap' && e.key === '5:yeol' && e.matched === true), '손패 매칭 있음(slap matched=true)');
  assert(!evs.some(e => e.t === 'jjok'), '다른 월 바닥 패와 맞았을 때 쪽 아님');
  assert(!evs.some(e => e.t === 'ttadak'), '따닥 아님');
  assert(!evs.some(e => e.t === 'bbeok'), '뻑 아님');
  assert(!evs.some(e => e.t === 'piMove'), '일반 수거: 피 이동 없음');
  const eat = evs.find(e => e.t === 'eat' && Array.isArray(e.keys) && e.keys.length === 4);
  assert(eat && ['5:yeol', '5:tti:g', '9:pi:1', '9:pi:2'].every(k => eat.keys.includes(k)), '두 쌍 4장 일반 수거(5월 쌍 + 9월 쌍)');
  assert.deepStrictEqual(room.g.eaten[opp], ['4:pi:1'], 'opponent keeps pi');
  assert(!room.g.eaten[seat].includes('4:pi:1'), 'seat takes no opponent pi');
  assert(room.g.eaten[seat].includes('5:yeol') && room.g.eaten[seat].includes('5:tti:g') && room.g.eaten[seat].includes('9:pi:1') && room.g.eaten[seat].includes('9:pi:2'), 'all 4 collected');
}

// ---- 9h) 쪽: 상대 피가 없으면 0장(이벤트는 발동, moved=false) ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['9:pi:1', '3:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1', '6:pi:1'];
  room.g.deck = ['9:pi:2', '10:pi:1'];
  room.g.eaten = [[], ['1:gwang', '3:gwang']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  assert(evs.some(e => e.t === 'jjok'), 'jjok event still emitted');
  assert(evs.some(e => e.t === 'piMove' && e.moved === false && e.kind === 'steal'), 'piMove moved=false');
  assert.deepStrictEqual(room.g.eaten[opp], ['1:gwang', '3:gwang'], 'opponent eaten unchanged (no pi to steal)');
  assert(room.g.eaten[seat].includes('9:pi:1') && room.g.eaten[seat].includes('9:pi:2'), '2장 수거');
}

// ---- 9i) 쪽: 상대에게 1피가 없으면 쌍피·보너스 중 피 값이 낮은 1장을 가져온다(일반 쌍피 우선) ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['9:pi:1', '3:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1', '6:pi:1'];
  room.g.deck = ['9:pi:2', '10:pi:1'];
  room.g.eaten = [[], ['bonus:pi3:1', 'bonus:pi2:1', '11:pi:2']];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(room.g.eaten[seat].includes('11:pi:2'), 'takes regular double-pi (2피) before bonus cards');
  assert(!room.g.eaten[seat].includes('bonus:pi3:1') && !room.g.eaten[seat].includes('bonus:pi2:1'), 'bonus cards kept');
  assert.strictEqual(engine.scoreBreakdown(room, seat).piSum, 4, 'jjok pair 2피 + stolen double-pi 2피 = 4피');
}
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['9:pi:1', '3:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1', '6:pi:1'];
  room.g.deck = ['9:pi:2', '10:pi:1'];
  room.g.eaten = [[], ['bonus:pi3:1', 'bonus:pi2:1']];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(room.g.eaten[seat].includes('bonus:pi2:1'), 'only bonus cards → takes lowest 2피 bonus card');
  assert(!room.g.eaten[seat].includes('bonus:pi3:1'), '3피 bonus card kept');
}

// ---- 9j) 보너스 패 사용 후 턴 유지 → 이어지는 일반 패 턴에서 쪽 정상 판정 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['bonus:pi2:1', '9:pi:1', '3:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1', '6:pi:1'];
  room.g.deck = ['7:pi:1', '9:pi:2', '10:pi:1'];
  room.g.eaten = [[], ['4:pi:1', '2:pi:1']];
  engine.takeEvents(room);
  const r1 = engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi2:1' });
  assert(r1.ok, JSON.stringify(r1));
  const evs1 = engine.takeEvents(room);
  assert(room.g.pending && room.g.pending.type === 'play' && room.g.pending.seat === seat, 'bonus keeps turn: ' + JSON.stringify(room.g.pending));
  assert(room.g.hands[seat].includes('7:pi:1') && room.g.eaten[seat].includes('4:pi:1'), 'bonus: supplied 7:pi:1 + stole 4:pi:1');
  const r2 = engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(r2.ok, JSON.stringify(r2));
  const evs2 = engine.takeEvents(room);
  const names2 = evs2.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bonus-then-jjok events:', names2.join(','));
  assert(evs2.some(e => e.t === 'slap' && e.key === '9:pi:1' && e.matched === false), 'after bonus: normal play with no floor match');
  assert(evs2.some(e => e.t === 'flip' && e.key === '9:pi:2'), 'flipped 9:pi:2 (next deck card after supply)');
  assert(evs2.some(e => e.t === 'eat' && e.keys.includes('9:pi:1') && e.keys.includes('9:pi:2')), 'jjok 2 cards eaten');
  assert(evs2.some(e => e.t === 'jjok'), 'jjok fires after bonus-kept turn');
  assert(evs2.some(e => e.t === 'piMove' && e.moved && e.kind === 'steal'), 'jjok steal after bonus-kept turn');
  assert(room.g.eaten[seat].includes('2:pi:1'), 'stole next 1-pi (2:pi:1)');
  assert(!room.g.eaten[opp].some(k => k === '4:pi:1' || k === '2:pi:1'), 'opponent pi taken by bonus + jjok');
  assert.strictEqual(room.g.pending && room.g.pending.seat, opp, 'turn now passes to opponent after the normal play');
  assert(!evs1.some(e => e.t === 'jjok'), 'no jjok during bonus play itself');
}

// ---- 9k) 폭탄 패(💣 뒤집기 전용)로 뒤집었을 때 바닥 1장과 맞아도 쪽이 아니다(일반 수거 2장) ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:yeol', '5:tti:g', '5:pi:1', '3:pi:1'];
  room.g.hands[opp] = ['4:pi:1'];
  room.g.floor = ['5:pi:2', '9:pi:1'];
  room.g.deck = ['9:pi:2', '10:yeol', '11:pi:1', '12:yeol'];
  room.g.eaten = [[], ['2:pi:1']];
  engine.takeEvents(room);
  const rBomb = engine.handleAction(room, seat, { act: 'play', key: '5:yeol' });
  assert(rBomb.ok, JSON.stringify(rBomb));
  const evsBomb = engine.takeEvents(room);
  assert(evsBomb.some(e => e.t === 'bombPlay') && evsBomb.some(e => e.t === 'bombPasses'), 'bomb resolved');
  assert(!evsBomb.some(e => e.t === 'jjok'), 'no jjok during bomb');
  const bpKeys = room.g.hands[seat].filter(k => engine.isBombPassKey(k));
  assert.strictEqual(bpKeys.length, 2, 'two bomb-pass cards granted');
  assert.strictEqual(room.g.pending && room.g.pending.seat, opp, 'opponent turn after bomb');
  // 상대: 4:pi:1 내기 → 9:pi:2 뒤집혀 9월 쌍 수거(일반)
  const rOpp = engine.handleAction(room, opp, { act: 'play', key: '4:pi:1' });
  assert(rOpp.ok, JSON.stringify(rOpp));
  engine.takeEvents(room);
  assert.strictEqual(room.g.pending && room.g.pending.seat, seat, 'seat turn returns');
  // 이어서 폭탄 패로 뒤집기: 바닥에 10월 1장이 있는 상태에서 10:yeol 뒤집힘 → 매칭 1장이지만 쪽 아님
  room.g.floor = ['10:pi:2'];
  room.g.deck = ['10:yeol', '12:yeol'];
  engine.takeEvents(room);
  const rBp = engine.handleAction(room, seat, { act: 'play', key: bpKeys[0] });
  assert(rBp.ok, JSON.stringify(rBp));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bombpass-flip events:', names.join(','));
  assert(evs.some(e => e.t === 'bombpass' && e.seat === seat), 'bombpass event');
  assert(evs.some(e => e.t === 'flip' && e.key === '10:yeol'), 'bombpass flips deck card');
  assert(evs.some(e => e.t === 'eat' && e.keys.includes('10:yeol') && e.keys.includes('10:pi:2')), 'matched pair collected normally');
  assert(!evs.some(e => e.t === 'jjok'), 'bombpass flip matching a floor card is NOT jjok');
  assert(!evs.some(e => e.t === 'piMove'), 'no pi steal on bombpass flip');
  assert(room.g.eaten[seat].includes('2:pi:1') && !room.g.eaten[opp].includes('2:pi:1'), 'bomb stole 1 pi; bombpass flip stole nothing');
  assert.strictEqual(room.g.hands[seat].filter(k => engine.isBombPassKey(k)).length, 1, 'one bomb-pass card left');
}



// ---- 10) 보너스 패(손패에서 내기): 즉시 내 피 + 상대 피 1장(1피 우선) + 덱 1장 비공개 보충 + 턴 유지 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['bonus:pi2:1', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['6:pi:1'];
  room.g.deck = ['8:pi:1', '10:pi:1', '9:pi:1'];
  room.g.eaten = [[], ['11:pi:2', '6:pi:2', 'bonus:pi3:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi2:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bonus-play events:', names.join(','));
  assert(evs.some(e => e.t === 'bonusPlay' && e.piVal === 2), 'bonusPlay event');
  assert(evs.some(e => e.t === 'piMove' && e.moved && e.kind === 'steal'), 'steal pi from opponent');
  assert(evs.some(e => e.t === 'bonusSupply' && e.seat === seat), 'deck supply event');
  assert(!evs.some(e => e.t === 'flip'), 'bonus play does not flip a card to the floor');
  assert(room.g.eaten[seat].includes('bonus:pi2:1'), 'bonus card goes straight to eaten');
  assert(room.g.eaten[seat].includes('6:pi:2'), '1-pi stolen first');
  assert(!room.g.eaten[seat].includes('11:pi:2') && !room.g.eaten[seat].includes('bonus:pi3:1'), 'double/triple pi kept when 1-pi exists');
  assert(room.g.hands[seat].length === 2 && room.g.hands[seat].includes('8:pi:1'), 'hand count kept by drawing 1 from deck');
  assert.strictEqual(room.g.deck.length, 2, 'deck lost 1 card for the supply');
  assert.strictEqual(room.g.floor.length, 1, 'floor untouched');
  assert.strictEqual(engine.scoreBreakdown(room, seat).piSum, 3, 'bonus double-pi 2 + stolen 1 pi = 3');
  // 턴 유지: 턴을 넘기지 않고 같은 좌석의 play 대기로 이어지고, 같은 좌석 turn 이벤트가 나온다
  const turns = evs.filter(e => e.t === 'turn');
  assert(turns.length >= 1 && turns[turns.length - 1].seat === seat, 'turn event for the same seat after bonus play');
  assert.strictEqual(room.g.turn, seat, 'g.turn stays on the same seat');
  assert.strictEqual(room.g.turnStart, true, 'turnStart true for kept turn');
  assert(room.g.pending && room.g.pending.type === 'play' && room.g.pending.seat === seat, 'pending play stays on same seat: ' + JSON.stringify(room.g.pending));
  // 비공개: bonusSupply 이벤트에 카드 키 없음 · 상대 스냅샷·상태에 보충 패/남은 손패 없음 · 내 손패에는 있음
  const supEv = evs.find(e => e.t === 'bonusSupply');
  assert(!('key' in supEv) && !('card' in supEv), 'bonusSupply event carries no card key');
  const oppEvView = JSON.stringify(engine.redact(supEv.snap, opp));
  assert(!oppEvView.includes('"8:pi:1"'), 'supplied card key hidden from opponent event snapshot');
  assert(!oppEvView.includes('"1:pi:1"'), 'remaining hand key hidden from opponent event snapshot');
  const oppState = JSON.stringify(engine.snapshotFor(room, opp));
  assert(!oppState.includes('"8:pi:1"'), 'supplied card key hidden from opponent state');
  assert(engine.snapshotFor(room, seat).myHand.includes('8:pi:1'), 'supplied card visible in my own hand');
  // 이어서 보충받은 패를 실제로 내기 → 정상 진행 후 상대 턴으로 넘어간다
  engine.takeEvents(room);
  const r2 = engine.handleAction(room, seat, { act: 'play', key: '8:pi:1' });
  assert(r2.ok, 'supplied card playable on kept turn: ' + JSON.stringify(r2));
  const evs2 = engine.takeEvents(room);
  const names2 = evs2.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bonus-next-play events:', names2.join(','));
  assert(evs2.some(e => e.t === 'slap' && e.key === '8:pi:1'), 'played the supplied card');
  assert(evs2.some(e => e.t === 'flip' && e.key === '10:pi:1'), 'flipped next deck card');
  assert(room.g.pending && room.g.pending.type === 'play', 'pending play after follow-up');
  assert.strictEqual(room.g.pending.seat, opp, 'turn passes to opponent after the follow-up normal play');
  assert.strictEqual(room.g.turn, opp, 'g.turn advanced to opponent after follow-up');
  assert(room.g.floor.includes('8:pi:1') && room.g.floor.includes('10:pi:1'), 'no match → both stay on floor');
}
// ---- 10b) 연속 보너스 패: 보충받은 패가 또 보너스 패여도 같은 턴에 계속 같은 규칙으로 낼 수 있다 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['bonus:pi2:1', 'bonus:pi3:1', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['6:pi:1'];
  room.g.deck = ['bonus:pi2:2', '9:pi:1', '10:pi:1', '11:pi:1'];
  room.g.eaten = [[], ['5:pi:1', '4:pi:1']];
  engine.takeEvents(room);
  const r1 = engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi2:1' });
  assert(r1.ok, JSON.stringify(r1));
  engine.takeEvents(room);
  assert(room.g.hands[seat].includes('bonus:pi2:2'), 'first supply is another bonus card');
  assert.strictEqual(room.g.hands[seat].length, 3, 'hand count kept at 3');
  assert(room.g.pending && room.g.pending.type === 'play' && room.g.pending.seat === seat, '1st bonus keeps turn: ' + JSON.stringify(room.g.pending));
  assert(room.g.eaten[seat].includes('5:pi:1') && room.g.eaten[seat].includes('bonus:pi2:1'), '1st bonus eaten + stole 1-pi');
  const oppState = JSON.stringify(engine.snapshotFor(room, opp));
  assert(!oppState.includes('"bonus:pi2:2"') && !oppState.includes('"bonus:pi3:1"') && !oppState.includes('"1:pi:1"'), 'supplied bonus card hidden from opponent state');
  // 보충받은 보너스 패를 같은 턴에 연속으로 낸다
  const r2 = engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi2:2' });
  assert(r2.ok, JSON.stringify(r2));
  const evs2 = engine.takeEvents(room);
  const names2 = evs2.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bonus-chain events:', names2.join(','));
  assert(evs2.some(e => e.t === 'bonusPlay' && e.key === 'bonus:pi2:2'), 'bonus chain play emitted');
  assert(evs2.some(e => e.t === 'bonusSupply' && e.seat === seat), '2nd supply event');
  assert(room.g.eaten[seat].includes('bonus:pi2:2') && room.g.eaten[seat].includes('4:pi:1'), '2nd bonus eaten + stole next 1-pi');
  assert(room.g.hands[seat].includes('9:pi:1'), '2nd supply taken from deck top');
  assert.strictEqual(room.g.hands[seat].length, 3, 'hand count kept at 3 after 2nd bonus');
  assert(evs2.filter(e => e.t === 'turn').pop().seat === seat, 'turn event still same seat after 2nd bonus');
  assert(room.g.pending && room.g.pending.type === 'play' && room.g.pending.seat === seat, '2nd bonus also keeps turn: ' + JSON.stringify(room.g.pending));
  // 이어서 일반 패를 내면 정상 진행 후 턴이 상대에게 넘어간다
  engine.takeEvents(room);
  const r3 = engine.handleAction(room, seat, { act: 'play', key: '9:pi:1' });
  assert(r3.ok, JSON.stringify(r3));
  assert.strictEqual(room.g.turn, opp, 'turn passes to opponent after normal card on kept turn');
  assert(room.g.pending && room.g.pending.type === 'play' && room.g.pending.seat === opp, 'pending play opponent');
}
// ---- 10c) 보너스 패 엣지: 덱이 비어 보충할 패가 없고 내 손패도 0장 → 안전하게 턴 종료/정산 흐름 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['bonus:pi3:1'];
  room.g.hands[opp] = ['12:pi:1', '2:pi:1'];
  room.g.floor = ['6:pi:1'];
  room.g.deck = [];
  room.g.eaten = [[], ['5:pi:1']];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi3:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  console.log('bonus-empty-deck edge events:', evs.filter(e => e.t && e.t !== 'wait').map(e => e.t).join(','));
  assert(!evs.some(e => e.t === 'bonusSupply'), 'no supply when deck empty');
  assert.strictEqual(room.g.hands[seat].length, 0, 'hand empty after bonus with empty deck');
  assert(room.g.eaten[seat].includes('bonus:pi3:1') && room.g.eaten[seat].includes('5:pi:1'), 'bonus + stolen pi');
  assert.strictEqual(room.g.turn, opp, 'edge: turn passes safely to opponent');
  assert(room.g.pending && room.g.pending.type === 'play' && room.g.pending.seat === opp, 'edge: pending play opponent: ' + JSON.stringify(room.g.pending));
}
{
  // 양쪽 모두 손패·덱이 비는 경우 → 나가리/정산으로 안전 종료
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['bonus:pi2:1'];
  room.g.hands[opp] = [];
  room.g.floor = ['6:pi:1'];
  room.g.deck = [];
  room.g.eaten = [[], []];
  room.g.goCount = [0, 0];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi2:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  console.log('bonus-empty-deck exhaust edge events:', evs.filter(e => e.t && e.t !== 'wait').map(e => e.t).join(','));
  assert(room.g.roundOver, 'round ends safely when deck + hands exhausted');
  assert(room.g.nagari || room.g.settlement, 'nagari or settlement produced');
  assert.strictEqual(room.g.hands[seat].length, 0, 'hand empty');
  assert.strictEqual(engine.snapshotFor(room, opp).oppHandCount, 0, 'opponent sees 0 hand cards');
}
// 1피가 없으면 쌍피 → 보너스 순으로 1장 · 상대 피가 없으면 안 가져온다
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['bonus:pi3:1', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['6:pi:1'];
  room.g.deck = ['8:pi:1', '10:pi:1'];
  room.g.eaten = [[], ['bonus:pi2:1', '11:pi:2']];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi3:1' });
  assert(room.g.eaten[seat].includes('bonus:pi3:1'));
  assert(room.g.eaten[seat].includes('11:pi:2'), 'no 1-pi → takes regular double-pi (lowest of doubles) first');
  assert(!room.g.eaten[seat].includes('bonus:pi2:1'));
  assert.strictEqual(engine.scoreBreakdown(room, seat).piSum, 5, 'triple 3 + double 2 = 5');
}
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['bonus:pi2:2', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['6:pi:1'];
  room.g.deck = ['8:pi:1', '10:pi:1'];
  room.g.eaten = [[], ['1:gwang', '3:gwang']];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: 'bonus:pi2:2' });
  const evs = engine.takeEvents(room);
  assert(evs.some(e => e.t === 'piMove' && e.moved === false), 'opponent has no pi → nothing stolen');
  assert.deepStrictEqual(room.g.eaten[opp], ['1:gwang', '3:gwang'], 'opponent eaten unchanged');
  assert(room.g.eaten[seat].includes('bonus:pi2:2'));
}

// ---- 11) 보너스 패(덱에서 뒤집기): 즉시 내 피로 들어가고 덱에서 1장 더 뒤집는다 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['1:pi:1', '3:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1'];
  room.g.deck = ['bonus:pi2:2', '5:yeol', '9:pi:1'];
  room.g.eaten = [[], []];
  engine.takeEvents(room);
  const r = engine.handleAction(room, seat, { act: 'play', key: '1:pi:1' });
  assert(r.ok, JSON.stringify(r));
  const evs = engine.takeEvents(room);
  const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
  console.log('bonus-flip events:', names.join(','));
  assert(evs.some(e => e.t === 'bonusFlip' && e.key === 'bonus:pi2:2'), 'bonusFlip event');
  const iB = evs.findIndex(e => e.t === 'bonusFlip'), iF2 = evs.findIndex((e, i) => i > iB && e.t === 'flip' && e.key === '5:yeol');
  assert(iB >= 0 && iF2 > iB, 'replacement flip happens after bonusFlip');
  assert(room.g.eaten[seat].includes('bonus:pi2:2'), 'flipped bonus goes to eater');
  assert(room.g.eaten[seat].includes('5:yeol') && room.g.eaten[seat].includes('5:pi:1'), 'replacement flip resolves normally with floor match');
  assert.strictEqual(room.g.deck.length, 1, 'deck consumed 2 cards (bonus + replacement)');
  assert.strictEqual(engine.scoreBreakdown(room, seat).piSum, 3, 'bonus 2 + floor pi 1');
}

// ---- 12) 첫 딜에서 바닥에 보너스 패가 깔리면 즉시 보충(선이 피로 먹고 바닥은 다시 8장) ----
{
  let found = false;
  for (let i = 0; i < 400 && !found; i++) {
    const room = mkRoom(); engine.startGame(room);
    const g = room.g; const evs = engine.takeEvents(room);
    assert(!g.floor.some(k => engine.isBonusKey(k)), 'floor has no bonus after deal fix-up');
    assert.strictEqual(g.floor.length, 8, 'floor is 8 cards');
    assertDeck51(room);
    const taken = g.eaten[0].concat(g.eaten[1]).filter(k => engine.isBonusKey(k));
    if (taken.length) {
      found = true;
      assert(g.eaten[0].some(k => engine.isBonusKey(k)), 'round 1 dealer (seat 0) takes floor bonus');
      assert(evs.some(e => e.t === 'bonusDeal' && e.seat === 0), 'bonusDeal event emitted');
      console.log('floor bonus deal OK → dealer took', taken.join(','), '| floor', g.floor.length, 'deck', g.deck.length);
    }
  }
  assert(found, 'floor bonus deal scenario observed within 400 deals');
}

// ---- 13) 족보 임박 비상 경고: 상대가 2장 + 내가 0장일 때만 · 내가 1장 이상 먹으면 경고 없음 ----
{
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:tti:g', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1'];
  room.g.deck = ['9:pi:1', '10:pi:1'];
  room.g.eaten = [['4:tti:g'], []];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: '5:tti:g' });
  const evs = engine.takeEvents(room);
  const th = evs.filter(e => e.t === 'threat');
  console.log('threat events (cho 2):', JSON.stringify(th.map(e => ({ seat: e.seat, kind: e.kind }))));
  assert(th.length === 1 && th[0].seat === seat && th[0].kind === 'cho', '초단 비상 경고 emitted for owner seat');
  assert.strictEqual(engine.jokboSetCount(room, seat, 'cho'), 2);
  assert.strictEqual(engine.jokboSetCount(room, opp, 'cho'), 0);
}
{
  // 내가 그 족보 패를 1장 이미 먹어 족보가 깨진 경우 → 경고 없음
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['5:tti:g', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['5:pi:1'];
  room.g.deck = ['9:pi:1', '10:pi:1'];
  room.g.eaten = [['4:tti:g'], ['7:tti:g']];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: '5:tti:g' });
  const evs = engine.takeEvents(room);
  assert(!evs.some(e => e.t === 'threat'), 'no threat when opponent already holds one of the set');
}
{
  // 고도리(2·4·8월 열) 2장
  const room = newActive();
  const seat = room.g.pending.seat, opp = 1 - seat;
  room.g.hands[seat] = ['4:yeol', '1:pi:1'];
  room.g.hands[opp] = ['12:pi:1'];
  room.g.floor = ['4:pi:1'];
  room.g.deck = ['9:pi:1', '10:pi:1'];
  room.g.eaten = [['2:yeol'], []];
  engine.takeEvents(room);
  engine.handleAction(room, seat, { act: 'play', key: '4:yeol' });
  const evs = engine.takeEvents(room);
  const th = evs.filter(e => e.t === 'threat');
  assert(th.length === 1 && th[0].kind === 'godeuli' && th[0].seat === seat, '고도리 비상 경고 emitted');
  // 3장째 완성 시에는 경고 대신 완성 announce
  const room2 = newActive();
  const s2 = room2.g.pending.seat, o2 = 1 - s2;
  room2.g.hands[s2] = ['7:tti:g', '1:pi:1']; room2.g.hands[o2] = ['12:pi:1'];
  room2.g.floor = ['7:pi:1']; room2.g.deck = ['9:pi:1', '10:pi:1'];
  room2.g.eaten = [['4:tti:g', '5:tti:g'], []];
  engine.takeEvents(room2);
  engine.handleAction(room2, s2, { act: 'play', key: '7:tti:g' });
  const evs2 = engine.takeEvents(room2);
  assert(evs2.some(e => e.t === 'announce' && e.kind === 'cho'), '초단 완성 announce');
  assert(!evs2.some(e => e.t === 'threat'), 'no threat when set completes');
}
console.log('EDGE OK');
