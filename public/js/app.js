/* ============================================================
   타짜의 한판 (19+) — 2인 전용 · 어르신 초간단 실시간 맞고 UI
   - 기존 2단계 인게임 본체·규칙·연출은 그대로 유지 (아바타만 제거)
   - 1인 COM 로비/모드 선택 없음 · 로비/대기실은 multi.js가 담당
   ============================================================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const GEAR_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.14 12.94a7.14 7.14 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.58.24-1.12.56-1.62.94l-2.39-.96a.5.5 0 0 0-.61.22L2.65 8.84a.5.5 0 0 0 .12.64l2.03 1.58a7.14 7.14 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .61.22l2.39-.96c.5.38 1.04.7 1.62.94l.36 2.54a.5.5 0 0 0 .5.42h3.84a.5.5 0 0 0 .5-.42l.36-2.54c.58-.24 1.12-.56 1.62-.94l2.39.96a.5.5 0 0 0 .61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.2A3.2 3.2 0 1 1 15.2 12 3.2 3.2 0 0 1 12 15.2z"/></svg>';

/* ---------------- 상태 ---------------- */
const ANTE_PRESETS = [
  { money: 10000000, point: 100 }
];
const ITEM_MAX = 5;
function antePoint(money) { const p = ANTE_PRESETS.find(x => x.money === money); return p ? p.point : 100; }
function fmtN(n) { return Number(n).toLocaleString('ko-KR'); }
const FLOOR_SLOT_COUNT = 12;
const HAND_SLOT_COUNT = 10;
const FREE_CHARGE_MAX = 3;
const FREE_CHARGE_KEY = 'tajja_free_charge_v1';
const G = {
  mode: 'matgo', players: [], floor: [], deck: [], turn: 0, busy: true, round: 1, roundMult: 1, pendingMult: null,
  pointValue: 100, startMoney: 10000000,
  goCount: [], lastGoScore: [], mult: [], shaken: new Set(), beokkBy: {}, lastTaker: null,
  bombBy: {}, shakeBy: {}, items: { undo: ITEM_MAX, peek: ITEM_MAX }, undoStack: [],
  roundOver: true, viewSeat: 0, turnStart: false, drawn: null, just: new Set(), token: 0,
  _choiceResolve: null, _goResolve: null, _coverResolve: null, _settleResolve: null,
  lastSettlement: null, log: [],
  kukjinPi: [false, false], floorSlots: [], handSlots: [], injected: 0, debtForgiven: 0,
  /* ---- 2단계 웹 멀티(서버 권한형)용 확장 필드 ---- */
  online: false, onlineReady: [false, false], pending: null
};
const Lobby = { pick: 'tiger', ante: 10000000 };

