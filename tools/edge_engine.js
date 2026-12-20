/* 엔진 규칙 경계 테스트: 폭탄 / 나가리 / 판 소진 승리 / 고·스톱 / 국진 전환 */
'use strict';
const engine = require('../engine');
const assert = require('assert');
function mkRoom(ante = 5000) {
  return {
    code: '1234', status: 'waiting', ante, startMoney: ante, pointValue: engine.antePoint(ante), allowItems: true,
    players: [
      { token: 'a', name: 'A', char: 'tiger', seat: 0, connected: true, ready: true, money: ante, free: null },
      { token: 'b', name: 'B', char: 'dragon', seat: 1, connected: true, ready: true, money: ante, free: null }
    ], g: null
  };
}
function newActive() {
  const room = mkRoom(); engine.startGame(room);
  assert(!room.g.roundOver, 'expected active round');
  return room;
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
  // 폭탄패: 뒤집기 전용 → 다음 내 턴에 폭탄패를 내면 바닥 없이 더미 1장 뒤집기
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

// ---- 3) 판 소진 승리(스톱 없이 7점 이상) ----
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
  console.log('settlement:', JSON.stringify({ raw: room.g.settlement.raw, go: room.g.settlement.go, final: room.g.settlement.finalScore, pot: room.g.settlement.pot, losers: room.g.settlement.losers.map(l => ({ seat: l.seat, mult: l.mult, flags: l.flags.map(f => f.key), pay: l.pay })) }));
  console.log('money:', room.players.map(p => p.money));
  assert.strictEqual(room.players.reduce((a, p) => a + p.money, 0), room.players.length * room.startMoney);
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
console.log('EDGE OK');
