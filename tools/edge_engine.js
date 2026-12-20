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
console.log('EDGE OK');