/* ---------------- 무료 충전 (오링 시 하루 3회) ---------------- */
function todayKey(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function freeChargeState() {
  let st = null;
  try { st = JSON.parse(localStorage.getItem(FREE_CHARGE_KEY) || 'null'); } catch (e) { st = null; }
  const today = todayKey();
  if (!st || st.date !== today) st = { date: today, used: 0 };
  const used = Math.max(0, Math.min(FREE_CHARGE_MAX, st.used | 0));
  return { date: st.date, used };
}
function freeChargeRemaining() { return FREE_CHARGE_MAX - freeChargeState().used; }
function consumeFreeCharge() {
  const st = freeChargeState();
  if (st.used >= FREE_CHARGE_MAX) return false;
  st.used++;
  try { localStorage.setItem(FREE_CHARGE_KEY, JSON.stringify(st)); } catch (e) { }
  return true;
}

const KIND_RANK = { gwang: 4, yeol: 3, tti: 2, pi: 1, bombpass: 0 };
function sortCards(arr) { return arr.slice().sort((a, b) => { const am = a.bonus ? 99 : a.month, bm = b.bonus ? 99 : b.month; return am - bm || KIND_RANK[b.kind] - KIND_RANK[a.kind] || (a.piIdx || 0) - (b.piIdx || 0); }); }
/* -------- 폭탄 패 (뒤집기 전용 더미 카드) -------- */
let _bpSeq = 0;
function makeBombPassCard(seat) {
  const key = 'bp:' + (++_bpSeq);
  const c = { key, month: 99, kind: 'bombpass', bombPass: true, bpSeat: seat };
  CARD_BY_KEY[key] = c;   // cardSVG·restoreSnap(되돌리기)에서 같은 키로 다시 찾기 위해 등록
  return c;
}
function isBombPass(c) { return !!(c && c.bombPass); }
function monthEatenCount(month) {
  let n = 0;
  for (const p of (G.players || [])) for (const c of (p.eaten || [])) if (c.month === month && !c.bombPass && !c.bonus) n++;
  return n;
}
/* 생존/소모 점: 그 월 4장 중 2장 이상이 양쪽 먹은 패 → 회색, 0~1장(3~4장 생존) → 노란색 */
function survDotHTML(c) {
  if (!c || c.bombPass || c.bonus) return '';
  const used = monthEatenCount(c.month) >= 2;
  return `<i class="surv-dot ${used ? 'gray' : 'yellow'}" data-surv="${used ? 'gray' : 'yellow'}" data-month="${c.month}" aria-hidden="true"></i>`;
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function threshold() { return 7; }
function cardLabel(c) { const m = c.month; if (c.bonus) return c.bonus === 2 ? '보너스 쌍피 (2피)' : '보너스 3피 (3피)'; if (c.kind === 'gwang') return m + '월 ★광'; if (c.kind === 'yeol') return m + '월 열'; if (c.kind === 'tti') return m + '월 ' + RIB_NAME[c.ribbon]; return m + '월 ' + (c.dbl ? '쌍피' : '피'); }
function others(seat) { return G.players.map((_, i) => i).filter(i => i !== seat); }
function ev(name, data) { G.log.push(Object.assign({ name, round: G.round, seat: G.turn }, data || {})); }
function humanSeats() { return G.players.map((p, i) => p.isHuman ? i : -1).filter(i => i >= 0); }

/* ---------------- 점수 계산 ---------------- */
function isKukjinPi(seat) { return !!(G.kukjinPi && G.kukjinPi[seat]); }
function isKukjinCard(c) { return c && c.kind === 'yeol' && c.month === 9; }
function effKind(c, seat) { return (isKukjinCard(c) && isKukjinPi(seat)) ? 'pi' : c.kind; }
function effPiVal(c, seat) { return (isKukjinCard(c) && isKukjinPi(seat)) ? 2 : (c.piVal || 0); }
function hasKukjin(seat) { const p = G.players[seat]; return !!(p && p.eaten && p.eaten.some(isKukjinCard)); }
function scoreBreakdown(seat) {
  const e = G.players[seat].eaten;
  const gwang = e.filter(c => effKind(c, seat) === 'gwang'), yeol = e.filter(c => effKind(c, seat) === 'yeol'), tti = e.filter(c => effKind(c, seat) === 'tti'), pis = e.filter(c => effKind(c, seat) === 'pi');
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
  const piSum = pis.reduce((a, c) => a + effPiVal(c, seat), 0);
  if (piSum >= 10) items.push({ name: '피', pts: piSum - 9, detail: piSum + '장(쌍피 2장)' });
  const raw = items.reduce((a, i) => a + i.pts, 0);
  return { items, raw, gwangCount: gc, yeolCount: yc, ttiCount: tc, piSum, godeuli, hong, cheong, cho };
}
function jokboProgress(seat) {
  const e = G.players[seat] ? G.players[seat].eaten : [];
  const yeolM = e.filter(c => effKind(c, seat) === 'yeol').map(c => c.month);
  const tti = e.filter(c => c.kind === 'tti');
  return {
    birds: [2, 4, 8].map(m => yeolM.includes(m)),
    hong: [1, 2, 3].map(m => tti.some(c => c.month === m && c.ribbon === 'h')),
    cheong: [6, 9, 10].map(m => tti.some(c => c.month === m && c.ribbon === 'c')),
    cho: [4, 5, 7].map(m => tti.some(c => c.month === m && c.ribbon === 'g'))
  };
}
function applyGo(raw, gc) {
  if (gc <= 0) return { score: raw, desc: '고 없음' };
  if (gc === 1) return { score: raw + 1, desc: '1고 +1점' };
  if (gc === 2) return { score: raw + 2, desc: '2고 +2점' };
  const m = Math.pow(2, gc - 2);
  return { score: raw * m, desc: gc + '고 ×' + m };
}
function currentScore(seat) { return applyGo(scoreBreakdown(seat).raw, G.goCount[seat] || 0).score; }
function jokboFlags(seat) { const b = scoreBreakdown(seat); return { godeuli: b.godeuli, hong: b.hong, cheong: b.cheong, cho: b.cho }; }

/* -------- 9월 국진(국화 열끗) ↔ 쌍피(피 2장) 전환 -------- */
function bestKukjinPi(seat) {
  const p = G.players[seat]; if (!p || !p.eaten) return false;
  const k = p.eaten.find(isKukjinCard); if (!k) return false;
  const others = p.eaten.filter(c => c !== k);
  const yc = others.filter(c => c.kind === 'yeol').length;
  const pi = others.filter(c => c.kind === 'pi').reduce((a, c) => a + c.piVal, 0);
  if (yc + 1 >= 5) return false;             // 열끗 5장 이상 점수 · 7장 멍따에 필요 → 열끗 유지
  if (pi + 2 >= 10) return true;              // 피 10장 이상 점수
  if (pi <= 7 && pi + 2 > 7) return true;     // 피박(피 7장 이하 ×2) 방어
  return false;
}
function autoKukjin(seat) {
  const p = G.players[seat]; if (!p || p.isHuman) return;
  if (!hasKukjin(seat)) return;
  const want = bestKukjinPi(seat);
  if (!Array.isArray(G.kukjinPi)) G.kukjinPi = [];
  if (!!G.kukjinPi[seat] !== want) { G.kukjinPi[seat] = want; ev('kukjin_auto', { seat, pi: want }); }
}
function setKukjin(seat, asPi, opts = {}) {
  if (!hasKukjin(seat)) return false;
  if (!Array.isArray(G.kukjinPi)) G.kukjinPi = [];
  const prev = !!G.kukjinPi[seat];
  if (prev === !!asPi) return false;
  G.kukjinPi[seat] = !!asPi;
  ev('kukjin', { seat, pi: !!asPi });
  if (opts.render !== false) { G.just.clear(); render(); }
  if (opts.toast !== false) toast(asPi ? '9월 국진 → 쌍피(피 2장)로 전환!' : '9월 국진 → 열끗(1장)으로 전환!');
  return true;
}
let _kukjinTimer = null;
function showKukjinPopup(seat) {
  const layer = $('#kukjinLayer'); if (!layer) return;
  const asPi = isKukjinPi(seat);
  layer.innerHTML = `<div class="kukjin-box panel">
    <div class="kukjin-head"><div class="hcard kukjin-mini t-yeol">${cardSVG('9:yeol')}</div><div><div class="kukjin-title">9월 국화(국진)를 먹었어요!</div><div class="kukjin-sub">어떻게 쓸까요? 내 턴에 먹은 패의 국진을 눌러 언제든 바꿀 수 있어요</div></div></div>
    <div class="kukjin-btns">
      <button class="kukjin-btn yeol ${!asPi ? 'sel' : ''}" data-act="kukjin-mode" data-pi="0"><b>열끗(1장)으로 쓰기</b><small>열끗 1장으로 계산</small></button>
      <button class="kukjin-btn pi ${asPi ? 'sel' : ''}" data-act="kukjin-mode" data-pi="1"><b>쌍피(피 2장)로 쓰기</b><small>피 2장(쌍피)으로 계산</small></button>
    </div>
  </div>`;
  layer.classList.add('show');
  clearTimeout(_kukjinTimer);
  _kukjinTimer = setTimeout(() => { const l = $('#kukjinLayer'); if (l) l.classList.remove('show'); }, 4500);
}
function hideKukjinPopup() { clearTimeout(_kukjinTimer); const l = $('#kukjinLayer'); if (l) l.classList.remove('show'); }

/* ---------------- 작은 UI 조각 ---------------- */
function tagHTML(seat, meSeat) {
  const p = G.players[seat];
  if (p.isCom) return '<span class="com-tag">COM</span>';
  if (seat === meSeat) return '<span class="me-tag">나</span>';
  return '<span class="hum-tag">' + (G.online ? '상대' : '플레이어') + '</span>';
}
function chipsHTML(seat, opts = {}) {
  const p = G.players[seat];
  let h = `<span class="chip score">★ ${currentScore(seat)}점</span><span class="chip ante">◉ ${fmtN(p.money)}냥</span><span class="chip handc${opts.big ? ' big' : ''}">손패 ${p.hand.length}장</span>`;
  if (G.mult[seat] > 1) h += `<span class="chip mult">×${G.mult[seat]}</span>`;
  return h;
}
function kindCounts(seat) {
  const e = (G.players[seat] && G.players[seat].eaten) || [];
  let g = 0, y = 0, t = 0, p = 0;
  e.forEach(c => { const k = effKind(c, seat); if (k === 'gwang') g++; else if (k === 'yeol') y++; else if (k === 'tti') t++; else if (k === 'pi') p += effPiVal(c, seat); });
  return { g, y, t, p };
}
function groupsHTML(seat) {
  const k = kindCounts(seat);
  return `<span class="gchip g ${k.g >= 3 ? 'on' : ''}">광 ${k.g}/3</span><span class="gchip y ${k.y >= 5 ? 'on' : ''}">열 ${k.y}/5</span><span class="gchip t ${k.t >= 5 ? 'on' : ''}">띠 ${k.t}/5</span><span class="gchip p ${k.p >= 10 ? 'on' : ''}">피 ${k.p}/10</span>`;
}
const BIRD_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.2 5.6c-1.35.6-2.5 1-3.65 1.05.9.45 1.6 1.1 1.95 1.9-.95-.4-1.95-.5-2.95-.35-1-1.4-2.95-2.05-4.65-1.35-1.7.7-2.7 2.5-2.4 4.3-2.3-.1-4.5-1.25-6-3.25-.6 1.7 0 3.65 1.4 4.85-.7 0-1.4-.2-2-.5 0 1.8 1.25 3.35 3 3.85-.6.2-1.2.2-1.8.1.5 1.6 2 2.75 3.7 2.75-1.4 1.1-3.15 1.7-4.85 1.6 1.7 1.1 3.85 1.6 5.85 1.2 5.5-.9 8.75-6.3 8.2-11.65 1-.7 2.05-1.85 3.2-3.3z"/></svg>';
function jokboLightsHTML(seat) {
  const pr = jokboProgress(seat);
  const birds = pr.birds.map(on => `<i class="jl-bird${on ? ' on' : ''}">${BIRD_SVG}</i>`).join('');
  const dan = (cls, arr, name) => `<span class="jl-dan ${cls}${arr.every(Boolean) ? ' done' : ''}" title="${name}">${arr.map(on => `<i class="${on ? 'on' : ''}"></i>`).join('')}</span>`;
  return `<span class="jl-birds" title="고도리">${birds}</span>${dan('hong', pr.hong, '홍단')}${dan('cheong', pr.cheong, '청단')}${dan('cho', pr.cho, '초단')}`;
}
function infoBlockHTML(seat, opts = {}) {
  const p = G.players[seat]; if (!p) return '';
  const meSeat = (opts.meSeat != null) ? opts.meSeat : (G.players[G.viewSeat] ? G.viewSeat : 0);
  const gc = G.goCount[seat] || 0;
  return `<div class="pblock info-main">
      <div class="pinfo">
        <div class="pname">${p.name} ${tagHTML(seat, meSeat)}</div>
        <div class="chips">${chipsHTML(seat, opts)}</div>
      </div>
    </div>
    <div class="jokbo-bar">
      <span class="groups">${groupsHTML(seat)}</span>
      <span class="go-slot${gc > 0 ? ' on' + (gc >= 2 ? ' g2' : ' g1') : ''}" title="고">${gc > 0 ? gc + '고' : '고'}</span>
      <span class="jokbo-lights">${jokboLightsHTML(seat)}</span>
    </div>`;
}

/* ---------------- 먹은 패 4개 고정 칸 (광·열·띠·피) ---------------- */
const EATEN_KINDS = [['gwang', '광'], ['yeol', '열'], ['tti', '띠'], ['pi', '피']];
function eatenGroups(seat) {
  const g = { gwang: [], yeol: [], tti: [], pi: [] };
  const e = (G.players[seat] && G.players[seat].eaten) || [];
  for (const c of e) { const k = effKind(c, seat); (g[k] || (g[k] = [])).push(c); }
  return g;
}
function eatenCountOf(kind, cards, seat) {
  return kind === 'pi' ? cards.reduce((a, c) => a + effPiVal(c, seat), 0) : cards.length;
}
function eatenZoneHTML(seat, meSeat) {
  const grp = eatenGroups(seat);
  const cols = EATEN_KINDS.map(([k, label]) => {
    const cards = grp[k];
    const cnt = eatenCountOf(k, cards, seat);
    const cardsHTML = cards.map(c => {
      const kp = isKukjinCard(c);
      return `<div class="hcard mini t-${c.kind}${kp ? ' kukjin' : ''}${kp && isKukjinPi(seat) ? ' as-pi' : ''}${G.just.has(c.key) ? ' pop' : ''}" data-ekey="${c.key}"${kp && seat === meSeat ? ' data-kukjin="1"' : ''}>${cardSVG(c.key)}</div>`;
    }).join('');
    return `<div class="eaten-col k-${k}${cnt ? ' has' : ''}" data-kind="${k}">
        <span class="eaten-tag">${label}</span>
        <div class="mini-row">${cardsHTML}</div>
        <span class="eaten-count">${cnt}</span>
      </div>`;
  }).join('');
  return `<div class="eaten-zone" data-seat="${seat}" data-act="open-eaten">${cols}</div>`;
}
function openEaten(seat) {
  const p = G.players[seat]; if (!p) return;
  const layer = $('#eatenLayer'); if (!layer) return;
  const meSeat = G.players[G.viewSeat] ? G.viewSeat : 0;
  const grp = eatenGroups(seat);
  const secs = EATEN_KINDS.map(([k, label]) => {
    const cards = grp[k], cnt = eatenCountOf(k, cards, seat);
    return `<div class="ev-sec k-${k}">
      <div class="ev-head"><span class="ev-tag">${label}</span><span class="ev-cnt">${cnt}장</span></div>
      <div class="ev-cards">${cards.length ? cards.map(c => `<div class="hcard ev-card t-${c.kind}${isKukjinCard(c) ? ' kukjin' : ''}${isKukjinCard(c) && isKukjinPi(seat) ? ' as-pi' : ''}">${cardSVG(c.key)}</div>`).join('') : '<span class="ev-none">없음</span>'}</div>
    </div>`;
  }).join('');
  const myTurnNow = seat === meSeat && p.isHuman && G.turn === seat && !G.busy && !G.roundOver && G.turnStart;
  const kp = isKukjinPi(seat);
  const kuk = hasKukjin(seat) && myTurnNow ? `<div class="ev-kukjin"><span class="ev-k-label">9월 국진 사용법</span><button class="kukjin-chip ${!kp ? 'sel' : ''}" data-act="kukjin-mode" data-pi="0">열끗(1장)</button><button class="kukjin-chip ${kp ? 'sel' : ''}" data-act="kukjin-mode" data-pi="1">쌍피(피 2장)</button></div>` : '';
  layer.innerHTML = `<div class="eaten-modal panel">
    <div class="modal-head"><div class="modal-title">${p.name} · 먹은 패 ${p.eaten.length}장</div><button class="modal-close" data-act="close-eaten">✕</button></div>
    <div class="ev-info">${infoBlockHTML(seat, { meSeat })}</div>
    ${kuk}
    <div class="ev-grid">${secs}</div>
  </div>`;
  layer.classList.add('show');
}
function closeEaten() { hideLayer('#eatenLayer'); }

/* ---------------- 게임 화면 렌더 ---------------- */
function topbarHTML() {
  const info = `${G.round}판 · 점당 ${G.pointValue}냥${G.roundMult > 1 ? ` · 판배수 ×${G.roundMult}` : ''}`;
  return `<div class="topbar">
    <div class="game-chip"><i class="gc-ico">◆</i> 맞고 <span>${info}</span></div>
    <div class="top-controls">
      <button class="ctrl ${Sound.on ? '' : 'off'}" data-act="toggle-sfx"><span class="c-ico">♪</span> <b>효과음</b> <em>${Sound.on ? 'ON' : 'OFF'}</em></button>
      <button class="ctrl ${Sound.voiceOn ? '' : 'off'}" data-act="toggle-voice"><span class="c-ico">◈</span> <b>음성</b> <em>${Sound.voiceOn ? 'ON' : 'OFF'}</em></button>
      <button class="icon-btn" data-act="open-settings" aria-label="설정">${GEAR_SVG}</button>
    </div>
  </div>`;
}
function deckHTML() {
  if (G.drawn) {
    return `<div class="deck-wrap"><div class="hcard drawn pop t-${G.drawn.kind}">${cardSVG(G.drawn.key)}</div><div class="deck-label">뒤집은 패</div></div>`;
  }
  return `<div class="deck-wrap"><div class="deck"><div class="back" data-back></div><div class="back" data-back></div><div class="back" data-back></div></div><div class="deck-label">더미 <b>${G.deck.length}장</b></div></div>`;
}
function bubbleText() {
  if (G.roundOver || !G.players.length) return '';
  const p = G.players[G.turn]; if (!p) return '';
  if (G.online) {
    if (G.turn !== G.viewSeat) {
      const op = G.pending;
      return (op && op.seat === G.turn && op.type !== 'play') ? `${p.name} 고민 중…` : `${p.name} 차례를 기다리는 중…`;
    }
    if (G.busy) return '';
    return '내 차례! 낼 패를 고르세요';
  }
  if (!p.isHuman) return `${p.name} 생각 중…`;
  if (G.viewSeat !== G.turn) return '';
  if (G.busy) return '';
  return '내 차례! 낼 패를 고르세요';
}
function findShakeMonths(seat) {
  // 손패 같은 월 3장 + 바닥에 그 월 0장 + 아직 그 월 흔들기 미실행 (보너스 패·폭탄패 제외)
  const p = G.players[seat]; if (!p) return [];
  const cnt = {}; p.hand.forEach(c => { if (!c.bombPass && !c.bonus) cnt[c.month] = (cnt[c.month] || 0) + 1; });
  return Object.keys(cnt).map(Number).filter(m => cnt[m] >= 3 && !G.shaken.has(seat + ':' + m) && !G.floor.some(f => f.month === m));
}
function findBombMonths(seat) {
  const p = G.players[seat]; if (!p) return [];
  const cnt = {}; p.hand.forEach(c => { if (!c.bombPass && !c.bonus) cnt[c.month] = (cnt[c.month] || 0) + 1; });
  return Object.keys(cnt).map(Number).filter(m => cnt[m] >= 3 && G.floor.some(f => f.month === m));
}
function itemBarHTML(canAct) {
  if (G.online) {
    // 2단계 웹 멀티: 뒷패보기만(판마다 3회, 아이템 켜진 방에서만) · 되돌리기는 1인 전용
    if (!itemAllowed()) {
      return `<div class="item-bar"><button class="it-btn exit" data-act="exit-lobby"><i>⌂</i><span>나가기</span></button></div>`;
    }
    const peekLeft = (G.items && G.items.peek) || 0, peekUsed = (G.roundUsed && G.roundUsed.peek) || 0;
    const canPeek = peekLeft > 0 && G.deck.length > 0 && !G.roundOver;
    return `<div class="item-bar">
      <button class="it-btn peek ${canPeek ? '' : 'off'}" data-act="item-peek" ${canPeek ? '' : 'disabled'} title="뒷패보기 · 남음 ${peekLeft}회 · 이번 판 ${peekUsed}/3 사용"><i>◈</i><span>뒷패보기</span><b>${peekLeft}</b><small class="it-lim">남음${peekLeft}·판${peekUsed}/3</small></button>
      <button class="it-btn exit" data-act="exit-lobby"><i>⌂</i><span>나가기</span></button>
    </div>`;
  }
  if (!itemAllowed()) {
    return `<div class="item-bar"><button class="it-btn exit" data-act="exit-lobby"><i>⌂</i><span>나가기</span></button></div>`;
  }
  const ru = G.roundUsed || { undo: 0, peek: 0 };
  const undoUsed = ru.undo || 0, peekUsed = ru.peek || 0;
  const undoLeft = Math.max(0, ROUND_ITEM_MAX - undoUsed), peekLeft = Math.max(0, ROUND_ITEM_MAX - peekUsed);
  const hasUndo = G.items.undo > 0, hasPeek = G.items.peek > 0;
  const canUndo = hasUndo && undoLeft > 0 && canAct && G.undoStack.length >= 2;
  const canPeek = hasPeek && peekLeft > 0 && G.deck.length > 0 && !G.roundOver;
  const undoDisabled = hasUndo ? !canUndo : false;   // 보유 0회는 구매 팝업을 열 수 있게 활성 유지
  const peekDisabled = hasPeek ? !canPeek : false;
  const clsUndo = canUndo ? '' : (hasUndo ? 'off' : 'buy');
  const clsPeek = canPeek ? '' : (hasPeek ? 'off' : 'buy');
  return `<div class="item-bar">
    <button class="it-btn undo ${clsUndo}" data-act="item-undo" ${undoDisabled ? 'disabled' : ''} title="되돌리기 · 보유 ${G.items.undo}회 · 이번 판 ${undoUsed}/3 사용"><i>⟲</i><span>되돌리기</span><b>${G.items.undo}</b><small class="it-lim">남음${undoLeft}·판${undoUsed}/3</small></button>
    <button class="it-btn peek ${clsPeek}" data-act="item-peek" ${peekDisabled ? 'disabled' : ''} title="뒷패보기 · 보유 ${G.items.peek}회 · 이번 판 ${peekUsed}/3 사용"><i>◈</i><span>뒷패보기</span><b>${G.items.peek}</b><small class="it-lim">남음${peekLeft}·판${peekUsed}/3</small></button>
    <button class="it-btn exit" data-act="exit-lobby"><i>⌂</i><span>나가기</span></button>
  </div>`;
}

/* ---------------- 고정 슬롯 동기화 (바닥 12 · 내 손패 10) ---------------- */
function floorPrefOrder() {
  // 초기 8장은 중앙 8슬롯(모서리 4슬롯은 예비 빈칸)에 깔고, 새 월은 빈 슬롯부터 채움
  return isPortrait()
    ? [1, 2, 4, 5, 6, 7, 9, 10, 0, 3, 8, 11]
    : [1, 2, 3, 4, 7, 8, 9, 10, 0, 5, 6, 11];
}
function syncFloorSlots() {
  if (!Array.isArray(G.floorSlots) || G.floorSlots.length !== FLOOR_SLOT_COUNT) G.floorSlots = Array(FLOOR_SLOT_COUNT).fill(null);
  const floor = G.floor || [];
  const keySet = new Set(floor.map(c => c.key));
  const placed = new Set();
  for (let i = 0; i < FLOOR_SLOT_COUNT; i++) {
    const s = G.floorSlots[i]; if (!s) continue;
    const items = (s.items || []).filter(it => keySet.has(it.key));
    if (!items.length) { G.floorSlots[i] = null; continue; }
    s.items = items;
    items.forEach(it => placed.add(it.key));
  }
  const order = floorPrefOrder();
  for (const c of floor) {
    if (placed.has(c.key)) continue;
    let idx = G.floorSlots.findIndex(s => s && s.month === c.month);
    if (idx < 0) {
      idx = order.find(si => !G.floorSlots[si]);
      if (idx == null || idx < 0) idx = G.floorSlots.findIndex(s => !s);
      if (idx < 0) idx = 0;
      G.floorSlots[idx] = { month: c.month, items: [] };
    }
    const slot = G.floorSlots[idx];
    const maxD = slot.items.reduce((m, it) => Math.max(m, it.depth), -1);
    slot.items.push({ key: c.key, depth: maxD + 1 });
    placed.add(c.key);
  }
}
function syncHandSlots(seat) {
  const p = G.players[seat]; if (!p) return null;
  if (!Array.isArray(G.handSlots)) G.handSlots = [];
  let arr = G.handSlots[seat];
  if (!Array.isArray(arr) || arr.length !== HAND_SLOT_COUNT) arr = G.handSlots[seat] = Array(HAND_SLOT_COUNT).fill(null);
  const keys = new Set((p.hand || []).map(c => c.key));
  for (let i = 0; i < HAND_SLOT_COUNT; i++) if (arr[i] && !keys.has(arr[i])) arr[i] = null;
  const placed = new Set(arr.filter(Boolean));
  const missing = sortCards(p.hand || []).filter(c => !placed.has(c.key));
  for (const c of missing) {
    const idx = arr.indexOf(null);
    if (idx < 0) break;
    arr[idx] = c.key;
  }
  return arr;
}
function floorSlotsHTML() {
  const byKey = {}; (G.floor || []).forEach(c => byKey[c.key] = c);
  let out = '';
  for (let i = 0; i < FLOOR_SLOT_COUNT; i++) {
    const s = G.floorSlots[i];
    let inner = '';
    if (s && s.items.length) {
      inner = s.items.map(it => {
        const c = byKey[it.key]; if (!c) return '';
        return `<div class="hcard floor-card t-${c.kind}${G.just.has(c.key) ? ' pop' : ''}" data-fkey="${c.key}" data-slot="${i}" data-depth="${it.depth}" style="left:calc(var(--fstack) * ${it.depth});top:calc(var(--fstack) * ${it.depth});z-index:${it.depth + 1}">${cardSVG(c.key)}${survDotHTML(c)}</div>`;
      }).join('');
    }
    out += `<div class="floor-slot${inner ? ' occupied' : ' empty'}" data-slot="${i}">${inner}</div>`;
  }
  return out;
}
function gameInnerHTML() {
  const P = G.players; if (!P.length) return '';
  const meSeat = P[G.viewSeat] ? G.viewSeat : 0;
  const me = P[meSeat];
  const myTurn = (G.turn === meSeat) && me.isHuman;
  const canAct = myTurn && !G.busy && G.turnStart && !G.roundOver;
  const oSeat = P.map((_, i) => i).find(i => i !== meSeat);
  const floorHTML = floorSlotsHTML();
  const hs = G.handSlots[meSeat] || [];
  const handByKey = {}; me.hand.forEach(c => handByKey[c.key] = c);
  const bombMonths = canAct ? findBombMonths(meSeat) : [];
  const shakeMonths = canAct ? findShakeMonths(meSeat) : [];
  let handHTML = '';
  for (let i = 0; i < HAND_SLOT_COUNT; i++) {
    const key = hs[i]; const c = key ? handByKey[key] : null;
    if (c) {
      const bp = !!c.bombPass;
      const isBomb = canAct && !bp && bombMonths.includes(c.month);
      const isShake = canAct && !bp && !isBomb && shakeMonths.includes(c.month);
      const hl = canAct && !bp && !isBomb && !isShake && G.floor.some(f => f.month === c.month);
      const badge = isBomb ? '<span class="bomb-badge">💣 폭탄</span>' : (isShake ? '<span class="shake-badge">흔들기</span>' : '');
      handHTML += `<div class="hand-slot filled" data-hslot="${i}"><div class="hcard t-${c.kind}${bp ? ' bombpass' : ''}${isBomb ? ' bomblit' : ''}${isShake ? ' shakelit' : ''}${hl ? ' hl' : ''}${G.just.has(c.key) ? ' pop' : ''}" data-hkey="${c.key}"${bp ? ' data-bp="1"' : ''}${isBomb ? ` data-bomb="1" data-bomb-month="${c.month}"` : ''}${isShake ? ` data-shake="1" data-shake-month="${c.month}"` : ''} ${canAct ? `data-act="play" data-key="${c.key}"` : ''}>${cardSVG(c.key)}${survDotHTML(c)}${badge}</div></div>`;
    } else {
      handHTML += `<div class="hand-slot empty" data-hslot="${i}"><span class="hand-emblem">福</span></div>`;
    }
  }
  const bub = bubbleText();
  const oppPanel = `<div class="opp-panel panel">
      <div class="opp-info">${infoBlockHTML(oSeat, { meSeat, big: true })}</div>
      <div class="opp-eaten">${eatenZoneHTML(oSeat, meSeat)}</div>
    </div>`;
  const myPanel = `<div class="my-panel panel">
      <div class="me-info">${infoBlockHTML(meSeat, { meSeat })}</div>
      <div class="me-eaten">${eatenZoneHTML(meSeat, meSeat)}</div>
      <div class="hand-zone">
        <div class="hand-head">
          <span class="zone-label">내 손패 · ${me.hand.length}장</span>
        </div>
        <div class="hand-main">
          <div class="hand-row${canAct ? ' myturn' : ''}">${handHTML}</div>
          ${itemBarHTML(canAct)}
        </div>
      </div>
    </div>`;
  const board = `<div class="board">
    <div class="floor-wrap"><div class="floor-grid">${floorHTML}</div></div>
    ${deckHTML()}
    <div class="turn-bubble${bub ? '' : ' hidden'}">${bub || ''}</div>
  </div>`;
  return `${topbarHTML()}
  <div class="opps">${oppPanel}</div>
  ${board}
  ${myPanel}`;
}
function render() {
  const scr = $('#screen-' + G.mode); if (!scr) return;
  const gi = scr.querySelector('.game-inner'); if (!gi) return;
  if (G.players.length) {
    syncFloorSlots();
    G.players.forEach((p, i) => syncHandSlots(i));
  }
  gi.innerHTML = gameInnerHTML();
  gi.querySelectorAll('[data-back]').forEach(el => el.innerHTML = backSVG());
  G.just.clear();
  layoutGame();
  requestAnimationFrame(() => { if (G.players.length && !$('#screen-lobby').classList.contains('active')) layoutGame(); });
}

/* ---------------- 레이아웃 (고정 슬롯 · 카드 크기 고정) ---------------- */
const CARD_R = 196 / 120;               // 카드 높이 / 폭 (화투패 176×287 비율)
function isPortrait() { return innerHeight >= innerWidth; }
function unitS() { return isPortrait() ? Math.min(innerWidth * 0.0245, innerHeight * 0.0108) : Math.min(innerWidth * 0.01, innerHeight * 0.021); }
function layoutGame(force) {
  const scr = document.querySelector('.screen.active'); if (!scr || !scr.classList.contains('table-bg')) return;
  const gi = scr.querySelector('.game-inner'); if (!gi) return;
  const key = `${innerWidth}x${innerHeight}`;
  if (force || gi.dataset.layKey !== key) {
    const okF = layoutFloorVars(gi), okH = layoutHandVars(gi);
    if (okF && okH) gi.dataset.layKey = key;
  }
  layoutEaten();
}
function layoutFloorVars(gi) {
  const board = gi.querySelector('.board'); if (!board) return false;
  const wrap = board.querySelector('.floor-wrap');
  const deckWrap = board.querySelector('.deck-wrap'); if (!wrap || !deckWrap) return false;
  const bw = board.clientWidth, bh = board.clientHeight;
  if (bw < 20 || bh < 20) return false;
  const s = unitS();
  // 내 차례 배너 자리는 항상 같은 높이로 예약 (배너 유무로 바닥이 출렁이지 않게)
  // 배너 높이(s*1.9) + 아래 그림자(s*.16) + 여백까지 확보해 바닥 패 윗줄과 겹치지 않게 한다
  const bPadT = Math.round(Math.min(42, Math.max(20, s * 2.6)));
  // render()가 .game-inner 의 innerHTML 을 매번 새로 그려 .board 인라인 스타일이 사라지므로
  // .game-inner 에 남는 CSS 변수(--bpad)로도 예약 높이를 유지한다(.board{padding-top:var(--bpad)}) 
  gi.style.setProperty('--bpad', bPadT + 'px');
  board.style.paddingTop = bPadT + 'px';
  const wrapCS = getComputedStyle(wrap);
  const cols = isPortrait() ? 4 : 6, rows = FLOOR_SLOT_COUNT / cols;
  const gap = Math.max(6, Math.min(12, Math.round(bw * 0.009)));
  const off = Math.max(5, Math.min(8, Math.round(gap * 0.72)));
  gi.style.setProperty('--fstack', off + 'px');
  const grid = board.querySelector('.floor-grid');
  const gridCS = grid ? getComputedStyle(grid) : { paddingLeft: '0', paddingRight: '0', paddingTop: '0', paddingBottom: '0' };
  const padX = (parseFloat(wrapCS.paddingLeft) || 0) + (parseFloat(wrapCS.paddingRight) || 0) + (parseFloat(gridCS.paddingLeft) || 0) + (parseFloat(gridCS.paddingRight) || 0);
  const padY = (parseFloat(wrapCS.paddingTop) || 0) + (parseFloat(wrapCS.paddingBottom) || 0) + (parseFloat(gridCS.paddingTop) || 0) + (parseFloat(gridCS.paddingBottom) || 0);
  const borderX = (parseFloat(wrapCS.borderLeftWidth) || 0) + (parseFloat(wrapCS.borderRightWidth) || 0);
  const borderY = (parseFloat(wrapCS.borderTopWidth) || 0) + (parseFloat(wrapCS.borderBottomWidth) || 0);
  const deckLabelH = deckWrap.querySelector('.deck-label') ? Math.max(15, Math.round(s * 1.9)) : 0;
  const deckGap = parseFloat(getComputedStyle(board).columnGap) || Math.max(8, Math.min(30, Math.round(bw * 0.024)));
  const availH = Math.max(50, bh - bPadT - padY - borderY - 2);
  const wByW = (bw - 6 - padX - borderX - deckGap - (cols - 1) * gap) / (cols + 1.26);
  const wByH = (availH - (rows - 1) * gap) / (rows * CARD_R);
  const wByDeck = (availH - deckLabelH - 8) / CARD_R;
  const w = Math.max(20, Math.min(wByW, wByH, wByDeck));
  const h = w * CARD_R;
  gi.style.setProperty('--fcols', Array(cols).fill(w.toFixed(2) + 'px').join(' '));
  gi.style.setProperty('--frows', Array(rows).fill(h.toFixed(2) + 'px').join(' '));
  gi.style.setProperty('--fgap', gap + 'px');
  gi.style.setProperty('--fw', w.toFixed(2) + 'px');
  gi.style.setProperty('--fh', h.toFixed(2) + 'px');
  gi.style.setProperty('--fstack', off + 'px');
  gi.style.setProperty('--deckw', w.toFixed(2) + 'px');
  gi.style.setProperty('--deckh', h.toFixed(2) + 'px');
  return true;
}
function layoutHandVars(gi) {
  const row = gi.querySelector('.hand-row'); if (!row) return false;
  const cols = isPortrait() ? 5 : 10, rows = HAND_SLOT_COUNT / cols;
  const availW = row.clientWidth, availH = row.clientHeight;
  if (availW < 20 || availH < 20) return false;
  const gap = Math.max(2, Math.min(5, Math.round(availW * 0.008)));
  const wByW = (availW - (cols - 1) * gap) / cols;
  const wByH = (availH - (rows - 1) * gap) / rows / CARD_R;
  const w = Math.max(14, Math.min(wByW, wByH));
  const h = w * CARD_R;
  gi.style.setProperty('--hcols', Array(cols).fill(w.toFixed(2) + 'px').join(' '));
  gi.style.setProperty('--hrows', Array(rows).fill(h.toFixed(2) + 'px').join(' '));
  gi.style.setProperty('--hgap', gap + 'px');
  gi.style.setProperty('--hw', w.toFixed(2) + 'px');
  gi.style.setProperty('--hh', h.toFixed(2) + 'px');
  return true;
}
function layoutEaten() {
  const scr = document.querySelector('.screen.active'); if (!scr) return;
  scr.querySelectorAll('.eaten-zone').forEach(zone => {
    [...zone.children].forEach(col => {
      const lane = col.querySelector('.mini-row'); if (!lane) return;
      const cards = [...lane.children];
      if (!cards.length) return;
      const colW = col.clientWidth, colH = col.clientHeight;
      if (colW < 4 || colH < 4) return;
      const cardH = Math.max(8, colH - 2);
      const cw = cardH / CARD_R;
      const laneW = Math.max(cw, colW - 2);
      const n = cards.length;
      const step = n <= 1 ? 0 : Math.min(cw + 2, Math.max(0.8, (laneW - cw) / (n - 1)));
      cards.forEach((c, i) => {
        c.style.width = cw.toFixed(2) + 'px';
        c.style.height = cardH.toFixed(2) + 'px';
        c.style.left = (1 + i * step).toFixed(2) + 'px';
        c.style.top = '1px';
        c.style.zIndex = String(i + 1);
      });
    });
  });
}

/* ---------------- 배지 / 토스트 ---------------- */
function fxShout(text, kind = 'gold') {
  const layer = $('#fxLayer'); if (!layer) return;
  const el = document.createElement('div');
  el.className = 'fx-badge ' + kind;
  el.innerHTML = `<span class="shout-ico">♪</span> ${text} <span class="shout-spark">✦</span>`;
  layer.appendChild(el);
  while (layer.children.length > 2) layer.removeChild(layer.firstElementChild);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 340); }, 1200);
}
/* ---------------- 족보 임박 비상 경고 배지 + 사이렌 이펙트 ---------------- */
const THREAT_INFO = {
  cho: { label: '초단 비상', sub: '상대가 초단 2장 · 1장 남았어요!', cls: 'cho' },
  hong: { label: '홍단 비상', sub: '상대가 홍단 2장 · 1장 남았어요!', cls: 'hong' },
  cheong: { label: '청단 비상', sub: '상대가 청단 2장 · 1장 남았어요!', cls: 'cheong' },
  godeuli: { label: '고도리 비상', sub: '상대가 고도리 2장 · 1장 남았어요!', cls: 'godeuli' }
};
function fxThreat(kind) {
  const layer = $('#fxLayer'); if (!layer) return;
  const info = THREAT_INFO[kind]; if (!info) return;
  layer.querySelectorAll('.threat-badge').forEach(el => el.remove());
  const el = document.createElement('div');
  el.className = 'threat-badge ' + info.cls;
  el.dataset.kind = kind;
  el.innerHTML = `<span class="threat-ico">🚨</span><span class="threat-txt">${info.label}</span><span class="threat-ico r">🚨</span><small class="threat-sub">${info.sub}</small>`;
  layer.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 380); }, 2700);
}
function clearThreatBadge(kind) {
  const layer = $('#fxLayer'); if (!layer) return;
  layer.querySelectorAll('.threat-badge' + (kind ? '[data-kind="' + kind + '"]' : '')).forEach(el => el.remove());
}
let _toastT = null;
function toast(msg, opts) {
  const el = $('#toast'); if (!el) return;
  el.classList.toggle('big', !!(opts && opts.big));
  el.textContent = msg; el.classList.add('show');
  clearTimeout(_toastT); _toastT = setTimeout(() => { el.classList.remove('show'); }, (opts && opts.ms) || 2200);
}
const ANNOUNCE = {
  godeuli: { text: '고도리!', voice: 'godori', kind: 'gold' },
  hong: { text: '홍단!', voice: 'hongdan', kind: 'red' },
  cheong: { text: '청단!', voice: 'cheongdan', kind: 'blue' },
  cho: { text: '초단!', voice: 'chodan', kind: 'red' }
};
async function checkAnnounce(seat, before) {
  const after = jokboFlags(seat);
  for (const k of ['godeuli', 'hong', 'cheong', 'cho']) {
    if (!before[k] && after[k]) {
      const a = ANNOUNCE[k];
      fxShout(a.text, a.kind); Sound.sfxShout(); Sound.speak(a.voice);
      await sleep(520);
    }
  }
}

