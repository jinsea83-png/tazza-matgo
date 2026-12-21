/* 엔진 스모크 테스트: 두 명의 가상 플레이어로 수십 판을 무작위로 진행하며
   - 크래시/무한대기 없음, 카드 48장 보존, 점수/정산/국진/폭탄/흔들기 흐름 확인
   - 고정 규칙 확인: 점당 100냥 · 기본/무료 충전 보유 판돈 1,000만 냥
   - 각자 보유 판돈 반영 · 소지 금액 한도 정산(올인: 패자는 음수 없이 0냥, 승자는 실제 정산액만 획득)
   - redact() 결과에 상대 손패 키가 없는지 확인 (단, 그 카드가 이미 공개된 경우 제외) */
'use strict';
const engine = require('../engine');
const assert = require('assert');

function mkRoom(money0 = engine.START_MONEY, money1 = engine.START_MONEY) {
  const room = {
    code: '1234', status: 'waiting', ante: engine.START_MONEY, startMoney: engine.START_MONEY, pointValue: engine.POINT_VALUE, allowItems: true,
    players: [
      { token: 'a', name: '방장', seat: 0, connected: true, ready: true, money: money0, free: null },
      { token: 'b', name: '손님', seat: 1, connected: true, ready: true, money: money1, free: null }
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
  assert.strictEqual(ks.length, 51, 'card total ' + ks.length);
  assert.strictEqual(new Set(ks).size, 51, 'card unique');
  // 보너스 패 3장(보너스 쌍피 2장 · 보너스 3피 1장) 보존 확인
  const bks = ks.filter(k => engine.BONUS_KEYS.includes(k));
  assert.strictEqual(bks.length, 3, 'bonus cards 3: ' + bks.join(','));
  engine.BONUS_KEYS.forEach(bk => assert(ks.includes(bk), 'bonus card missing ' + bk));
  // 피 합계에 보너스 패(2피·3피)가 반영되는지 수동 계산과 대조
  for (const seat of [0, 1]) {
    let manual = 0;
    for (const k of g.eaten[seat]) {
      const c = engine.CARD_BY_KEY[k]; if (!c) continue;
      if (c.kind === 'pi') manual += (c.piVal || 0);
      else if (c.kind === 'yeol' && c.month === 9 && g.kukjinPi[seat]) manual += 2;
    }
    assert.strictEqual(engine.scoreBreakdown(room, seat).piSum, manual, 'piSum matches eaten pi value (seat ' + seat + ')');
  }
  const sum = room.players[0].money + room.players[1].money;
  assert(sum >= 0, 'money >= 0');
  assert(room.players.every(p => p.money >= 0), 'no negative money');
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

const stats = { rounds: 0, settles: 0, nagari: 0, allIn: 0, bombs: 0, shakes: 0, kukjin: 0, chooses: 0, gostops: 0, peeks: 0, maxSteps: 0, bonusPlays: 0, bonusFlips: 0, bonusDeals: 0, bonusSupplies: 0, bonusTurnKept: 0, bonusPrivacyChecks: 0, bonusChain: 0, threats: 0, jjok: 0, ttadak: 0, sseul: 0, lastTurn: 0 };
const checkedSt = new WeakSet();

/* 방금 끝난 판의 정산을 직전 보유 판돈(before)과 대조한다 (같은 정산은 한 번만 검사) */
function checkSettlement(room, before) {
  const st = room.g && room.g.settlement;
  if (!st || checkedSt.has(st)) return;
  checkedSt.add(st);
  if (st.nagari) { stats.nagari++; return; }
  stats.settles++;
  assert(typeof st.finalScore === 'number', 'settlement missing');
  const after = room.players.map(p => p.money);
  assert(after.every(m => m >= 0), 'money non-negative after settle');
  assert.strictEqual(after[0] + after[1], before[0] + before[1], 'money conserved within round');
  assert.strictEqual(st.unit, 100, 'point value fixed 100');
  assert.strictEqual(st.per, st.finalScore * 100, 'per = finalScore × 100');
  let paid = 0;
  st.losers.forEach(l => {
    assert.strictEqual(l.calcPay, st.per * l.mult, 'calcPay = per × mult');
    const exp = Math.min(l.calcPay, Math.max(0, before[l.seat]));
    assert.strictEqual(l.pay, exp, 'actualPay = min(calcPay, loser money)');
    assert.strictEqual(l.allIn, l.calcPay > l.pay, 'allIn flag matches calcPay > actualPay');
    assert.strictEqual(after[l.seat], before[l.seat] - l.pay, 'loser pays actualPay only');
    if (l.allIn) { stats.allIn++; assert.strictEqual(after[l.seat], 0, 'all-in loser ends at exactly 0'); }
    paid += l.pay;
  });
  assert.strictEqual(st.pot, paid, 'pot = sum actualPay');
  assert.strictEqual(st.allIn, st.losers.some(l => l.allIn), 'st.allIn flag');
  assert.strictEqual(after[st.winner], before[st.winner] + paid, 'winner receives actual pot');
}

function playOneRound(room, maxActions = 4000) {
  let actions = 0;
  while (!room.g.roundOver && actions < maxActions) {
    actions++;
    const p = room.g.pending;
    if (!p) { throw new Error('stuck: no pending and round not over'); }
    let action;
    const seat = p.seat;
    if (p.type === 'play') {
      // 가끔 뒷패보기 (아이템 켜진 방)
      if (room.allowItems && room.g.peekLeft[seat] > 0 && room.g.deck.length > 0 && Math.random() < 0.15) {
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
    const before = room.players.map(x => x.money);
    const handBefore = (p.type === 'play') ? room.g.hands[seat].slice() : null;
    const res = engine.handleAction(room, seat, action);
    assert(res.ok, 'action failed: ' + JSON.stringify(res) + ' ' + JSON.stringify(action));
    checkConservation(room);
    if (room.g.roundOver) checkSettlement(room, before);
    if (actions % 7 === 0) { privacyCheck(room, 0); privacyCheck(room, 1); }
    // 이벤트 스냅샷도 검사
    const evs = engine.takeEvents(room);
    // ---- 보너스 패 턴 유지 + 비공개 보충 검증 ----
    if (action.act === 'play' && engine.isBonusKey(action.key)) {
      if (!room.g.roundOver) {
        // 덱이 남았거나 내 손패가 남았으면 턴을 넘기지 않고 같은 좌석의 play 대기로 이어져야 한다
        if (room.g.deck.length > 0 || room.g.hands[seat].some(k => !engine.isBombPassKey(k))) {
          assert(room.g.pending && room.g.pending.type === 'play' && room.g.pending.seat === seat,
            'bonus play must keep the same seat turn: pending=' + JSON.stringify(room.g.pending));
          assert.strictEqual(room.g.turn, seat, 'bonus play must not advance turn');
          assert.strictEqual(room.g.turnStart, true, 'bonus play turnStart true for kept turn');
          stats.bonusTurnKept++;
        }
      }
      const iB = evs.findIndex(e => e.t === 'bonusPlay');
      const iSup = evs.findIndex((e, i) => i > iB && e.t === 'bonusSupply');
      if (iSup >= 0) {
        const iT = evs.findIndex((e, i) => i > iSup && e.t === 'turn');
        if (iT >= 0) assert.strictEqual(evs[iT].seat, seat, 'turn event after bonusSupply must be the same seat');
        else if (!room.g.roundOver) assert.fail('missing turn event after bonusSupply');
      }
      for (const e of evs) {
        if (e.t !== 'bonusSupply' || !e.snap) continue;
        const supKey = e.snap.hands[seat].find(k => !(handBefore || []).includes(k));
        assert(supKey, 'bonusSupply snapshot must contain the newly supplied card in the seat hand');
        const oppView = JSON.stringify(engine.redact(e.snap, 1 - seat));
        assert(!oppView.includes('"' + supKey + '"'), 'bonusSupply supplied card leaked to opponent snapshot: ' + supKey);
        assert(engine.redact(e.snap, seat).myHand.includes(supKey), 'supplied card must be visible in my own hand');
        assert(!('key' in e) && !('card' in e), 'bonusSupply event must not carry a card key: ' + JSON.stringify(e).slice(0, 120));
        stats.bonusPrivacyChecks++;
        if (engine.isBonusKey(supKey)) {
          // 보충한 패가 다시 보너스 패 → 같은 턴에 이어서 낼 수 있다(다음 play 대기로 이어짐)
          stats.bonusChain++;
        }
      }
    }
    // 수거 애니메이션 순서: 손패 slap → 덱 flip → eat (뒤집기 전에 먼저 eat 하지 않는다)
    const firstIdx = (t) => evs.findIndex(e => e.t === t);
    const iSlap = firstIdx('slap'), iFlip = firstIdx('flip'), iEat = firstIdx('eat');
    if (iSlap >= 0 && iFlip >= 0) assert(iSlap < iFlip, 'slap must come before flip');
    if (iFlip >= 0 && iEat >= 0) assert(iFlip < iEat, 'flip must come before eat (deferred collection)');
    // 쪽 불변식(정식 룰): 손패로 바닥 패를 맞춘 수(slap matched=true)에는 쪽이 절대 발동하지 않는다
    if (iSlap >= 0 && evs[iSlap].matched === true) {
      assert(!evs.some(e => e.t === 'jjok'), 'jjok must not fire when the played hand card matched a floor card: ' + JSON.stringify(action));
    }
    for (const e of evs) {
      if (e.t === 'bonusPlay') stats.bonusPlays++;
      if (e.t === 'bonusFlip') stats.bonusFlips++;
      if (e.t === 'bonusDeal') stats.bonusDeals++;
      if (e.t === 'bonusSupply') stats.bonusSupplies++;
      if (e.t === 'threat') {
        stats.threats++;
        // 비상 경고 조건: 해당 좌석이 족보 2장 + 상대는 0장
        // (이벤트가 낸 시점의 스냅샷 기준 — 같은 handleAction 안에서 다음 좌석의 자동 뒤집기·수거가 이어질 수 있어 현재 상태 대신 e.snap 으로 검사한다)
        if (e.snap) {
          const def = engine.JOKBO_SETS[e.kind];
          const cntAt = (snap, sd) => (snap.eaten[sd] || []).map(k => engine.CARD_BY_KEY[k]).filter(Boolean)
            .filter(c => c.kind === def.kind && (def.kind !== 'tti' || c.ribbon === def.ribbon) && def.months.includes(c.month)).length;
          assert.strictEqual(cntAt(e.snap, e.seat), 2, 'threat owner has 2 cards at event: ' + e.kind);
          assert.strictEqual(cntAt(e.snap, 1 - e.seat), 0, 'threat: opponent has none of ' + e.kind + ' at event');
        } else {
          assert.strictEqual(engine.jokboSetCount(room, e.seat, e.kind), 2, 'threat owner has 2 cards: ' + e.kind);
          assert.strictEqual(engine.jokboSetCount(room, 1 - e.seat, e.kind), 0, 'threat: opponent has none of ' + e.kind);
        }
      }
      if (e.t === 'jjok') {
        stats.jjok++;
        // 마지막 턴 판정: 이벤트 시점 스냅샷에서 양쪽 손패가 비었으면(마지막 손패를 낸 뒤 ~ 덱 소진 마지막 수) 쪽 없음이어야 한다
        const sn = e.snap || {};
        const anyHand = (sn.hands || []).some(h => h.some(k => !engine.isBombPassKey(k)));
        assert(anyHand, 'jjok must not be awarded on the final turn');
        // 정식 쪽 불변식: ① 이 수의 손패 slap 은 matched=false(바닥에 같은 월 0장) ② 방금 수거된 2장(just)이 같은 월의 패여야 한다
        const sl = evs.find(x => x.t === 'slap');
        if (sl) assert.strictEqual(sl.matched, false, 'jjok requires the played hand card to have no floor match');
        const just = sn.just || [];
        assert.strictEqual(just.length, 2, 'jjok collects exactly 2 cards: ' + JSON.stringify(just));
        assert(engine.monthOf(just[0]) >= 1 && engine.monthOf(just[0]) === engine.monthOf(just[1]), 'jjok pair must be the same (non-bonus) month: ' + JSON.stringify(just));
      }
      if (e.t === 'ttadak') {
        stats.ttadak++;
        const sn = e.snap || {};
        const just = sn.just || [];
        assert.strictEqual(just.length, 4, 'ttadak collects exactly 4 cards: ' + JSON.stringify(just));
        assert(engine.monthOf(just[0]) >= 1 && just.every(k => engine.monthOf(k) === engine.monthOf(just[0])), 'ttadak 4 cards must be the same month: ' + JSON.stringify(just));
        const sl = evs.find(x => x.t === 'slap');
        if (sl) assert.strictEqual(sl.matched, true, 'ttadak requires the played hand card to match the floor');
      }
      if (e.t === 'sseul') stats.sseul++;
    }
    stats.maxSteps = Math.max(stats.maxSteps, actions);
  }
  assert(room.g.roundOver, 'round did not finish in ' + maxActions + ' actions');
  privacyCheck(room, 0); privacyCheck(room, 1);
  engine.takeEvents(room);
  return actions;
}

function main() {
  // 고정 규칙 상수: 점당 100냥 · 기본/무료 충전 보유 판돈 1,000만 냥
  assert.strictEqual(engine.START_MONEY, 10000000, 'START_MONEY 10,000,000');
  assert.strictEqual(engine.FREE_CHARGE_AMOUNT, 10000000, 'FREE_CHARGE_AMOUNT 10,000,000');
  assert.strictEqual(engine.POINT_VALUE, 100, 'POINT_VALUE 100');
  assert.strictEqual(engine.antePoint(), 100, 'antePoint fixed 100');

  for (let game = 0; game < 30; game++) {
    // 기본은 둘 다 1,000만 냥 · 5판마다 작은 보유 판돈으로 올인 한도 정산 경로를 반드시 거친다
    const room = (game % 5 === 4) ? mkRoom(100, 100) : mkRoom();
    room.allowItems = game % 3 !== 0;
    engine.startGame(room);
    privacyCheck(room, 0); privacyCheck(room, 1);
    assert.strictEqual(room.pointValue, 100, 'room pointValue fixed 100');
    const snap0 = engine.snapshotFor(room, 0), snap1 = engine.snapshotFor(room, 1);
    assert.deepStrictEqual(snap0.money, [room.players[0].money, room.players[1].money], 'snapshot carries per-player money');
    assert.deepStrictEqual(snap1.money, [room.players[0].money, room.players[1].money], 'snapshot same money for both seats');
    assert.strictEqual(snap0.pointValue, 100);
    // 첫 딜 직후 바로 정산(총통)된 경우 정산 객체는 대조 대상에서 제외하고 다음 판부터 대조한다
    if (room.g.settlement) checkedSt.add(room.g.settlement);
    engine.takeEvents(room);
    for (let round = 1; round <= 8; round++) {
      if (round === 1) stats.rounds++;
      if (room.g.roundOver) {
        // 정산 후: 오링인 쪽은 가끔 무료 충전(1,000만 냥 · 하루 3회), 아니면 둘 다 다음 판
        for (const pl of room.players) {
          if (room.g.roundOver && pl.money <= 0 && Math.random() < 0.6) {
            const beforeFree = room.players.map(x => x.money);
            const r = engine.freeCharge(room, pl.seat);
            assert(r.ok || /모두 사용/.test(r.error || ''), JSON.stringify(r));
            if (r.ok) assert.strictEqual(pl.money, engine.FREE_CHARGE_AMOUNT, 'free charge refills 10,000,000');
            if (room.g.roundOver) {   // 충전으로 재대결이 시작되며 총통 정산이 끝난 경우: 충전 직후 보유액 기준으로 대조
              const seed = beforeFree.slice(); seed[pl.seat] = engine.FREE_CHARGE_AMOUNT;
              checkSettlement(room, seed);
            }
          }
        }
        if (room.g.roundOver) {
          const beforeNext = room.players.map(x => x.money);
          const r0 = engine.nextRound(room, 0);
          const r1 = room.g.roundOver ? engine.nextRound(room, 1) : { ok: true };
          assert(r0.ok && r1.ok, 'nextRound failed');
          if (room.g.roundOver) checkSettlement(room, beforeNext);     // 다음 판 시작 직후 총통 정산
        } else {
          engine.nextRound(room, 1); // 무료 충전으로 한쪽이 이미 ready → 남은 쪽도 다음 판
          if (room.g.roundOver) { engine.takeEvents(room); continue; }   // 재대결 시작 직후 총통 정산 → 다음 반복에서 진행
        }
      }
      stats.rounds++;
      playOneRound(room);
      // 대부분의 게임은 3판에서 정리
      if (game % 3 === 0 && round >= 3) break;
    }
  }
  assert(stats.allIn > 0, 'all-in limited settlement path exercised: ' + stats.allIn);
  assert(stats.settles > 0 && stats.nagari >= 0);
  assert(stats.bonusPlays > 0 && stats.bonusFlips > 0, 'bonus card paths exercised: ' + JSON.stringify(stats));
  assert(stats.bonusTurnKept > 0, 'bonus play turn-kept path exercised: ' + JSON.stringify(stats));
  assert(stats.bonusPrivacyChecks > 0, 'bonus supply privacy checks exercised: ' + JSON.stringify(stats));
  assert(stats.threats > 0, 'threat (비상 경고) event exercised: ' + JSON.stringify(stats));
  assert(stats.jjok > 0, 'jjok (쪽) event exercised with invariants: ' + JSON.stringify(stats));
  console.log('SMOKE OK', stats);
  // 프라이버시 단언: 상대 손패가 redact 결과에 없음
  const room = mkRoom(); engine.startGame(room);
  const s0 = JSON.stringify(engine.snapshotFor(room, 0));
  for (const k of room.g.hands[1]) assert(!s0.includes('"' + k + '"'), 'leak ' + k);
  console.log('PRIVACY OK (opp hand keys not in payload)');
  // 프라이버시 단언: 보너스 패 보충으로 더미 맨 위에서 내 손패로 들어온 카드 키가
  // 상대에게 가는 모든 이벤트 스냅샷·상태(state) 어디에도 없어야 한다 (bonusPlay·bonusSupply·turn·state)
  {
    const room2 = mkRoom(); engine.startGame(room2);
    const seat = room2.g.pending.seat, opp = 1 - seat;
    room2.g.hands[seat] = ['bonus:pi2:1', '2:yeol', '3:yeol'];
    room2.g.hands[opp] = ['12:pi:1', '4:yeol'];
    room2.g.floor = ['6:pi:1', '7:pi:1'];
    room2.g.eaten = [[], ['8:pi:1']];
    room2.g.deck = ['5:yeol', '9:pi:1', '10:pi:1'];
    engine.takeEvents(room2);
    const r = engine.handleAction(room2, seat, { act: 'play', key: 'bonus:pi2:1' });
    assert(r.ok, JSON.stringify(r));
    const evs = engine.takeEvents(room2);
    const names = evs.filter(e => e.t && e.t !== 'wait').map(e => e.t);
    assert(names.includes('bonusPlay') && names.includes('bonusSupply') && names.includes('turn'), 'bonus events: ' + names.join(','));
    assert.strictEqual(evs.filter(e => e.t === 'turn').pop().seat, seat, 'turn kept for same seat');
    for (const e of evs) {
      if (!e.snap) continue;
      const toOpp = JSON.stringify(engine.redact(e.snap, opp));
      for (const hid of ['5:yeol', '2:yeol', '3:yeol']) assert(!toOpp.includes('"' + hid + '"'), 'hand card ' + hid + ' leaked to opponent at event ' + e.t);
      if (e.t === 'bonusSupply') {
        assert.strictEqual(e.seat, seat);
        assert(!('key' in e) && !('card' in e), 'bonusSupply carries no card key');
      }
    }
    const stOpp = JSON.stringify(engine.snapshotFor(room2, opp));
    for (const hid of ['5:yeol', '2:yeol', '3:yeol']) assert(!stOpp.includes('"' + hid + '"'), 'hand card ' + hid + ' leaked in opponent state');
    const stMe = engine.snapshotFor(room2, seat);
    assert(stMe.myHand.includes('5:yeol'), 'supplied card visible in my own hand (myHand)');
    assert(room2.g.hands[seat].includes('5:yeol') && room2.g.eaten[seat].includes('bonus:pi2:1') && room2.g.eaten[seat].includes('8:pi:1'), 'bonus eaten + 1 pi stolen + supply in hand');
    assert(room2.g.pending && room2.g.pending.type === 'play' && room2.g.pending.seat === seat, 'pending play for same seat after bonus play: ' + JSON.stringify(room2.g.pending));
    assert(!stOpp.includes('"5:yeol"'));
    console.log('PRIVACY OK (bonus supply card hidden from opponent · turn kept)');
  }
}
main();
