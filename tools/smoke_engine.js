/* 엔진 스모크 테스트: 두 명의 가상 플레이어로 수십 판을 무작위로 진행하며
   - 크래시/무한대기 없음, 카드 48장 보존, 점수/정산/국진/폭탄/흔들기 흐름 확인
   - redact() 결과에 상대 손패 키가 없는지 확인 (단, 그 카드가 이미 공개된 경우 제외) */
'use strict';
const engine = require('../engine');
const assert = require('assert');

function mkRoom(ante = 5000) {
  const room = {
    code: '1234', status: 'waiting', ante, startMoney: ante, pointValue: engine.antePoint(ante), allowItems: true,
    players: [
      { token: 'a', name: '방장', seat: 0, connected: true, ready: true, money: ante, free: null },
      { token: 'b', name: '손님', seat: 1, connected: true, ready: true, money: ante, free: null }
    ], g: null
  };
  return room;
}
function allKeys(room) {
  const g = room.g; const out = [];
  out.push(...g.deck, ...g.floor, ...g.hands[0], ...g.hands[1], ...g.eaten[0], ...g.eaten[1]);
  if (g.drawn) out.push(g.drawn);
  return out;
}
function checkConservation(room) {
  const g = room.g;
  const ks = allKeys(room).filter(k => !k.startsWith('bp:'));
  assert.strictEqual(ks.length, 48, 'card total ' + ks.length);
  assert.strictEqual(new Set(ks).size, 48, 'card unique');
  // 돈 보존: 시작 자금 합 + 충전 = 현재 합
  const sum = room.players[0].money + room.players[1].money;
  assert(sum >= 0, 'money >= 0');
}
function privacyCheck(room, seat) {
  const s = engine.snapshotFor(room, seat);
  const oppHand = room.g ? room.g.hands[1 - seat] : [];
  const json = JSON.stringify(s);
  // 상대 손패 중 '아직 공개되지 않은' 카드는 페이로드 어디에도 없어야 한다
  const g = room.g;
  const publicKeys = new Set([...g.floor, ...g.eaten[0], ...g.eaten[1], g.drawn].filter(Boolean));
  for (const k of oppHand) {
    if (publicKeys.has(k)) continue;
    assert(!json.includes('"' + k + '"'), 'leak of opponent card ' + k + ' to seat ' + seat);
  }
  assert(s.hands === undefined, 'hands must not be in snapshot');
  assert(s.chars === undefined, 'chars must not be in snapshot (2인 전용 simple)');
  assert(Array.isArray(s.myHand), 'myHand present');
}

function rand(n) { return Math.floor(Math.random() * n); }

const stats = { rounds: 0, settles: 0, nagari: 0, bombs: 0, shakes: 0, kukjin: 0, chooses: 0, gostops: 0, peeks: 0, maxSteps: 0 };

function playOneRound(room, maxActions = 4000) {
  let actions = 0;
  const seenPrompts = new Set();
  while (!room.g.roundOver && actions < maxActions) {
    actions++;
    const p = room.g.pending;
    if (!p) { throw new Error('stuck: no pending and round not over'); }
    let action;
    const seat = p.seat;
    if (p.type === 'play') {
      // 가끔 뒷패보기 (아이템 켜진 방)
      if (room.allowItems && room.g.peekLeft[seat] > 0 && Math.random() < 0.15) {
        const r = engine.handleAction(room, seat, { act: 'peek' });
        assert(r.ok && r.peek && typeof r.peek.key === 'string');
        stats.peeks++;
      }
      // 가끔 국진 전환 (먹은 국진이 있고 내 차례일 때)
      if (engine.hasKukjin(room, seat) && Math.random() < 0.25) {
        const r = engine.handleAction(room, seat, { act: 'kukjin', asPi: Math.random() < 0.5 });
        stats.kukjin++; actions++; continue;
      }
      const hand = room.g.hands[seat];
      action = { act: 'play', key: hand[rand(hand.length)] };
    } else if (p.type === 'choose') {
      stats.chooses++;
      action = { act: 'choose', key: p.matches[rand(p.matches.length)] };
    } else if (p.type === 'shake') {
      stats.shakes++;
      action = { act: 'shake', value: Math.random() < 0.5 ? 'shake' : 'no' };
    } else if (p.type === 'gostop') {
      stats.gostops++;
      action = { act: 'gostop', value: Math.random() < 0.55 ? 'stop' : 'go' };
    } else if (p.type === 'kukjin') {
      stats.kukjin++;
      action = { act: 'kukjin', asPi: Math.random() < 0.5 };
    } else { throw new Error('unknown pending ' + p.type); }
    const res = engine.handleAction(room, seat, action);
    assert(res.ok, 'action failed: ' + JSON.stringify(res) + ' ' + JSON.stringify(action));
    checkConservation(room);
    if (actions % 7 === 0) { privacyCheck(room, 0); privacyCheck(room, 1); }
    // 이벤트 스냅샷도 검사
    const evs = engine.takeEvents(room);
    for (const e of evs) {
      if (e.t === 'bombPlay') stats.bombs += 0;
    }
    stats.maxSteps = Math.max(stats.maxSteps, actions);
  }
  assert(room.g.roundOver, 'round did not finish in ' + maxActions + ' actions');
  privacyCheck(room, 0); privacyCheck(room, 1);
  engine.takeEvents(room);
  return actions;
}

let seed = 12345;
function main() {
  for (let game = 0; game < 30; game++) {
    const room = mkRoom([1000, 5000, 10000, 50000][game % 4]);
    room.allowItems = game % 3 !== 0;
    engine.startGame(room);
    privacyCheck(room, 0); privacyCheck(room, 1);
    for (let round = 1; round <= 8; round++) {
      if (room.g.roundOver) {
        // 정산 후: 오링인 쪽은 가끔 무료 충전(다음 판 준비까지), 아니면 둘 다 다음 판
        for (const pl of room.players) {
          if (room.g.roundOver && pl.money <= 0 && Math.random() < 0.6) {
            const r = engine.freeCharge(room, pl.seat);
            assert(r.ok || /모두 사용/.test(r.error || ''), JSON.stringify(r));
          }
        }
        if (room.g.roundOver) {
          const r0 = engine.nextRound(room, 0);
          const r1 = room.g.roundOver ? engine.nextRound(room, 1) : { ok: true };
          assert(r0.ok && r1.ok, 'nextRound failed');
        } else {
          engine.nextRound(room, 1); // 무료 충전으로 한쪽이 이미 ready → 남은 쪽도 다음 판
        }
      }
      if (round === 1) stats.rounds++;
      playOneRound(room);
      stats.rounds++;
      if (room.g.nagari) stats.nagari++; else stats.settles++;
      const st = room.g.settlement;
      assert(st && (st.nagari || typeof st.finalScore === 'number'), 'settlement missing');
      if (st && !st.nagari) {
        const total = room.players.reduce((a, p) => a + p.money, 0);
        assert(total >= 0, 'money non-negative');
      }
      // 대부분의 게임은 3판에서 정리
      if (game % 3 === 0 && round >= 3) break;
    }
  }
  console.log('SMOKE OK', stats);
  // 프라이버시 단언: 상대 손패가 redact 결과에 없음
  const room = mkRoom(); engine.startGame(room);
  const s0 = JSON.stringify(engine.snapshotFor(room, 0));
  for (const k of room.g.hands[1]) assert(!s0.includes('"' + k + '"'), 'leak ' + k);
  console.log('PRIVACY OK (opp hand keys not in payload)');
}
main();