/* ---------------- 피 뺏기 / 주기 ---------------- */
function takeOnePi(victim) {
  const e = G.players[victim].eaten;
  let idx = e.findIndex(c => c.kind === 'pi' && !c.dbl && !c.bonus);
  if (idx < 0) {
    // 1피가 없으면 쌍피·보너스 패 중 피 값이 가장 낮은 1장 (같은 값이면 일반 쌍피 먼저)
    let bestVal = 99, bestBonus = 2;
    e.forEach((c, i) => { if (c.kind !== 'pi' || !c.dbl) return; const v = c.piVal || 1, b = c.bonus ? 1 : 0; if (v < bestVal || (v === bestVal && b < bestBonus)) { bestVal = v; bestBonus = b; idx = i; } });
  }
  if (idx < 0) return null;
  return e.splice(idx, 1)[0];
}
function stealPiFor(thief, victims) {
  let moved = 0;
  victims.forEach(v => {
    if (v === thief) return;
    const c = takeOnePi(v);
    if (c) { G.players[thief].eaten.push(c); G.just.add(c.key); moved++; }
  });
  return moved;
}
function givePiFrom(from, toList) {
  let moved = 0;
  toList.forEach(v => {
    if (v === from) return;
    const c = takeOnePi(from);
    if (c) { G.players[v].eaten.push(c); G.just.add(c.key); moved++; }
  });
  return moved;
}

/* ---------------- 턴 진행 ---------------- */
function newGameFromLobby() {
  // 이 버전은 2인 실시간 맞고 전용 — 1인 COM 대결은 제공하지 않는다
  toast('2인 실시간 맞고 전용이에요. [🏠 새 방 만들기]로 시작해 주세요');
}
function cancelPending() {
  hideLayer('#choiceLayer'); hideLayer('#goLayer'); hideLayer('#settleLayer'); hideCover();
  if (G._choiceResolve) { const r = G._choiceResolve; G._choiceResolve = null; r(null); }
  if (G._goResolve) { const r = G._goResolve; G._goResolve = null; r('reset'); }
  if (G._settleResolve) { const r = G._settleResolve; G._settleResolve = null; r('reset'); }
  if (G._coverResolve) { const r = G._coverResolve; G._coverResolve = null; r(); }
}
function fixTripleFloor() {
  // 초기 바닥에 같은 월 3장 이상 → 그 패들을 더미 아래로 돌리고 다시 깔기
  let guard = 0;
  while (guard++ < 40) {
    const cnt = {}; G.floor.forEach(c => cnt[c.month] = (cnt[c.month] || 0) + 1);
    const bad = Object.keys(cnt).find(m => cnt[m] >= 3);
    if (!bad) break;
    const m = +bad;
    const move = G.floor.filter(c => c.month === m);
    G.floor = G.floor.filter(c => c.month !== m);
    G.deck.push(...move);
    for (let i = 0; i < move.length && G.deck.length; i++) G.floor.push(G.deck.shift());
  }
}
async function startRound() {
  cancelPending();
  const tk = ++G.token;
  const P = G.players; if (!P.length) return;
  G.roundOver = false; G.busy = true; G.drawn = null; G.turnStart = false;
  G.roundMult = G.pendingMult || 1; G.pendingMult = null;
  G.floor = []; G.beokkBy = {}; G.lastTaker = null; G.just.clear(); G.shaken = new Set();
  G.bombBy = {}; G.shakeBy = {}; G.undoStack = []; G.drawn = null;
  G.roundUsed = { undo: 0, peek: 0 };
  G.kukjinPi = P.map(() => false);
  G.floorSlots = Array(FLOOR_SLOT_COUNT).fill(null);
  G.handSlots = P.map(() => Array(HAND_SLOT_COUNT).fill(null));
  if (typeof G.allowItems !== 'boolean') G.allowItems = true;
  hideKukjinPopup();
  P.forEach((p, i) => { p.hand = []; p.eaten = []; G.goCount[i] = 0; G.lastGoScore[i] = null; G.mult[i] = 1; });
  const deck = shuffle(DECK48.slice());
  const handN = G.mode === 'matgo' ? 10 : 7, floorN = G.mode === 'matgo' ? 8 : 6;
  for (let r = 0; r < handN; r++) P.forEach(p => p.hand.push(deck.shift()));
  for (let i = 0; i < floorN; i++) G.floor.push(deck.shift());
  G.deck = deck;
  fixTripleFloor();
  G.turn = ((G.round - 1) % P.length + P.length) % P.length;
  G.viewSeat = G.players[G.turn] && G.players[G.turn].isHuman ? G.turn : (humanSeats()[0] || 0);
  if (G.players[G.turn] && G.players[G.turn].isHuman && humanSeats().length > 1) G.viewSeat = G.players[G.turn].isHuman ? G.viewSeat : G.viewSeat;
  if (humanSeats().length > 1 && G.players[G.turn].isHuman) { G.viewSeat = humanSeats()[0]; }
  else if (G.players[G.turn] && G.players[G.turn].isHuman) G.viewSeat = G.turn;
  render();
  // 총통(손패 같은 월 4장) 즉시 승리 체크
  const tt = P.findIndex(p => { const cnt = {}; p.hand.forEach(c => cnt[c.month] = (cnt[c.month] || 0) + 1); return Object.values(cnt).some(v => v >= 4); });
  if (tt >= 0) { G.busy = true; fxShout('총통!', 'gold'); Sound.speak('chongtong'); Sound.sfxGo(); await sleep(600); if (tk !== G.token) return; await settleWin(tt, { via: 'chongtong', override: { items: [{ name: '총통', pts: 10, detail: '같은 월 4장' }] }, extraMult: 2 }); return; }
  await sleep(280);
  if (tk !== G.token) return;
  await beginTurn();
}
function needCover(seat) { return humanSeats().length > 1 && G.players[seat] && G.players[seat].isHuman; }
function showPassCover(seat) {
  return new Promise(res => {
    G._coverResolve = res;
    const p = G.players[seat];
    const el = $('#passCover');
    el.innerHTML = `<div class="cover-card panel">
      <div class="cover-title">플레이어 ${seat + 1} 차례입니다</div>
      <div class="cover-sub">기기를 플레이어 ${seat + 1}에게 넘겨주세요 · 버튼을 누르면 패가 보여요</div>
      <button class="start-btn cover-btn" data-act="cover-ok"><span class="btn-ico">▶</span>패 보기</button>
    </div>`;
    el.classList.add('show');
    layoutCover();
  });
}
function layoutCover() { const c = $('#passCover .cover-card'); if (c) c.style.maxWidth = '92vw'; }
function hideCover() { const el = $('#passCover'); if (el) el.classList.remove('show'); }
function showLayer(sel) { const el = $(sel); if (el) el.classList.add('show'); }
function hideLayer(sel) { const el = $(sel); if (el) el.classList.remove('show'); }

async function beginTurn() {
  const tk = G.token;
  if (G.roundOver) return;
  const seat = G.turn, p = G.players[seat];
  if (!p) return;
  // 더미가 비었는데 손에 폭탄 패만 남은 경우: 뒤집을 패가 없으니 폭탄 패를 정리하고 넘기거나 판 종료
  if (G.deck.length === 0 && p.hand.length > 0 && p.hand.every(c => c.bombPass)) {
    p.hand = []; G.turnStart = false; G.busy = true;
    render(); await sleep(160);
    if (tk !== G.token) return;
    if (G.players.every(q => q.hand.length === 0)) { await finishByExhaustion(); return; }
    G.turn = (G.turn + 1) % G.players.length;
    await beginTurn(); return;
  }
  if (p.hand.length === 0) {
    if (G.deck.length === 0) { await finishByExhaustion(); return; }
    // 폭탄 보너스 패 등으로 손패보다 더미가 남은 경우: 더미 한 장만 뒤집어 처리
    G.turnStart = false; G.busy = true;
    if (p.isHuman) {
      if (needCover(seat)) { await showPassCover(seat); if (tk !== G.token) return; }
      G.viewSeat = seat;
    }
    render(); await sleep(p.isHuman ? 220 : 560);
    if (tk !== G.token) return;
    await flipDeckCard(seat, {});
    if (tk !== G.token) return;
    await endTurn(seat);
    return;
  }
  G.turnStart = true;
  if (p.isHuman) {
    G.busy = true;
    if (needCover(seat)) {
      const prevView = G.viewSeat;
      G.viewSeat = prevView; render();
      await showPassCover(seat);
      if (tk !== G.token) return;
    }
    G.viewSeat = seat;
    G.busy = false;
    if (!G.roundOver) takeUndoSnapshot();
    render();
    Sound.sfxTurn();
    // 자동으로 할 일 없음(사람 입력 대기)
  } else {
    G.busy = true; render();
    await sleep(540 + Math.random() * 240);
    if (tk !== G.token) return;
    await comTurn(seat);
  }
}

/* ---------------- 카드 내기 / 먹기 ---------------- */
async function doTake(seat, cards) {
  const before = jokboFlags(seat);
  G.floor = G.floor.filter(c => !cards.includes(c));
  G.players[seat].eaten.push(...cards);
  cards.forEach(c => G.just.add(c.key));
  G.lastTaker = seat;
  if (!G.floor.length) G.lastTakeFinal = !!G.turnIsFinal;
  Sound.sfxEat(); render();
  if (cards.some(isKukjinCard)) {
    if (G.players[seat].isHuman) showKukjinPopup(seat);
    else { autoKukjin(seat); render(); }
  }
  await sleep(170);
  await checkAnnounce(seat, before);
}
/* 로컬(비멀티) 흐름용 마지막 턴 판정 (서버 engine.js와 동일 규칙) */
function localWillBeFinal() {
  // 양쪽 모두 남은 손패(폭탄패 제외)가 없으면 마지막 턴(마지막 손패 ~ 덱 소진 마지막 수)
  const anyHand = G.players.some(p => p.hand.some(c => !c.bombPass && !c.bonus));
  return !anyHand;
}
async function resolvePlayedCard(seat, card, ctx = {}) {
  const tk = G.token;
  G.just.add(card.key);
  G.floor.push(card);
  const m = G.floor.filter(c => c !== card && !c.bonus && c.month === card.month);
  // 짝 맞는 패가 있으면 경퀘한 '짝', 없으면 둔탁한 '퍽'
  render(); if (m.length) Sound.sfxJjak(); else Sound.sfxPukeok(); await sleep(350);
  if (tk !== G.token) return false;
  // 수거 타이밍: 손패 짝은 바로 먹지 않고 바닥에 둔 채로 대기 → 뒤집기 후 뻑이 아니면 한거번에 수거
  let pending = null;
  if (m.length === 1) pending = { cards: [card, m[0]], normal: true, fromDouble: false, month: card.month };
  else if (m.length === 2) {
    const chosen = await chooseFloor(seat, m, 'hand');
    if (!chosen || tk !== G.token) return false;
    pending = { cards: [card, chosen], normal: true, fromDouble: true, month: card.month };
  } else if (m.length >= 3) pending = { cards: [card, ...m], normal: false, fromDouble: false, month: card.month };
  await flipDeckCard(seat, { pending, playedKey: card.key });
  if (tk !== G.token) return false;
  return true;
}
async function flipDeckCard(seat, ctx = {}) {
  const tk = G.token;
  const pending = ctx.pending || null;
  const playedKey = ctx.playedKey || null;
  let flipped = null;
  if (G.deck.length === 0) {
    G.turnIsFinal = localWillBeFinal();
    if (pending) await doTake(seat, pending.cards);
    return;
  }
  // 뒤집은 패가 보너스 패면 즉시 먹고 덱에서 1장 보충해 다시 뒤집는다
  while (G.deck.length > 0) {
    G.turnIsFinal = localWillBeFinal();
    flipped = G.deck.shift();
    G.drawn = flipped; G.just.add(flipped.key); render(); Sound.sfxFlip(); await sleep(330);
    if (tk !== G.token) return;
    G.drawn = null;
    if (flipped.bonus) {
      const b = flipped; flipped = null;
      G.just.add(b.key); G.players[seat].eaten.push(b); G.lastTaker = seat;
      fxShout(b.bonus === 2 ? '보너스 쌍피!' : '보너스 3피!', 'gold'); Sound.sfxEat(); render(); await sleep(460);
      if (tk !== G.token) return;
      continue;
    }
    break;
  }
  if (!flipped) { if (pending && tk === G.token) await doTake(seat, pending.cards); return; }
  const pendKeys = pending ? pending.cards.map(c => c.key) : [];
  const baseFloor = G.floor.filter(c => !pendKeys.includes(c.key));
  const fm = baseFloor.filter(c => !c.bonus && c.month === flipped.month);
  G.floor.push(flipped); G.just.add(flipped.key);
  /* 정식 맞고 룰(engine.js와 동일): 쪽 · 뻑 · 따닥
     쪽 = 바닥에 같은 월 0장(짝 없음) + 손패 1장 + 뒤집기 같은 월 1장 (2장 수거 + 상대 피 1장 · 마지막 턴 예외)
     손패로 바닥 패를 맞춘 뒤 뒤집기로 다른 바닥 패를 맞춘 경우(두 쌍 수거)는 쪽이 아니다. */
  const playedCard = playedKey ? (CARD_BY_KEY[playedKey] || null) : null;
  const isJjok = !pending && !!playedCard && playedCard.month === flipped.month;
  const isBeokkFromPair = !!(pending && pending.normal && !pending.fromDouble && pending.month === flipped.month);
  const isTtadak = !!(pending && pending.normal && pending.fromDouble && pending.month === flipped.month);
  if (isJjok) {
    render(); Sound.sfxSlap(); await sleep(360);
    if (tk !== G.token) return;
    await doTake(seat, [playedCard, flipped]);
    if (tk !== G.token) return;
    await jjokBonus(seat);
    return;
  }
  if (isBeokkFromPair) {
    pending.cards.forEach(c => G.just.add(c.key));
    G.beokkBy[flipped.month] = seat;
    render(); Sound.sfxSlap(); await sleep(360);
    if (tk !== G.token) return;
    await beokkPenalty(seat, flipped.month);
    return;
  }
  if (isTtadak) {
    render(); Sound.sfxSlap(); await sleep(360);
    if (tk !== G.token) return;
    await doTake(seat, [...pending.cards, flipped, ...fm]);
    if (tk !== G.token) return;
    await ttadakBonus(seat);
    return;
  }
  if (fm.length === 0) {
    render(); await sleep(140);
    if (pending && tk === G.token) {
      await doTake(seat, pending.cards);
      if (tk !== G.token) return;
      await tripleBeokkReward(seat, pending);
    }
    return;
  }
  render(); Sound.sfxSlap(); await sleep(360);
  if (tk !== G.token) return;
  if (fm.length === 1) {
    const keys = [...(pending ? pending.cards : []), flipped, fm[0]];
    await doTake(seat, keys);
    if (tk !== G.token) return;
    await tripleBeokkReward(seat, pending);
  } else if (fm.length === 2) {
    // 뻑: 대기하던 손패 짝도 수거되지 않고 바닥에 남는다
    if (pending) pending.cards.forEach(c => G.just.add(c.key));
    G.beokkBy[flipped.month] = seat;
    render();
    await beokkPenalty(seat, flipped.month);
  } else {
    const self = G.beokkBy[flipped.month] === seat;
    const keys = [...(pending ? pending.cards : []), flipped, ...fm];
    await doTake(seat, keys);
    if (tk !== G.token) return;
    delete G.beokkBy[flipped.month];
    if (self) await jappeok(seat); else await beokkEat(seat);
  }
}
/* 뻑 패 3장이 쌓인 월을 손패로 맞춰 4장을 먹은 경우(뻑 먹기/자뻑)의 피 이동 */
async function tripleBeokkReward(seat, pending) {
  if (!pending || !pending.triple) return;
  const month = pending.month;
  if (G.beokkBy[month] === undefined) return;
  const self = G.beokkBy[month] === seat;
  delete G.beokkBy[month];
  if (self) await jappeok(seat); else await beokkEat(seat);
}
async function beokkPenalty(seat, month, quiet = false) {
  ev('bbeok', { month, quiet });
  fxShout('뻑!', 'red'); Sound.sfxBeokk(); if (!quiet) Sound.speak('bbeok');
  render(); await sleep(420);
  const moved = givePiFrom(seat, others(seat));
  render(); await sleep(moved ? 260 : 120);
}
async function beokkEat(seat) {
  ev('bbeok_eat');
  fxShout('뻑 한꺼번에!', 'red'); Sound.sfxBeokk(); Sound.speak('bbeok'); await sleep(420);
  stealPiFor(seat, others(seat)); render(); await sleep(300);
}
async function jappeok(seat) {
  ev('jappeok');
  fxShout('자뻑!', 'red'); Sound.sfxBeokk(); Sound.speak('jappeok'); await sleep(420);
  givePiFrom(seat, others(seat)); render(); await sleep(300);
}
async function jjokBonus(seat) {
  if (G.turnIsFinal) { ev('jjok_skip_final'); return; }   // 마지막 턴 예외: 쪽 없음
  ev('jjok');
  fxShout('쪽!', 'blue'); Sound.sfxShout(); Sound.speak('jjok'); await sleep(380);
  stealPiFor(seat, others(seat)); Sound.sfxNaenwa(); render(); await sleep(300);
}
async function ttadakBonus(seat) {
  ev('ttadak');
  fxShout('따닥!', 'blue'); Sound.sfxShout(); Sound.speak('ttadak'); await sleep(380);
  stealPiFor(seat, others(seat)); Sound.sfxNaenwa(); render(); await sleep(300);
}
async function sseulBonus(seat) {
  ev('sseul');
  fxShout('쓸! 판쓸이', 'gold'); Sound.sfxShout(); Sound.speak('sseul'); await sleep(400);
  stealPiFor(seat, others(seat)); render(); await sleep(280);
}
function chooseFloor(seat, matches, ctx) {
  if (window.__autoChoice) return Promise.resolve(matches[0]);
  if (!G.players[seat].isHuman) {
    return Promise.resolve(comPickFloor(seat, matches));
  }
  return new Promise(res => {
    G._choiceResolve = res;
    const layer = $('#choiceLayer');
    layer.innerHTML = `<div class="choice-modal panel">
      <div class="modal-title">◆ 먹을 패를 골라주세요</div>
      <div class="choice-sub">바닥에 같은 월 패가 2장! 1장을 먹으면 나머지 1장은 바닥에 남아요.</div>
      <div class="choice-cards">${matches.map(c => `<button class="choice-card" data-act="choose" data-key="${c.key}"><div class="hcard t-${c.kind}">${cardSVG(c.key)}</div><span>${cardLabel(c)}</span></button>`).join('')}</div>
    </div>`;
    layer.classList.add('show');
  });
}
function declareShake(seat, month) {
  ev('shake', { month });
  G.mult[seat] = (G.mult[seat] || 1) * 2;
  G.shakeBy[seat] = (G.shakeBy[seat] || 0) + 1;
  G.shaken.add(seat + ':' + month);
  fxShout('흔들기!', 'blue'); Sound.sfxGo(); Sound.speak('heundeulgi');
  render();
}
/* 흔들기 확인 팝업: "N월 패 3장을 흔드시겠습니까? (×2배)" → 'shake' | 'no' */
function askShake(seat, month, key) {
  return new Promise(res => {
    const layer = $('#shakeLayer');
    G._shakeResolve = res;
    if (!layer) { res('no'); return; }
    const p = G.players[seat];
    const three = sortCards(p.hand.filter(c => c.month === month && !c.bombPass)).slice(0, 3);
    layer.innerHTML = `<div class="shake-modal panel">
      <div class="shake-title">🔀 ${month}월 패 3장을 흔드시겠습니까? <b>(×2배)</b></div>
      <div class="shake-cards">${three.map(c => `<div class="hcard t-${c.kind}">${cardSVG(c.key)}</div>`).join('')}</div>
      <div class="shake-sub">흔들기 ×2배! 3장을 상대에게 공개한 뒤, 누른 패 1장을 바닥에 냅니다.</div>
      <div class="shake-btns">
        <button class="shake-btn yes" data-act="shake-yes" data-month="${month}" data-key="${key}"><b>흔들기</b><small>×2배 · 3장 공개</small></button>
        <button class="shake-btn no" data-act="shake-no" data-month="${month}" data-key="${key}"><b>그냥 1장 내기</b><small>흔들기 없이 진행</small></button>
      </div>
    </div>`;
    layer.classList.add('show');
  });
}
/* 흔들기 선언 후 3장 공개 팝업(배너) */
async function revealShake(seat, month) {
  const layer = $('#shakeLayer'); if (!layer) return;
  const p = G.players[seat];
  const three = sortCards(p.hand.filter(c => c.month === month && !c.bombPass)).slice(0, 3);
  layer.innerHTML = `<div class="shake-modal panel reveal">
    <div class="shake-title">🔀 흔들기! ${month}월 3장 공개 <b>×2배</b></div>
    <div class="shake-cards">${three.map(c => `<div class="hcard t-${c.kind}">${cardSVG(c.key)}</div>`).join('')}</div>
    <div class="shake-sub">${p.name}의 ${month}월 패 3장을 공개합니다!</div>
  </div>`;
  layer.classList.add('show');
  await sleep(950);
  layer.classList.remove('show');
}

/* ---------------- 폭탄 (정식 룰) ---------------- */
async function doBomb(seat, month) {
  ev('bomb', { month });
  const tk = G.token;
  const p = G.players[seat];
  const three = p.hand.filter(c => c.month === month && !c.bombPass).slice(0, 3);
  const fourth = G.floor.find(c => c.month === month);
  if (three.length < 3 || !fourth) return false;
  // 1) 같은 월 3장을 한꺼번에 바닥에 내고, 바닥의 같은 월 1장과 함께 4장 모두 먹기
  p.hand = p.hand.filter(c => !three.includes(c));
  G.turnIsFinal = localWillBeFinal();
  G.floor.push(...three); three.forEach(c => G.just.add(c.key));
  render(); Sound.sfxSlap(); await sleep(260);
  if (tk !== G.token) return false;
  fxShout('💣 폭탄!', 'gold'); Sound.sfxBomb(); Sound.sfxPeong(); Sound.speak('poktan'); await sleep(560);
  if (tk !== G.token) return false;
  const before = jokboFlags(seat);
  G.floor = G.floor.filter(c => !three.includes(c) && c !== fourth);
  p.eaten.push(...three, fourth); three.concat(fourth).forEach(c => G.just.add(c.key));
  G.lastTaker = seat;
  if (!G.floor.length) G.lastTakeFinal = !!G.turnIsFinal;
  const gotK1 = three.concat(fourth).some(isKukjinCard);
  if (gotK1 && !p.isHuman) autoKukjin(seat);
  render(); Sound.sfxEat();
  if (gotK1 && p.isHuman) showKukjinPopup(seat);
  await sleep(220);
  await checkAnnounce(seat, before);
  if (tk !== G.token) return false;
  // 2) 보상: 상대 피 1장 뺏기 + 폭탄 배수 ×2
  const stolen = stealPiFor(seat, others(seat)); render(); await sleep(stolen ? 320 : 200);
  if (tk !== G.token) return false;
  G.mult[seat] = (G.mult[seat] || 1) * 2; G.bombBy[seat] = (G.bombBy[seat] || 0) + 1; render(); Sound.sfxGo(); await sleep(240);
  if (tk !== G.token) return false;
  // 3) 뒤집기 전용 폭탄 패 2장 지급 (3장 소비 + 바닥 1장 먹기 → 내 턴에 더미만 1장씩 뒤집기)
  const passes = [makeBombPassCard(seat), makeBombPassCard(seat)];
  p.hand.push(...passes); passes.forEach(c => G.just.add(c.key));
  fxShout('💣 폭탄패 2장!', 'blue');
  render(); await sleep(420);
  if (G.viewSeat === seat && p.isHuman) toast(`폭탄 성공! ×2배 · 피 1장 뺏기 · 💣 폭탄패 2장`);
  return true;
}

/* ---------------- 사람 입력 ---------------- */
function canHumanAct() { return !G.busy && !G.roundOver && G.players[G.turn] && G.players[G.turn].isHuman && G.turnStart && G.viewSeat === G.turn; }
async function humanPlay(key) {
  if (!canHumanAct()) return;
  const tk = G.token, seat = G.turn, p = G.players[seat];
  const card = p.hand.find(c => c.key === key); if (!card) return;
  // 1) 폭탄 조건(손패 같은 월 3장 + 바닥 같은 월 1장): 그 월 패 중 어느 것을 눌러도 자동 폭탄 발동
  if (!card.bombPass && findBombMonths(seat).includes(card.month)) {
    Sound.sfxClick();
    return humanBomb(card.month);
  }
  // 2) 흔들기 조건(손패 같은 월 3장 + 바닥 0장): 확인 팝업 → 흔들기 적용 또는 그냥 1장 내기
  if (!card.bombPass && findShakeMonths(seat).includes(card.month)) {
    Sound.sfxClick();
    G.busy = true; G.turnStart = false; render();
    const ans = await askShake(seat, card.month, card.key);
    if (tk !== G.token || G.roundOver) return;
    if (ans === 'shake') {
      declareShake(seat, card.month);
      await revealShake(seat, card.month);
      if (tk !== G.token) return;
    }
    // 완료 후 방금 누른 카드 1장을 그대로 내고 턴 진행 (busy는 이미 잠금 상태)
  } else {
    G.busy = true; G.turnStart = false; Sound.sfxClick();
  }
  if (card.bombPass) {
    // 폭탄 패: 바닥에 내지 않고 더미 1장만 뒤집어 바닥과 맞춘다
    if (G.deck.length === 0) { G.busy = false; G.turnStart = true; toast('더미가 비어 폭탄패를 뒤집을 수 없어요'); render(); return; }
    ev('bombpass', { seat });
    p.hand = p.hand.filter(c => c !== card); render();
    fxShout('💣 폭탄패 뒤집기!', 'blue');
    await sleep(320);
    if (tk !== G.token) return;
    await flipDeckCard(seat, {});
    if (tk !== G.token) return;
    await endTurn(seat);
    return;
  }
  if (card.bonus) {
    // 보너스 패: 바닥에 내지 않고 즉시 내 피로 → 상대 피 1장 가져오기 → 덱에서 1장 보충해 손패 장수 유지
    // 턴을 넘기지 않고 내 차례를 유지한다 (보충한 패가 다시 보너스 패여도 계속 낼 수 있고, 일반 패도 낼 수 있다).
    // 덱이 비어 보충할 패도 없고 내 손패도 0장이 된 극단적 경우에만 턴 종료/정산 흐름으로 넘긴다.
    p.hand = p.hand.filter(c => c !== card);
    G.players[seat].eaten.push(card); G.just.add(card.key);
    fxShout(card.bonus === 2 ? '보너스 쌍피!' : '보너스 3피!', 'gold'); Sound.sfxEat(); render(); await sleep(520);
    if (tk !== G.token) return;
    const stolen = stealPiFor(seat, others(seat)); if (stolen) Sound.sfxNaenwa(); render(); await sleep(stolen ? 320 : 160);
    if (tk !== G.token) return;
    if (G.deck.length > 0) { p.hand.push(G.deck.shift()); Sound.sfxFlip(); render(); await sleep(360); }
    if (tk !== G.token) return;
    G.turnIsFinal = localWillBeFinal();
    if (p.hand.length === 0 && G.deck.length === 0) { await endTurn(seat); return; }
    await beginTurn();   // 같은 좌석(G.turn === seat)의 턴을 이어서 진행
    return;
  }
  p.hand = p.hand.filter(c => c !== card); render();
  const ok = await resolvePlayedCard(seat, card, { fromHand: true });
  if (!ok || tk !== G.token) return;
  await endTurn(seat);
}
function humanShake(month) {
  if (!canHumanAct()) return;
  const seat = G.turn;
  if (!findShakeMonths(seat).includes(month)) return;
  declareShake(seat, month);
}
async function humanBomb(month) {
  if (!canHumanAct()) return;
  const tk = G.token, seat = G.turn;
  if (!findBombMonths(seat).includes(month)) return;
  G.busy = true; G.turnStart = false; render();
  const ok = await doBomb(seat, month);
  if (!ok || tk !== G.token) return;
  await endTurn(seat);
}

/* ---------------- 턴 종료 · 고/스톱 · 판 종료 ---------------- */
async function endTurn(seat) {
  const tk = G.token;
  G.turnStart = false;
  const P = G.players;
  const anyHand = P.some(p => p.hand.some(c => !c.bombPass));
  if (!anyHand && G.deck.length === 0) { await finishByExhaustion(); return; }
  if (P[seat] && !P[seat].isHuman) {
    const was = isKukjinPi(seat); autoKukjin(seat);
    if (was !== isKukjinPi(seat)) { render(); await sleep(120); if (tk !== G.token) return; }
  }
  const sc = currentScore(seat), thr = threshold();
  const last = G.lastGoScore[seat];
  if (sc >= thr && (last == null || sc > last)) {
    let act;
    if (P[seat].isHuman) {
      act = await askGoStop(seat, sc);
      if (tk !== G.token || act === 'reset') return;
    } else {
      await sleep(380 + Math.random() * 220);
      if (tk !== G.token) return;
      act = comGoStop(seat, sc, thr);
    }
    if (act === 'stop') {
      Sound.sfxStop(); if (P[seat].isHuman) Sound.speak('stop');
      await settleWin(seat, { via: 'stop' }); return;
    }
    G.goCount[seat]++; G.lastGoScore[seat] = sc;
    fxShout('고!', 'red'); Sound.sfxGo(); Sound.speak('go'); render(); await sleep(520);
    if (tk !== G.token) return;
  }
  G.turn = (G.turn + 1) % P.length;
  await beginTurn();
}
function askGoStop(seat, sc) {
  return new Promise(res => {
    G._goResolve = res;
    const b = scoreBreakdown(seat), p = G.players[seat];
    const go = applyGo(b.raw, G.goCount[seat] || 0);
    const nextGo = G.goCount[seat] + 1;
    const nextScore = applyGo(b.raw, nextGo).score * G.mult[seat] * G.roundMult;
    const stopScore = sc * G.mult[seat] * G.roundMult;
    const items = b.items.map(i => `<span class="go-chip">${i.name} <b>+${i.pts}</b></span>`).join('');
    const layer = $('#goLayer');
    layer.innerHTML = `<div class="go-modal panel">
      <div class="go-head">
        <div>
          <div class="go-name">${p.name} <span class="score-pop">${sc}점 났어요!</span></div>
          <div class="go-sub">지금 스톱하면 ${stopScore}점 정산 · 고를 부르면 판돈이 커져요!</div>
        </div>
      </div>
      <div class="go-score-row">${items}<span class="go-chip total">합계 <b>${b.raw}점${go.desc !== '고 없음' ? ' → ' + sc + '점' : ''}</b></span></div>
      <div class="go-btns">
        <button class="go-btn stop" data-act="gostop-stop"><span class="gb-ico">止</span><span><b>스톱!</b><small>${stopScore}점 지금 받기</small></span></button>
        <button class="go-btn go" data-act="gostop-go"><span class="gb-ico">高</span><span><b>고!</b><small>한 판 더 · 다음 스톱 ${nextScore}점</small></span></button>
      </div>
    </div>`;
    layer.classList.add('show');
  });
}
async function finishByExhaustion() {
  const tk = G.token;
  const P = G.players;
  // 판쓸이: 마지막까지 바닥에 패가 하나도 남지 않았으면 마지막에 바닥을 쓴 사람이 피 1장씩 뺏기
  if (G.floor.length === 0 && G.lastTaker != null && !G.lastTakeFinal) {   // 마지막 턴 예외: 쓸 없음
    const lastSeat = G.lastTaker;
    await sseulBonus(lastSeat);
    if (tk !== G.token) return;
  }
  const scores = P.map((_, i) => currentScore(i));
  const thr = threshold();
  let winner = -1;
  P.forEach((_, i) => { if (scores[i] >= thr && (winner < 0 || scores[i] > scores[winner] || (scores[i] === scores[winner] && (G.goCount[i] || 0) > (G.goCount[winner] || 0)))) winner = i; });
  if (winner < 0) { await nagari(); return; }
  await settleWin(winner, { via: 'exhaust' });
}

/* ---------------- 정산 ---------------- */
function computeSettlement(winner, opts = {}) {
  const P = G.players;
  const bd = scoreBreakdown(winner);
  const items = (opts.override && opts.override.items) ? opts.override.items.map(i => ({ ...i })) : bd.items.map(i => ({ ...i }));
  const raw = items.reduce((a, i) => a + i.pts, 0);
  const gc = G.goCount[winner] || 0;
  const go = applyGo(raw, gc);
  const multPlayer = (G.mult[winner] || 1) * (opts.extraMult || 1);
  const multRound = G.roundMult || 1;
  const finalScore = go.score * multPlayer * multRound;
  const unit = G.pointValue;
  const per = finalScore * unit;
  const losers = [];
  P.forEach((p, i) => {
    if (i === winner) return;
    const lb = scoreBreakdown(i);
    const flags = [];
    if (lb.gwangCount === 0) flags.push({ key: 'gwang', name: '광박', mult: 2, note: '광 0장' });
    if (lb.piSum <= 7) flags.push({ key: 'pi', name: '피박', mult: 2, note: '피 ' + lb.piSum + '장(7장 이하)' });
    if (lb.yeolCount >= 7) flags.push({ key: 'meong', name: '멍따', mult: 2, note: '열 ' + lb.yeolCount + '장' });
    if ((G.goCount[i] || 0) > 0) flags.push({ key: 'go', name: '고박', mult: 2, note: '고 ' + G.goCount[i] + '회' });
    const pm = flags.reduce((a, f) => a * f.mult, 1);
    losers.push({ seat: i, name: p.name, flags, mult: pm, share: per * pm, pay: per * pm, solo: false });
  });
  let soloSeat = -1;
  if (losers.some(l => l.flags.some(f => f.key === 'go'))) {
    const holder = losers.filter(l => l.flags.some(f => f.key === 'go')).sort((a, b) => (G.goCount[b.seat] || 0) - (G.goCount[a.seat] || 0))[0];
    const total = losers.reduce((a, l) => a + l.pay, 0);
    losers.forEach(l => { l.pay = (l.seat === holder.seat) ? total : 0; l.solo = (l.seat === holder.seat); });
    soloSeat = holder.seat;
  }
  const pot = losers.reduce((a, l) => a + l.pay, 0);
  return { winner, items, raw, gc, go, multPlayer, multRound, finalScore, unit, per, losers, pot, soloSeat, via: opts.via || 'stop' };
}
function settlementStamps(st) {
  const winner = st.winner;
  const loserHas = key => st.losers.some(l => l.flags.some(f => f.key === key));
  const shakeN = G.shakeBy[winner] || 0, bombN = G.bombBy[winner] || 0;
  const gc = G.goCount[winner] || 0;
  const goSub = gc <= 0 ? '' : (gc <= 2 ? '+' + gc + '점' : '×' + Math.pow(2, gc - 2) + '배');
  return [
    { key: 'go', label: '고', on: gc > 0, sub: goSub },
    { key: 'gobak', label: '고박', on: loserHas('go'), sub: '2배' },
    { key: 'gwang', label: '광박', on: loserHas('gwang'), sub: '2배' },
    { key: 'pi', label: '피박', on: loserHas('pi'), sub: '2배' },
    { key: 'meong', label: '멍따', on: loserHas('meong'), sub: '2배' },
    { key: 'shake', label: '흔들', on: shakeN > 0, sub: Math.pow(2, shakeN) + '배' },
    { key: 'bomb', label: '폭탄', on: bombN > 0, sub: Math.pow(2, bombN) + '배' },
    { key: 'nagari', label: '나가리', on: (st.multRound || 1) > 1, sub: (st.multRound || 1) + '배' }
  ];
}
function stampsHTML(list) {
  return list.map(x => `<div class="stamp ${x.on ? 'on' : ''}"><span class="st-circle">${x.label}</span><small>${x.on ? x.sub : '&nbsp;'}</small></div>`).join('');
}
async function settleWin(winner, opts = {}) {
  const tk = G.token;
  G.roundOver = true; G.busy = true; G.turnStart = false; G.drawn = null;
  G.players.forEach((p, i) => { if (!p.isHuman) autoKukjin(i); });
  const st = computeSettlement(winner, opts);
  G.lastSettlement = st;
  ev('settle', { winner, via: st.via, finalScore: st.finalScore, pot: st.pot, losers: st.losers.map(l => ({ seat: l.seat, pay: l.pay, mult: l.mult, flags: l.flags.map(f => f.key) })) });
  const P = G.players;
  P[winner].money += st.pot;
  st.losers.forEach(l => { P[l.seat].money -= l.pay; });
  P.forEach(p => { if (p.money < 0) { G.debtForgiven = (G.debtForgiven || 0) + (-p.money); p.money = 0; } });   // 0냥 바닥 처리
  render();
  const viaText = { stop: '스톱!', exhaust: '판 종료 승리', chongtong: '총통!' }[st.via] || '승리';
  fxShout(st.via === 'chongtong' ? '총통!' : '승리!', 'gold'); Sound.sfxWin();
  await sleep(700);
  if (tk !== G.token) return;
  const human = humanSeats()[0] ?? 0;
  const isWin = winner === human;
  const meLose = st.losers.find(l => l.seat === human);
  const mePay = isWin ? st.pot : (meLose ? meLose.pay : 0);
  const otherSeat = P.map((_, i) => i).find(i => i !== human);
  const other = P[otherSeat];
  const otherDelta = isWin ? -(st.losers.length ? st.losers[0].pay : 0) : st.pot;
  const K = (st.multPlayer || 1) * (st.multRound || 1);
  const itemsHTML = st.items.length ? st.items.map(it => `<span class="go-chip ${it.name === '고도리' || it.name === '광' ? 'goldc' : ''}">${it.name} <b>+${it.pts}</b></span>`).join('') : '<span class="go-chip">족보 없음 <b>0</b></span>';
  const calc = `총 <b>${st.finalScore}점</b> <span>(기본 ${st.raw}점${st.gc ? ' · ' + st.go.desc + ' → ' + st.go.score + '점' : ''}${K > 1 ? ' × ' + K + '배' : ''})</span> <em>× 점당 ${st.unit}냥</em>`;
  const meBroke = P[human].money <= 0;
  const comBroke = !!(other && other.money <= 0);
  st.meBroke = meBroke; st.comBroke = comBroke;
  const rem = freeChargeRemaining();
  const brokeHTML = meBroke ? `<div class="stl-broke">💸 오링! 판돈이 0냥이 되었어요</div>` : '';
  let mainBtn;
  if (meBroke) {
    if (rem > 0) mainBtn = `<button class="next-btn free" data-act="free-charge"><span class="nb-ico">⚡</span><span><b>무료 충전 (오늘 ${rem}/3회)</b><small>내 판돈 ${fmtN(G.startMoney)}냥으로 채우고 계속</small></span></button>`;
    else mainBtn = `<button class="next-btn free off" data-act="free-charge" disabled><span class="nb-ico">⚡</span><span><b>무료 충전 (오늘 0/3회)</b><small>오늘 무료 충전 모두 사용</small></span></button>`;
  } else {
    mainBtn = `<button class="next-btn" data-act="next-round"><span class="nb-ico">▶</span><span><b>다음 판</b><small>판돈 이어서 계속</small></span></button>`;
  }
  const comNote = (comBroke && !meBroke) ? `<div class="stl-broke-note">컴퓨터가 0냥이 되었어요. 다음 판을 시작하면 시작 판돈(${fmtN(G.startMoney)}냥)으로 자동 충전됩니다.</div>` : '';
  const exhaustedNote = (meBroke && rem <= 0) ? `<div class="stl-broke-note warn">오늘 무료 충전 3회를 모두 사용했습니다. 내일 다시 이용하거나 설정의 판돈 리셋으로 새 게임을 시작하세요.</div>` : '';
  const layer = $('#settleLayer');
  layer.innerHTML = `<div class="settle-modal panel ${isWin ? 'win' : 'lose'}">
    <div class="stl-result">${isWin ? '승' : '패'}</div>
    <div class="stl-sub">맞고 · ${G.round}판 · 점당 ${st.unit}냥 · <span class="stl-via">${viaText}</span></div>
    <div class="stl-stamps">${stampsHTML(settlementStamps(st))}</div>
    <div class="stl-chips">${itemsHTML}</div>
    <div class="stl-calc">${calc}</div>
    <div class="stl-amount ${isWin ? 'plus' : 'minus'}">${isWin ? '+' : '-'}${fmtN(mePay)}냥</div>
    <div class="stl-money">
      <span class="${isWin ? 'win' : ''}">${P[human].name} <b>${fmtN(P[human].money)}냥</b></span>
      <span class="${!isWin ? 'win' : ''}">${other.name} <b>${fmtN(other.money)}냥</b> <i>(${otherDelta >= 0 ? '+' : '-'}${fmtN(Math.abs(otherDelta))}냥)</i></span>
    </div>
    ${brokeHTML}
    <div class="stl-items"><span>되돌리기: <b>${G.items.undo}회</b></span><span>뒷패보기: <b>${G.items.peek}회</b></span></div>
    <div class="stl-btns">
      ${mainBtn}
      <button class="lobby-btn" data-act="to-lobby"><b>로비로</b></button>
    </div>
    ${comNote}${exhaustedNote}
  </div>`;
  layer.classList.add('show');
  G._settleResolve = null;
}
async function nagari() {
  ev('nagari');
  const tk = G.token;
  G.roundOver = true; G.busy = true; G.drawn = null;
  G.lastSettlement = { nagari: true, round: G.round };
  const nextMult = Math.min(16, (G.roundMult || 1) * 2);
  G.pendingMult = nextMult;
  render(); Sound.sfxNagari(); fxShout('나가리!', 'blue'); Sound.speak('sseul');
  await sleep(650);
  if (tk !== G.token) return;
  const layer = $('#settleLayer');
  const list = [
    { key: 'go', label: '고', on: false, sub: '' }, { key: 'gobak', label: '고박', on: false, sub: '' },
    { key: 'gwang', label: '광박', on: false, sub: '' }, { key: 'pi', label: '피박', on: false, sub: '' },
    { key: 'meong', label: '멍따', on: false, sub: '' }, { key: 'shake', label: '흔들', on: false, sub: '' },
    { key: 'bomb', label: '폭탄', on: false, sub: '' }, { key: 'nagari', label: '나가리', on: true, sub: nextMult + '배' }
  ];
  layer.innerHTML = `<div class="settle-modal panel draw">
    <div class="stl-result draw">무승부</div>
    <div class="stl-sub">${G.round}판 · 나가리 — 아무도 ${threshold()}점을 넘기지 못했어요</div>
    <div class="stl-stamps">${stampsHTML(list)}</div>
    <div class="stl-calc">다음 판은 판배수가 <b>×${nextMult}</b>로 올라가요 <span>(현재 ×${G.roundMult} → 다음 판 ×${nextMult})</span></div>
    <div class="stl-items"><span>되돌리기: <b>${G.items.undo}회</b></span><span>뒷패보기: <b>${G.items.peek}회</b></span></div>
    <div class="stl-btns">
      <button class="next-btn" data-act="next-round"><span class="nb-ico">▶</span><span><b>다음 판</b><small>×${nextMult} 판돈으로</small></span></button>
      <button class="lobby-btn" data-act="to-lobby"><b>로비로</b></button>
    </div>
  </div>`;
  layer.classList.add('show');
}
function nextRound() {
  hideLayer('#settleLayer');
  if (!G.players.length) return;
  G.round++;
  G.items.undo = Math.min(ITEM_MAX, G.items.undo + 1);
  G.items.peek = Math.min(ITEM_MAX, G.items.peek + 1);
  // COM이 0냥이면 다음 판 시작 시 시작 판돈으로 자동 충전
  G.players.forEach((p, i) => {
    if (!p.isHuman && p.money <= 0) { p.money = G.startMoney; G.injected += G.startMoney; toast(`${p.name} 판돈을 ${fmtN(G.startMoney)}냥으로 자동 충전했어요`); }
  });
  startRound();
}
function useFreeCharge() {
  hideLayer('#settleLayer');
  if (!G.players.length) return false;
  const human = humanSeats()[0] ?? 0;
  const st = freeChargeState();
  if (st.used >= FREE_CHARGE_MAX) { toast('오늘 무료 충전 3회를 모두 사용했습니다.'); return false; }
  if (!consumeFreeCharge()) return false;
  const P = G.players;
  P[human].money = G.startMoney; G.injected += G.startMoney;
  P.forEach((p, i) => { if (i !== human && p.money <= 0) { p.money = G.startMoney; G.injected += G.startMoney; } });
  G.round++;
  G.items.undo = Math.min(ITEM_MAX, G.items.undo + 1);
  G.items.peek = Math.min(ITEM_MAX, G.items.peek + 1);
  Sound.sfxClick();
  toast(`무료 충전! ${fmtN(G.startMoney)}냥으로 이어서 시작합니다 (오늘 ${freeChargeRemaining()}/3회 남음)`);
  startRound();
  return true;
}
function backToLobby() {
  cancelPending(); G.token++;
  G.online = false; G.pending = null;
  hideLayer('#settleLayer'); hideLayer('#peekLayer'); hideLayer('#eatenLayer'); hideLayer('#itemLayer'); hideLayer('#helpLayer');
  hideKukjinPopup();
  G.roundOver = true; G.busy = true;
  G.players = []; G.undoStack = [];
  renderLobby(); show('screen-lobby');
}

/* ---------------- 아이템: 되돌리기 · 뒷패보기 · 구매 · 한 판 3회 제한 ---------------- */
const ROUND_ITEM_MAX = 3;
function itemAllowed() { return G.allowItems !== false; }
function itemPrice() { return (G.pointValue || 50) * 3; }
function roundItemLeft(kind) { return Math.max(0, ROUND_ITEM_MAX - (((G.roundUsed || {})[kind]) || 0)); }
function openItemShop(focusKind) {
  const layer = $('#itemLayer'); if (!layer) return;
  const human = humanSeats()[0] ?? 0;
  const p = G.players[human];
  if (!p) { toast('게임을 시작한 뒤 구매할 수 있어요'); return; }
  if (!itemAllowed()) { toast('아이템 사용이 꺼져 있어요'); return; }
  const unit = itemPrice();
  const row = (kind, label, icon) => {
    const own = G.items[kind] || 0;
    const can1 = p.money >= unit, can3 = p.money >= unit * 3;
    const hl = focusKind === kind ? ' focus' : '';
    return `<div class="shop-row${hl}">
      <div class="shop-name"><i>${icon}</i> ${label} <span class="shop-own">보유 ${own}회</span></div>
      <div class="shop-btns">
        <button class="shop-btn ${can1 ? '' : 'off'}" data-act="buy-item" data-kind="${kind}" data-n="1" ${can1 ? '' : 'disabled'}>1회 구매 <b>${fmtN(unit)}냥</b></button>
        <button class="shop-btn ${can3 ? '' : 'off'}" data-act="buy-item" data-kind="${kind}" data-n="3" ${can3 ? '' : 'disabled'}>3회 구매 <b>${fmtN(unit * 3)}냥</b></button>
      </div>
      ${(!can1) ? `<div class="shop-lack">판돈이 부족해요 (1회 ${fmtN(unit)}냥 · 보유 ${fmtN(p.money)}냥)</div>` : (!can3 ? `<div class="shop-lack">3회 구매는 판돈이 부족해요 (3회 ${fmtN(unit * 3)}냥 · 보유 ${fmtN(p.money)}냥)</div>` : '')}
    </div>`;
  };
  layer.innerHTML = `<div class="item-modal panel">
    <div class="modal-head"><div class="modal-title">◆ 아이템 구매</div><button class="modal-close" data-act="close-item">✕</button></div>
    <div class="item-sub">1회 <b>${fmtN(unit)}냥</b> (점당 ${G.pointValue}냥 × 3배) · 내 판돈 <b>${fmtN(p.money)}냥</b></div>
    ${row('undo', '되돌리기', '⟲')}
    ${row('peek', '뒷패보기', '◈')}
    <div class="item-note">· 되돌리기·뒷패보기는 한 판에 각각 최대 3회까지 사용할 수 있어요.</div>
    <button class="close-btn" data-act="close-item">닫기</button>
  </div>`;
  layer.classList.add('show');
}
function closeItemShop() { hideLayer('#itemLayer'); }
function buyItem(kind, n) {
  if (!itemAllowed()) { toast('아이템 사용이 꺼져 있어요'); return false; }
  const human = humanSeats()[0] ?? 0;
  const p = G.players[human]; if (!p) return false;
  n = Math.max(1, Math.min(3, n | 0));
  const cost = itemPrice() * n;
  if (p.money < cost) { toast(`판돈이 부족해요! (필요 ${fmtN(cost)}냥 · 보유 ${fmtN(p.money)}냥)`); return false; }
  p.money -= cost;
  G.items[kind] = (G.items[kind] || 0) + n;
  Sound.sfxClick();
  toast(`${kind === 'undo' ? '되돌리기' : '뒷패보기'} ${n}회 구매! (-${fmtN(cost)}냥)`);
  G.just.clear();
  render();
  const lay = $('#itemLayer');
  if (lay && lay.classList.contains('show')) openItemShop(kind);
  return true;
}
function snapState() {
  const ser = cards => cards.map(c => c.key);
  return {
    round: G.round, roundMult: G.roundMult, pendingMult: G.pendingMult, turn: G.turn, viewSeat: G.viewSeat,
    floor: ser(G.floor), deck: ser(G.deck),
    players: G.players.map(p => ({ hand: ser(p.hand), eaten: ser(p.eaten) })),
    goCount: G.goCount.slice(), lastGoScore: G.lastGoScore.slice(), mult: G.mult.slice(),
    shaken: [...G.shaken], beokkBy: Object.assign({}, G.beokkBy), lastTaker: G.lastTaker,
    bombBy: Object.assign({}, G.bombBy), shakeBy: Object.assign({}, G.shakeBy),
    kukjinPi: (G.kukjinPi || []).slice(),
    floorSlots: JSON.parse(JSON.stringify(G.floorSlots || [])),
    handSlots: (G.handSlots || []).map(a => a ? a.slice() : null),
    lastSettlement: G.lastSettlement ? JSON.parse(JSON.stringify(G.lastSettlement)) : null
  };
}
function takeUndoSnapshot() {
  if (G.roundOver || !G.players.length) return;
  G.undoStack.push(snapState());
  if (G.undoStack.length > 30) G.undoStack.shift();
}
function restoreSnap(s) {
  const C = k => CARD_BY_KEY[k];
  G.round = s.round; G.roundMult = s.roundMult; G.pendingMult = s.pendingMult; G.turn = s.turn; G.viewSeat = s.viewSeat;
  G.floor = s.floor.map(C); G.deck = s.deck.map(C);
  G.players.forEach((p, i) => { p.hand = s.players[i].hand.map(C); p.eaten = s.players[i].eaten.map(C); });
  G.goCount = s.goCount.slice(); G.lastGoScore = s.lastGoScore.slice(); G.mult = s.mult.slice();
  G.shaken = new Set(s.shaken); G.beokkBy = Object.assign({}, s.beokkBy); G.lastTaker = s.lastTaker;
  G.bombBy = Object.assign({}, s.bombBy); G.shakeBy = Object.assign({}, s.shakeBy);
  if (Array.isArray(s.kukjinPi)) G.kukjinPi = s.kukjinPi.slice();
  if (Array.isArray(s.floorSlots)) G.floorSlots = JSON.parse(JSON.stringify(s.floorSlots));
  if (Array.isArray(s.handSlots)) G.handSlots = s.handSlots.map(a => a ? a.slice() : null);
  G.lastSettlement = s.lastSettlement; G.roundOver = false; G.busy = false; G.turnStart = true; G.drawn = null; G.just.clear();
  G.token++;
}
function useUndo() {
  if (!itemAllowed()) return false;
  if (!canHumanAct() || G.items.undo <= 0 || G.undoStack.length < 2) return false;
  if (roundItemLeft('undo') <= 0) { toast('이번 판 되돌리기는 3회까지 사용할 수 있어요'); return false; }
  G.undoStack.pop();
  const s = G.undoStack[G.undoStack.length - 1];
  restoreSnap(s);
  G.items.undo--;
  G.roundUsed.undo = (G.roundUsed.undo || 0) + 1;
  Sound.sfxClick();
  render();
  toast(`되돌리기! 직전 내 턴 시작 상태로 돌아왔어요 (이번 판 ${G.roundUsed.undo}/3)`);
  return true;
}
function usePeek() {
  if (!itemAllowed()) return false;
  if (G.items.peek <= 0 || G.roundOver || !G.deck.length) return false;
  if (roundItemLeft('peek') <= 0) { toast('이번 판 뒷패보기는 3회까지 사용할 수 있어요'); return false; }
  const c = G.deck[0];
  G.items.peek--;
  G.roundUsed.peek = (G.roundUsed.peek || 0) + 1;
  Sound.sfxFlip();
  render();
  const kindNm = c.kind === 'gwang' ? '광' : c.kind === 'yeol' ? '열' : c.kind === 'tti' ? (RIB_NAME[c.ribbon] || '띠') : (c.dbl ? '쌍피' : '피');
  const peekLabel = c.bonus ? cardLabel(c) : (c.month + '월 · ' + kindNm);
  const layer = $('#peekLayer');
  layer.innerHTML = `<div class="peek-modal panel">
    <div class="peek-title">◈ 뒷패보기 · 다음 더미 패</div>
    <div class="peek-card hcard t-${c.kind}">${cardSVG(c.key)}</div>
    <div class="peek-label">${peekLabel}</div>
    <div class="peek-note">남은 뒷패보기 <b>${G.items.peek}회</b> · 이번 판 ${G.roundUsed.peek}/3</div>
  </div>`;
  layer.classList.add('show');
  clearTimeout(usePeek._t);
  usePeek._t = setTimeout(() => { hideLayer('#peekLayer'); }, 2400);
  return true;
}

/* ---------------- COM AI ---------------- */
function cardIntrinsic(c) {
  if (c.kind === 'gwang') return 100;
  if (c.kind === 'yeol') return 34;
  if (c.kind === 'tti') return 28;
  return c.dbl ? 18 : 6;
}
function floorPickScore(seat, card) {
  const P = G.players[seat], st = scoreBreakdown(seat);
  let v = cardIntrinsic(card);
  if (card.kind === 'gwang') { if (st.gwangCount === 2) v += 120; else if (st.gwangCount === 1) v += 25; }
  if (card.kind === 'yeol' && [2, 4, 8].includes(card.month)) {
    const have = [2, 4, 8].filter(m => P.eaten.some(x => x.kind === 'yeol' && x.month === m));
    if (have.length >= 1 && !have.includes(card.month)) v += 60;
  }
  if (card.kind === 'tti') {
    const grp = card.ribbon === 'h' ? [1, 2, 3] : card.ribbon === 'c' ? [6, 9, 10] : card.ribbon === 'g' ? [4, 5, 7] : [];
    if (grp.length) { const have = grp.filter(m => P.eaten.some(x => x.kind === 'tti' && x.month === m)); if (have.length >= 1 && !have.includes(card.month)) v += 55; }
  }
  if (card.kind === 'pi' && st.piSum >= 8) v += 15;
  return v;
}
function comPickFloor(seat, cards) { return cards.slice().sort((a, b) => floorPickScore(seat, b) - floorPickScore(seat, a))[0]; }
function comChooseCard(seat) {
  const P = G.players[seat], hand = P.hand.filter(c => !c.bonus && !c.bombPass);
  const byMonth = {}; G.floor.forEach(c => (byMonth[c.month] = byMonth[c.month] || []).push(c));
  let best = null, bestV = -1e9;
  for (const c of hand) {
    const m = byMonth[c.month] || [];
    let v;
    if (m.length === 0) {
      v = 0 - cardIntrinsic(c) * 0.2;
      const cnt = hand.filter(x => x.month === c.month).length;
      if (cnt >= 2) v -= 12 + cnt * 2;
    }
    else if (m.length === 1) v = 42 + floorPickScore(seat, m[0]);
    else if (m.length === 2) v = 74 + Math.max(...m.map(x => floorPickScore(seat, x)));
    else v = 220;
    if (m.length === 0 && c.kind === 'gwang') v -= 8;
    v += Math.random() * 0.6;
    if (v > bestV) { bestV = v; best = c; }
  }
  return best || hand[0];
}
function comGoStop(seat, sc, thr) {
  const deckLeft = G.deck.length;
  const oppMax = Math.max(0, ...others(seat).map(i => currentScore(i)));
  if (deckLeft <= 3) return 'stop';
  if (sc >= thr * 3 + 2) return 'stop';
  if (sc >= thr + 5) return 'stop';
  if (sc >= thr * 2 && oppMax < sc - 1) return 'stop';
  if (sc >= thr + 3 && deckLeft <= 7 && oppMax <= sc - 2) return 'stop';
  if ((G.goCount[seat] || 0) >= 3) return 'stop';
  return 'go';
}
async function comTurn(seat) {
  const tk = G.token, P = G.players[seat];
  // 보너스 패가 있으면 먼저 낸다 (즉시 내 피 + 상대 피 1장 + 덱 1장 보충)
  const bonusCard = P.hand.find(c => c.bonus);
  if (bonusCard) {
    P.hand = P.hand.filter(c => c !== bonusCard);
    P.eaten.push(bonusCard); G.just.add(bonusCard.key);
    fxShout(bonusCard.bonus === 2 ? '보너스 쌍피!' : '보너스 3피!', 'gold'); Sound.sfxEat(); render(); await sleep(520);
    if (tk !== G.token) return;
    const stolen = stealPiFor(seat, others(seat)); if (stolen) Sound.sfxNaenwa(); render(); await sleep(stolen ? 320 : 160);
    if (tk !== G.token) return;
    if (G.deck.length > 0) { P.hand.push(G.deck.shift()); Sound.sfxFlip(); render(); await sleep(360); }
    if (tk !== G.token) return;
    G.turnIsFinal = localWillBeFinal();
    await endTurn(seat); return;
  }
  const bombs = findBombMonths(seat);
  if (bombs.length) {
    const ok = await doBomb(seat, bombs[0]);
    if (!ok || tk !== G.token) return;
    await endTurn(seat); return;
  }
  // 폭탄 패가 있으면 바닥에 내지 않고 더미 1장만 뒤집는다 (COM도 동일 룰)
  const bp = P.hand.find(c => c.bombPass);
  if (bp) {
    if (G.deck.length > 0) {
      ev('bombpass', { seat });
      P.hand = P.hand.filter(c => c !== bp); render();
      fxShout('💣 폭탄패 뒤집기!', 'blue');
      await sleep(420 + Math.random() * 160);
      if (tk !== G.token) return;
      await flipDeckCard(seat, {});
      if (tk !== G.token) return;
      await endTurn(seat); return;
    }
    P.hand = P.hand.filter(c => !c.bombPass); render();
  }
  const shakes = findShakeMonths(seat);
  if (shakes.length && G.deck.length >= 6 && Math.random() < 0.7) {
    declareShake(seat, shakes[0]);
    await revealShake(seat, shakes[0]);
    if (tk !== G.token) return;
  }
  const card = comChooseCard(seat);
  if (!card) { await endTurn(seat); return; }
  P.hand = P.hand.filter(c => c !== card);
  const ok = await resolvePlayedCard(seat, card, { fromHand: true });
  if (!ok || tk !== G.token) return;
  await endTurn(seat);
}

/* ---------------- 설정 ---------------- */
function updateSettingsUI() {
  const set = (sel, v) => { const el = $(sel); if (el) el.textContent = v; };
  const on = (sel, v) => { const el = $(sel); if (el) el.classList.toggle('on', !!v); };
  on('#tgSfx', Sound.on); on('#tgVoice', Sound.voiceOn);
  const f1 = $('#sfxFill'), k1 = $('#sfxKnob'); if (f1) f1.style.width = Math.round(Sound.vol * 100) + '%'; if (k1) k1.style.left = Math.round(Sound.vol * 100) + '%';
  set('#sfxVal', Math.round(Sound.vol * 100));
  const f2 = $('#voiceFill'), k2 = $('#voiceKnob'); if (f2) f2.style.width = Math.round(Sound.voiceVol * 100) + '%'; if (k2) k2.style.left = Math.round(Sound.voiceVol * 100) + '%';
  set('#voiceVal', Math.round(Sound.voiceVol * 100));
  const itemsOn = Lobby.itemsOn !== false;
  on('#lobbyItemsToggle', itemsOn); on('#tgItems', itemsOn);
  set('#lobbyItemsTxt', itemsOn ? '켜기' : '끄기'); set('#tgItemsTxt', itemsOn ? '켜기' : '끄기');
  const inGame = G.players.length > 0 && !$('#screen-lobby').classList.contains('active');
  const ante = inGame ? G.startMoney : Lobby.ante;
  const pt = antePoint(ante);
  const line = $('#setMoneyLine');
  if (line) line.innerHTML = inGame ? `현재 판돈 · ${G.players.map(p => p.name + ' <b>' + fmtN(p.money) + '냥</b>').join(' / ')}` : `시작 판돈 <b>${fmtN(ante)}냥</b> · 1점당 <b>${pt}냥</b>`;
  set('#rstMoneySmall', `모두 ${fmtN(ante)}냥으로 초기화 + 새 판`);
  set('#setItemPrice', `1회 ${fmtN(pt * 3)}냥 (점당 ${pt}냥 × 3배)`);
}
function openSettings() { updateSettingsUI(); if (window.Monetization) Monetization.refreshUI(); showLayer('#settingsLayer'); }
function closeSettings() { hideLayer('#settingsLayer'); }
function resetMoney() {
  closeSettings(); closeItemShop();
  if (!G.players.length) { toast('아직 게임이 시작되지 않았어요'); return; }
  G.players.forEach(p => { p.money = G.startMoney; });
  G.round = 1; G.roundMult = 1; G.pendingMult = null;
  G.items = { undo: ITEM_MAX, peek: ITEM_MAX }; G.undoStack = []; G.injected = 0; G.debtForgiven = 0;
  G.roundUsed = { undo: 0, peek: 0 };
  toast(`모든 플레이어 판돈을 ${fmtN(G.startMoney)}냥으로 초기화하고 새 판을 시작합니다`);
  startRound();
}
function resetGame() {
  closeSettings(); closeItemShop();
  if (!G.players.length) { toast('아직 게임이 시작되지 않았어요'); return; }
  G.pendingMult = null;
  toast('판돈은 그대로 두고 이번 판을 처음부터 다시 시작합니다');
  startRound();
}
function toggleItems() {
  Lobby.itemsOn = Lobby.itemsOn === false;
  Sound.sfxClick();
  const on = Lobby.itemsOn !== false;
  const inGame = G.players.length > 0 && !$('#screen-lobby').classList.contains('active');
  if (inGame) {
    G.allowItems = on;
    toast(on ? '아이템 사용: 켜기' : '아이템 사용: 끄기 · 정통 맞고로 진행합니다');
    render();
  } else {
    toast(on ? '아이템 사용: 켜기' : '아이템 사용: 끄기 · 정통 맞고로 진행합니다');
    renderLobby();
  }
  updateSettingsUI();
}

/* ---------------- 📖 규칙 · 도움말 (이미지 중심) ---------------- */
function helpCard(k, label) {
  const c = CARD_BY_KEY[k]; if (!c) return '';
  return `<div class="help-card"><div class="hcard t-${c.kind}">${cardSVG(k)}</div><span>${label || ''}</span></div>`;
}
function openHelp() {
  const layer = $('#helpLayer'); if (!layer) return;
  const cards = (arr) => arr.map(([k, l]) => helpCard(k, l)).join('');
  layer.innerHTML = `<div class="help-modal panel">
    <div class="modal-head"><div class="modal-title">📖 규칙 · 도움말</div><button class="modal-close" data-act="close-help">✕</button></div>
    <div class="help-body">
      <div class="help-left">
        <section class="help-sec">
          <h3><i>◆</i> 패 종류</h3>
          <div class="help-grid g4">
            <div class="help-grp"><div class="help-cards">${cards([['1:gwang', '1월'], ['3:gwang', '3월'], ['8:gwang', '8월'], ['11:gwang', '11월'], ['12:gwang', '12월']])}</div><b>광</b><small>1·3·8·11·12월 · 3장 3점 / 비광 포함 2점 / 4장 4점 / 5장 15점</small></div>
            <div class="help-grp"><div class="help-cards">${cards([['2:yeol', '2월'], ['5:yeol', '5월'], ['9:yeol', '9월']])}</div><b>열</b><small>5장부터 1점 · 9월 국화(국진)는 쌍피로 전환 가능</small></div>
            <div class="help-grp"><div class="help-cards">${cards([['1:tti:h', '홍단'], ['6:tti:c', '청단'], ['4:tti:g', '초단']])}</div><b>띠</b><small>5장부터 1점 · 홍단·청단·초단 각 3장 +3점</small></div>
            <div class="help-grp"><div class="help-cards">${cards([['1:pi:1', '피'], ['11:pi:2', '쌍피'], ['bonus:pi3:1', '보너스']])}</div><b>피 · 쌍피 · 보너스</b><small>10장부터 1점 · 11·12월 쌍피 2피 · 보너스 패(쌍피 2장·3피 1장) 포함</small></div>
          </div>
        </section>
        <section class="help-sec">
          <h3><i>✦</i> 주요 족보</h3>
          <div class="help-grid g4">
            <div class="help-grp gold"><div class="help-cards">${cards([['2:yeol', '2월'], ['4:yeol', '4월'], ['8:yeol', '8월']])}</div><b>고도리 +5점</b><small>2·4·8월 열 3장</small></div>
            <div class="help-grp red"><div class="help-cards">${cards([['1:tti:h', '1월'], ['2:tti:h', '2월'], ['3:tti:h', '3월']])}</div><b>홍단 +3점</b><small>1·2·3월 띠</small></div>
            <div class="help-grp blue"><div class="help-cards">${cards([['6:tti:c', '6월'], ['9:tti:c', '9월'], ['10:tti:c', '10월']])}</div><b>청단 +3점</b><small>6·9·10월 띠</small></div>
            <div class="help-grp green"><div class="help-cards">${cards([['4:tti:g', '4월'], ['5:tti:g', '5월'], ['7:tti:g', '7월']])}</div><b>초단 +3점</b><small>4·5·7월 띠</small></div>
          </div>
        </section>
      </div>
      <div class="help-right">
        <section class="help-sec">
          <h3><i>◆</i> 특수 규칙</h3>
          <div class="help-rules">
            <div class="help-rule kukjin"><div class="help-kuk-card">${cards([['9:yeol', '열끗'], ['12:pi:1', '쌍피']])}</div><div><b>9월 국진</b> — 열끗(1장) ↔ <em>쌍피(피 2장)</em> 전환. 내 턴에 먹은 패의 국진을 눌러 변경 · COM 자동</div></div>
            <div class="help-rule"><b>고 / 스톱</b> — <em>7점 이상</em>이면 고(한 판 더) 또는 스톱(정산)</div>
            <div class="help-rule"><b>피박 ×2</b> — 패자 피 <em>7장 이하</em></div>
            <div class="help-rule"><b>광박 ×2</b> — 패자 광 <em>0장</em> · <b>멍따 ×2</b> — 패자 열 <em>7장 이상</em></div>
            <div class="help-rule"><b>💣 폭탄</b> — 손패 같은 월 3장+바닥 1장이면 그 3장에 <em>💣 폭탄</em> 표시 · 내 턴에 그 월 <em>어느 패든 누르면 자동 발동</em> (4장 먹기 · <em>×2배 · 상대 피 1장</em> 뺏기 · <em>폭탄패 2장</em> 지급 — 내 턴에 눌러 바닥 없이 더미 1장만 뒤집기)</div>
            <div class="help-rule"><b>생존 점</b> — <i class="surv-dot inline yellow"></i>노란 점(미소모) · <i class="surv-dot inline gray"></i>회색 점(2장 이상 먹힘)</div>
            <div class="help-rule"><b>흔들기 · 뻑 · 총통</b> — 흔들기: 바닥에 없는 월 3장을 손에 들면 3장에 <em>흔들기</em> 표시 · 내 턴에 그 패를 누르면 <em>“N월 패 3장을 흔드시겠습니까?”</em> 팝업 → <em>흔들기 ×2배</em>(3장 공개 후 1장 내기) 또는 그냥 1장 내기 · 뻑: 같은 월 3장(내면 피 1장) · 총통 즉시 승리</div>
            <div class="help-rule"><b>쪽 · 따닥 · 뻑 · 쓸</b> — <em>쪽</em>: 바닥에 그 달 패가 없을 때 낸 패와 뒤집은 패가 같은 달이면 2장 먹고 <em>상대 피 1장</em> 뺏기 · <em>따닥</em>: 바닥 2장+손패+뒤집은 패가 같은 달이면 4장 먹고 <em>피 1장</em> · <em>뻑</em>: 바닥 1장에 손패를 맞춘 뒤 뒤집은 패도 같은 달이면 3장이 바닥에 남고 상대에게 <em>피 1장</em> · <em>쓸</em>: 바닥을 모두 비우면 <em>피 1장</em> · <em>마지막 턴</em>에는 쪽·쓸 없음</div>
            <div class="help-rule"><b>보너스 패</b> — 보너스 쌍피 2장(각 2피)·보너스 3피 1장(3피) · 내면 즉시 내 피 + 상대 <em>피 1장</em>(1피 우선) + 더미 맨 위에서 <em>1장 보충</em>(비공개) → <em>내 차례 유지</em>(보충한 패가 다시 보너스 패여도 계속 내 차례에 내기) · 뒤집으면 즉시 먹고 한 장 더 뒤집기</div>
            <div class="help-rule"><b>비상 경고</b> — 상대가 초단·홍단·청단·고도리를 <em>2장</em> 모으면 사이렌 경고 (내가 그 족보 패를 1장 이상 먹었으면 표시 안 함)</div>
            <div class="help-rule"><b>아이템</b> — 되돌리기·뒷패보기 한 판 각 <em>3회</em>까지 · 1회 구매 <em>점당 × 3배</em></div>
          </div>
        </section>
      </div>
    </div>
    <button class="close-btn" data-act="close-help">닫기</button>
  </div>`;
  layer.classList.add('show');
}

/* ---------------- 로비 (2인 실시간 맞고 전용 · multi.js 담당) ---------------- */
function renderLobby() {
  // 초간단 로비 렌더는 multi.js가 담당한다
  if (window.Multi && window.Multi.renderLobby) window.Multi.renderLobby();
  updateSettingsUI();
}

/* ---------------- 화면 전환 ---------------- */
function show(id) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  const el = $('#' + id); if (el) el.classList.add('active');
}

/* ---------------- 전역 위임 이벤트 ---------------- */
document.addEventListener('click', (e) => {
  const ONLINE = !!(window.Multi && Multi.isOnlineGame());
  if (e.target.closest('#peekLayer')) { hideLayer('#peekLayer'); return; }
  if (e.target.id === 'eatenLayer') { closeEaten(); return; }
  if (e.target.id === 'itemLayer') { closeItemShop(); return; }
  if (e.target.id === 'helpLayer') { hideLayer('#helpLayer'); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'play') {
    Sound.resume();
    if (ONLINE) Multi.play(el.dataset.key); else humanPlay(el.dataset.key);
  }
  else if (act === 'shake-yes' || act === 'shake-no') {
    Sound.sfxClick(); hideLayer('#shakeLayer');
    if (ONLINE) { Multi.answerShake(act === 'shake-yes' ? 'shake' : 'no'); return; }
    const r = G._shakeResolve; G._shakeResolve = null;
    if (r) r(act === 'shake-yes' ? 'shake' : 'no');
  }
  else if (act === 'choose') {
    const key = el.dataset.key; hideLayer('#choiceLayer');
    if (ONLINE) { Multi.choose(key); return; }
    const r = G._choiceResolve; G._choiceResolve = null; if (r) r(CARD_BY_KEY[key]);
    Sound.sfxClick();
  }
  else if (act === 'gostop-stop' || act === 'gostop-go') {
    hideLayer('#goLayer'); Sound.sfxClick();
    if (ONLINE) { Multi.gostop(act === 'gostop-stop' ? 'stop' : 'go'); return; }
    const r = G._goResolve; G._goResolve = null;
    if (r) r(act === 'gostop-stop' ? 'stop' : 'go');
  }
  else if (act === 'open-eaten') {
    const seat = +el.dataset.seat;
    const kEl = e.target.closest('[data-kukjin]');
    const P = G.players;
    if (ONLINE) {
      const myTurnNow = seat === G.viewSeat && G.turn === seat && !G.busy && !G.roundOver && G.turnStart;
      if (kEl && myTurnNow) { Sound.sfxClick(); Multi.setKukjin(!isKukjinPi(seat)); return; }
      Sound.sfxClick(); openEaten(seat); return;
    }
    if (kEl && P[seat] && P[seat].isHuman && G.turn === seat && !G.busy && !G.roundOver && G.turnStart) {
      Sound.sfxClick(); setKukjin(seat, !isKukjinPi(seat)); return;
    }
    Sound.sfxClick(); openEaten(seat);
  }
  else if (act === 'close-eaten') { Sound.sfxClick(); closeEaten(); }
  else if (act === 'kukjin-mode') {
    Sound.sfxClick();
    if (ONLINE) {
      Multi.setKukjin(el.dataset.pi === '1'); hideKukjinPopup();
      const l = $('#eatenLayer'); if (l && l.classList.contains('show')) openEaten(G.viewSeat);
      return;
    }
    const seat = humanSeats()[0] ?? 0;
    setKukjin(seat, el.dataset.pi === '1');
    hideKukjinPopup();
    if ($('#eatenLayer') && $('#eatenLayer').classList.contains('show')) openEaten(seat);
  }
  else if (act === 'item-undo') {
    if (ONLINE) { Sound.sfxClick(); Multi.denied('되돌리기'); return; }
    if (!itemAllowed()) return;
    if (G.items.undo <= 0) { Sound.sfxClick(); openItemShop('undo'); return; }
    useUndo();
  }
  else if (act === 'item-peek') {
    if (ONLINE) { Multi.peek(); return; }
    if (!itemAllowed()) return;
    if (G.items.peek <= 0) { Sound.sfxClick(); openItemShop('peek'); return; }
    usePeek();
  }
  else if (act === 'open-item-shop') { Sound.sfxClick(); if (ONLINE) { Multi.denied('아이템 구매'); return; } openItemShop(); }
  else if (act === 'close-item') { Sound.sfxClick(); closeItemShop(); }
  else if (act === 'buy-item') { buyItem(el.dataset.kind, +el.dataset.n); }
  else if (act === 'free-charge') { if (ONLINE) { Multi.freeCharge(); return; } useFreeCharge(); }
  else if (act === 'next-round') { Sound.sfxClick(); if (ONLINE) { Multi.nextRound(); return; } nextRound(); }
  else if (act === 'to-lobby' || act === 'exit-lobby') { Sound.sfxClick(); if (ONLINE) { Multi.leaveRoom(); return; } backToLobby(); }
  else if (act === 'open-settings') { Sound.sfxClick(); openSettings(); }
  else if (act === 'close-settings') { Sound.sfxClick(); closeSettings(); }
  else if (act === 'open-help') { Sound.sfxClick(); openHelp(); }
  else if (act === 'close-help') { Sound.sfxClick(); hideLayer('#helpLayer'); }
  else if (act === 'reset-money') { Sound.sfxClick(); if (ONLINE) { Multi.denied('판돈 리셋'); return; } resetMoney(); }
  else if (act === 'reset-game') { Sound.sfxClick(); if (ONLINE) { Multi.denied('게임 리셋'); return; } resetGame(); }
  else if (act === 'toggle-items') { if (ONLINE) { Multi.toggleItems(); return; } toggleItems(); }
  else if (act === 'toggle-sfx') { Sound.resume(); Sound.setOn(!Sound.on); Sound.sfxClick(); updateSettingsUI(); render(); }
  else if (act === 'toggle-voice') { Sound.resume(); Sound.setVoiceOn(!Sound.voiceOn); updateSettingsUI(); render(); }
  else if (act === 'toggle-sfx-set') { Sound.resume(); Sound.setOn(!Sound.on); Sound.sfxClick(); updateSettingsUI(); }
  else if (act === 'toggle-voice-set') { Sound.resume(); Sound.setVoiceOn(!Sound.voiceOn); if (Sound.voiceOn) Sound.speak('godori'); updateSettingsUI(); }
  else if (act === 'start-game') { Sound.resume(); Sound.sfxClick(); if (window.Multi) Multi.createRoom(); }
  else if (act === 'test-voice') { Sound.resume(); Sound.speak(el.dataset.v); }
});
/* 설정 슬라이더 (포인터 드래그) */
function bindSlider(el, onSet) {
  if (!el) return;
  let dragging = false;
  const apply = (ev) => {
    const r = el.getBoundingClientRect();
    const x = (ev.touches && ev.touches[0] ? ev.touches[0].clientX : ev.clientX);
    const v = Math.max(0, Math.min(1, (x - r.left) / r.width));
    onSet(v); updateSettingsUI();
  };
  el.addEventListener('pointerdown', ev => { dragging = true; try { el.setPointerCapture(ev.pointerId); } catch (e) { } apply(ev); ev.preventDefault(); });
  el.addEventListener('pointermove', ev => { if (dragging) { apply(ev); ev.preventDefault(); } });
  el.addEventListener('pointerup', () => { dragging = false; });
  el.addEventListener('pointercancel', () => { dragging = false; });
}
/* 핀치·더블탭 확대 및 스크롤 차단 보강 */
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', e => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('resize', () => { if (G.players.length && !$('#screen-lobby').classList.contains('active')) layoutGame(); });

/* ---------------- 초기화 ---------------- */
function initApp() {
  $$('#screen-lobby .hcard[data-card]').forEach(el => { el.classList.add('t-' + el.dataset.card.split(':')[1]); el.innerHTML = cardSVG(el.dataset.card); });
  $('#sfxSlider') && bindSlider($('#sfxSlider'), v => Sound.setVol(v));
  $('#voiceSlider') && bindSlider($('#voiceSlider'), v => Sound.setVoiceVol(v));
  updateSettingsUI();
  show('screen-lobby');
}
initApp();

/* 테스트/검증용 핸들 — 프로덕션 빌드에서는 절대 노출하지 않는다 (DEV_HANDLES=false 고정 · 콘솔에서 window.__G / window.__api 모두 undefined) */
const DEV_HANDLES = false;
if (DEV_HANDLES) {
window.__G = G;
window.__api = { G, DECK48, BONUS_CARDS, ANTE_PRESETS, ITEM_MAX, ROUND_ITEM_MAX, antePoint, askGoStop, flipDeckCard, comGoStop, comChooseCard, comPickFloor, findShakeMonths, findBombMonths, fixTripleFloor, chooseFloor, doTake, beokkPenalty, beokkEat, jappeok, jjokBonus, ttadakBonus, sseulBonus, CARD_BY_KEY, Lobby, startRound, beginTurn, endTurn, resolvePlayedCard, doBomb, declareShake, settleWin, finishByExhaustion, nagari, nextRound, backToLobby, scoreBreakdown, currentScore, applyGo, computeSettlement, settlementStamps, newGameFromLobby, resetMoney, resetGame, useUndo, usePeek, takeUndoSnapshot, render, renderLobby, show, cardSVG, backSVG, threshold, Sound, fxShout, fxThreat, clearThreatBadge, THREAT_INFO, layoutGame, setKukjin, autoKukjin, bestKukjinPi, isKukjinPi, hasKukjin, jokboProgress, kindCounts, freeChargeState, freeChargeRemaining, consumeFreeCharge, todayKey, useFreeCharge, itemPrice, itemAllowed, roundItemLeft, openItemShop, buyItem, openHelp, openEaten, toggleItems, syncFloorSlots, syncHandSlots, floorPrefOrder, humanPlay, humanShake, humanBomb, askShake, revealShake, showKukjinPopup, hideKukjinPopup, makeBombPassCard, isBombPass, monthEatenCount, survDotHTML, cardLabel, sortCards };
}
