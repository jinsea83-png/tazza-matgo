/* ============================================================
   타짜의 한판 (19+) — 2인 전용 · 어르신 초간단 웹 멀티플레이 클라이언트
   - 로비: 큰 이름 1칸(localStorage 자동 저장) · 큰 [🏠 새 방 만들기] · 큰 [입장하기]
   - 초대 링크(?room=XXXX): 로비를 거치지 않고 저장된 이름(없으면 '손님')으로 즉시 입장
   - 대기실: 큰 4자리 코드 · 아주 큰 [🔗 초대 링크 복사하기] · 손님 자동 준비 · 큰 [▶ 게임 시작]
   - 캐릭터·아바타 없음 · 2인 실시간 맞고 전용
   - 서버가 보내는 이벤트 배치(events + 스냅샷)를 1단계와 같은 애니메이션·사운드로 재생
   - 패 비공개: 서버가 자기 손패(myHand)만 내려줌 · 상대는 장수(oppHandCount)만
   ============================================================ */
(function () {
  'use strict';

  const SESSION_KEY = 'tajja_simple_session_v1';
  const NAME_KEY = 'tajja_simple_name_v1';
  const ML = { name: '', ante: 5000, itemsOn: true, code: '' };
  const O = {
    seat: 0, code: null, token: null, room: null, screen: 'lobby',
    queue: [], draining: false, pending: null, state: null,
    peekWaiters: {}, eatenSeat: 0, opponentConnected: true, reconnectTimer: null, _leaving: false,
    lastCopied: '', urlRoom: '', joinPending: null, _rejoinTries: 0, _autoJoinTried: false,
    joinError: ''
  };

  /* ---------------- 유틸 ---------------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
  function inviteUrl(code) { return location.origin + location.pathname + '?room=' + code; }
  function cardOf(k) {
    if (!k) return null;
    let c = CARD_BY_KEY[k];
    if (!c) {
      const bp = String(k).indexOf('bp:') === 0;
      c = { key: k, month: bp ? 99 : 0, kind: bp ? 'bombpass' : 'pi', bombPass: bp, piIdx: 0 };
      if (bp) CARD_BY_KEY[k] = c;
    }
    return c;
  }

  /* ---------------- 저장(이름 · 재접속) ---------------- */
  function loadName() { try { return String(localStorage.getItem(NAME_KEY) || ''); } catch (e) { return ''; } }
  function saveName(v) { try { localStorage.setItem(NAME_KEY, String(v == null ? '' : v)); } catch (e) { } }
  function saveSession() { try { localStorage.setItem(SESSION_KEY, JSON.stringify({ code: O.code, token: O.token })); } catch (e) { } }
  function loadSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) { return null; } }
  function clearSession() { try { localStorage.removeItem(SESSION_KEY); } catch (e) { } }

  /* ---------------- WebSocket ---------------- */
  let ws = null, wsReady = null;
  function wsUrl() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; }
  function ensureSocket() {
    if (ws && ws.readyState === 1) return Promise.resolve();
    if (wsReady) return wsReady;
    wsReady = new Promise((resolve, reject) => {
      let settled = false;
      let sock;
      try { sock = new WebSocket(wsUrl()); } catch (e) { wsReady = null; reject(e); return; }
      ws = sock;
      const to = setTimeout(() => { if (!settled) { settled = true; wsReady = null; try { sock.close(); } catch (e) { } reject(new Error('timeout')); } }, 8000);
      sock.onopen = () => { if (settled) return; settled = true; clearTimeout(to); resolve(); };
      sock.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } try { onMessage(m); } catch (err) { console.error('[multi] message error', err); } };
      sock.onclose = () => { clearTimeout(to); if (ws === sock) { ws = null; wsReady = null; } if (!settled) { settled = true; reject(new Error('closed')); } onSocketClose(sock); };
      sock.onerror = () => { };
    });
    wsReady.catch(() => { wsReady = null; });
    return wsReady;
  }
  function send(obj) {
    if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(obj)); return true; } catch (e) { } }
    ensureSocket().then(() => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); else toast('서버에 연결할 수 없어요'); }).catch(() => toast('서버에 연결할 수 없어요'));
    return false;
  }
  function onSocketClose(sock) {
    if (O._leaving) return;
    // 대기실·대국 중 연결이 끊기면 자동 재접속 (같은 token으로 자리 복구)
    if (O.code && O.token && O.screen !== 'lobby') {
      clearTimeout(O.reconnectTimer);
      O.reconnectTimer = setTimeout(() => {
        if (!O.code || !O.token || O.screen === 'lobby') return;
        ensureSocket().then(() => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'rejoin', code: O.code, token: O.token })); else onSocketClose(sock); }).catch(() => onSocketClose(sock));
      }, 1200);
    }
  }

  /* ---------------- 자동 입장 오버레이 ---------------- */
  function showAutoJoin(title, sub) {
    const ov = $('#sbAutoJoin'); if (!ov) return;
    const t = $('#sbAutoJoinTitle'), s = $('#sbAutoJoinSub');
    if (t) t.textContent = title || '방에 들어가는 중…';
    if (s) s.textContent = sub || '잠시만 기다려 주세요';
    ov.hidden = false;
  }
  function hideAutoJoin() { const ov = $('#sbAutoJoin'); if (ov) ov.hidden = true; }

  /* ---------------- 메시지 처리 ---------------- */
  function onMessage(m) {
    switch (m.type) {
      case 'roomInfo': {
        if (m.code && O.peekWaiters[m.code]) { const ws_ = O.peekWaiters[m.code]; delete O.peekWaiters[m.code]; ws_.forEach(fn => fn(m)); }
        break;
      }
      case 'room': {
        O.room = m.room; O.code = m.room.code; O.opponentConnected = true; ML.code = m.room.code;
        O.urlRoom = m.room.code;   // 재접속 실패 시 현재 방 기준으로만 새 입장을 시도
        O.joinPending = null; O.joinError = ''; hideAutoJoin();
        if (m.you && m.you.token) { O.token = m.you.token; O.seat = m.you.seat; saveSession(); }
        else if (m.you) { O.seat = m.you.seat; }
        O.screen = 'room';
        show('screen-room');
        renderRoom();
        break;
      }
      case 'update': {
        O.state = m.state; O.pending = m.pending;
        O.queue.push(m);
        if (O.screen !== 'game') O.screen = 'game';
        if (!O.draining) drain();
        break;
      }
      case 'peek': showPeekResult(m); break;
      case 'peer': {
        O.opponentConnected = !!m.connected;
        if (O.screen === 'room') { renderRoom(); }
        if (!m.connected && m.name) toast(m.name + ' 님의 연결이 끊겼어요 · 다시 연결을 기다리는 중…');
        else if (m.connected && m.name && O.screen === 'game') toast(m.name + ' 님이 다시 연결했어요');
        break;
      }
      case 'opponentLeft': {
        returnToLobby('multi', m.message || '상대방이 방을 나갔어요');
        break;
      }
      case 'rejoinFail': {
        O._rejoinTries = (O._rejoinTries || 0) + 1;
        if (O._rejoinTries <= 1) {
          // 서버 재시작 직후 등 일시적일 수 있어 한 번 더 시도
          setTimeout(() => { if (O.code && O.token && ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'rejoin', code: O.code, token: O.token })); }, 900);
        } else {
          O._rejoinTries = 0;
          clearSession(); O.code = null; O.token = null;
          // 초대 링크로 들어온 경우라면 저장된 이름(없으면 손님)으로 새 손님 입장을 한 번 시도
          if (O.urlRoom && O.urlRoom.length === 4 && !O._autoJoinTried) { attemptAutoJoin(O.urlRoom); }
          else returnToLobby('multi', '방이 종료되어 로비로 돌아왔어요');
        }
        break;
      }
      case 'error': {
        const wasInvite = O.joinPending && O.joinPending.mode === 'invite';
        if (O.joinPending) {
          O.joinError = m.message || '방에 들어갈 수 없어요';
          O.joinPending = null;
          hideAutoJoin();
          if (wasInvite && m.message) toast(m.message);
        } else if (m.message) {
          toast(m.message);
        }
        renderLobby();
        break;
      }
      default: break;
    }
  }

  /* ---------------- 로비 (2인 실시간 맞고 전용 초간단) ---------------- */
  function isMultiLobby() { return true; }
  function isOnlineGame() { return !!G.online && O.screen === 'game'; }
  function inOnlineContext() { return !!G.online || (O.screen === 'game'); }

  function renderLobby() {
    if (!$('#screen-lobby')) return;
    const nm = $('#mpName'); if (nm && document.activeElement !== nm) nm.value = ML.name;
    const ap = $('#mpAntePresets');
    if (ap) ap.innerHTML = ANTE_PRESETS.map(p => `<button class="ante-btn${p.money === ML.ante ? ' selected' : ''}" data-act="mp-ante" data-ante="${p.money}"><b>${fmtN(p.money)}<small>냥</small></b><span>점당 ${p.point}냥</span></button>`).join('');
    const asum = $('#mpAnteSummary');
    if (asum) asum.innerHTML = `시작 판돈 <b>${fmtN(ML.ante)}냥</b> · 1점당 <b>${antePoint(ML.ante)}냥</b> · 두 사람이 같은 판돈으로 시작해요`;
    const itemsOn = ML.itemsOn !== false;
    const tg = $('#mpItemsToggle'); if (tg) tg.classList.toggle('on', itemsOn);
    const itx = $('#mpItemsTxt'); if (itx) itx.textContent = itemsOn ? '켜기' : '끄기';
    const note = $('#mpInviteNote');
    if (note) {
      if (O.joinError) { note.className = 'sb-join-note warn'; note.textContent = O.joinError; }
      else { note.className = 'sb-join-note'; note.textContent = '초대 링크를 받았으면 링크만 누르면 바로 들어가요'; }
    }
  }
  function renderMultiLobby() { renderLobby(); }

  function createRoom() {
    Sound.resume(); Sound.sfxClick();
    O.joinError = '';
    send({ type: 'createRoom', name: ML.name, ante: ML.ante, allowItems: ML.itemsOn !== false });
  }

  function onJoinClick() {
    const cd = $('#mpCode'); const code = ((cd && cd.value) || '').replace(/\D/g, '').slice(0, 4);
    if (code.length !== 4) { toast('4자리 입장 코드를 입력해 주세요'); return; }
    Sound.resume(); Sound.sfxClick();
    O.joinError = ''; ML.code = code;
    O.joinPending = { code, mode: 'manual' };
    send({ type: 'joinRoom', code, name: ML.name });
  }

  function attemptAutoJoin(code) {
    O._autoJoinTried = true;
    ML.code = code; O.joinError = '';
    const cd = $('#mpCode'); if (cd) cd.value = code;
    O.joinPending = { code, mode: 'invite' };
    showAutoJoin('방에 들어가는 중…', '입장 코드 ' + code + ' · 잠시만 기다려 주세요');
    ensureSocket().then(() => {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'joinRoom', code, name: ML.name }));
      else { hideAutoJoin(); O.joinPending = null; toast('서버에 연결할 수 없어요'); }
    }).catch(() => { hideAutoJoin(); O.joinPending = null; toast('서버에 연결할 수 없어요'); });
  }
  function cancelAutoJoin() {
    Sound.sfxClick();
    O.joinPending = null; O._autoJoinTried = false; hideAutoJoin();
    try { if (ws) ws.close(); } catch (e) { }
    ws = null; wsReady = null;
    renderLobby();
  }

  /* ---------------- 대기실 ---------------- */
  function renderRoom() {
    const room = O.room; if (!room) return;
    const codeEl = $('#roomCode');
    if (codeEl) codeEl.innerHTML = String(room.code).split('').map(d => `<i>${esc(d)}</i>`).join('');
    const urlEl = $('#roomInviteUrl'); if (urlEl) urlEl.textContent = inviteUrl(room.code);
    const me = room.players.find(p => p.seat === O.seat) || room.players[0];
    const opp = room.players.find(p => p.seat !== me.seat);
    const isHost = me.seat === 0;
    const inv = document.querySelector('#screen-room .sb-invite');
    if (inv) inv.hidden = !isHost;   // 초대 링크 복사 버튼은 방장 화면 중심에 크게
    const playersEl = $('#roomPlayers');
    if (playersEl) {
      const card = (p, isMe) => `<div class="rp-card${isMe ? ' me' : ''}" data-rp-seat="${p.seat}">
          <div class="rp-name">${esc(p.name)} ${isMe ? '<span class="rp-badge me">나</span>' : ''}</div>
          <div class="rp-sub">${p.seat === 0 ? '<span class="rp-badge host">방장</span>' : '<span class="rp-badge guest">손님</span>'}${p.connected ? '' : ' <span class="rp-badge off">연결 끊김</span>'}</div>
        </div>`;
      const oppCard = opp ? card(opp, false) : `<div class="rp-card empty" id="roomOppEmpty">상대를 기다리는 중…<br>초대 링크를 복사해 보내 보세요</div>`;
      playersEl.innerHTML = card(me, true) + '<div class="rp-vs">VS</div>' + oppCard;
    }
    const metaEl = $('#roomMeta');
    if (metaEl) metaEl.innerHTML = `시작 판돈 <b>${fmtN(room.ante)}냥</b> · 1점당 <b>${fmtN(room.pointValue)}냥</b> · 아이템 <b>${room.allowItems ? '켜짐' : '꺼짐'}</b>`;

    const stEl = $('#roomStatus');
    let status = '', warn = false, big = false;
    if (!isHost) {
      if (opp && opp.connected) { status = '방장이 [▶ 게임 시작]을 누르면 바로 시작돼요'; big = true; }
      else { status = '방장의 연결이 끊겼어요 · 다시 연결을 기다리는 중…'; warn = true; }
    } else {
      if (!opp) status = '초대 링크를 복사해서 보내면 바로 시작할 수 있어요';
      else if (!opp.connected) { status = '손님의 연결이 끊겼어요 · 다시 들어오기를 기다리는 중…'; warn = true; }
      else status = '손님 입장 완료! [▶ 게임 시작]을 누르세요';
    }
    if (stEl) { stEl.textContent = status; stEl.className = 'room-status' + (big ? ' big' : '') + (warn ? ' warn' : ''); }

    const btns = $('#roomBtns');
    if (btns) {
      let h = '';
      if (isHost) {
        const canStart = !!(opp && opp.connected);
        h += `<button class="room-btn start" data-act="room-start" ${canStart ? '' : 'disabled'}>▶ 게임 시작</button>`;
      }
      h += `<button class="room-btn leave" data-act="room-leave">방 나가기</button>`;
      if (btns._sig !== h) { btns.innerHTML = h; btns._sig = h; }
    }
  }

  /* ---------------- 텍스트 복사 (원터치 초대 링크) ---------------- */
  async function copyText(text, okMsg) {
    O.lastCopied = text;
    window.__lastCopied = text;
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; } } catch (e) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
        document.body.appendChild(ta); ta.focus(); ta.select(); try { ta.setSelectionRange(0, text.length); } catch (e) { }
        ok = document.execCommand('copy'); document.body.removeChild(ta);
      } catch (e) { ok = false; }
    }
    toast(ok ? okMsg : '복사에 실패했어요 · 링크를 길게 눌러 복사해 주세요');
    return ok;
  }
  function flashCopyBtn(btn, text) {
    if (!btn) return;
    if (!btn.dataset.label) btn.dataset.label = btn.innerHTML;
    btn.innerHTML = text; btn.classList.add('done');
    setTimeout(() => { if (btn.dataset.label) { btn.innerHTML = btn.dataset.label; btn.classList.remove('done'); } }, 1600);
  }

  /* ---------------- 온라인 대국: 스냅샷 → G 반영 ---------------- */
  function applySnap(s) {
    if (!s) return;
    if (typeof s.mySeat === 'number' && s.mySeat >= 0 && s.mySeat <= 1) O.seat = s.mySeat;   // 재접속(resync)도 서버가 알려준 내 자리로
    const me = O.seat, opp = 1 - me;
    G.online = true; G.mode = 'matgo';
    G.round = s.round; G.roundMult = s.roundMult; G.pendingMult = s.pendingMult;
    G.pointValue = s.pointValue; G.startMoney = s.startMoney; G.allowItems = s.allowItems;
    G.turn = s.turn; G.turnStart = s.turnStart; G.roundOver = s.roundOver;
    G.floor = (s.floor || []).map(cardOf);
    G.deck = Array.from({ length: s.deckCount || 0 }, (_, i) => ({ key: 'deck:' + i, placeholder: true }));
    G.drawn = s.drawn ? cardOf(s.drawn) : null;
    G.players = [0, 1].map(i => ({
      seat: i, name: (s.names && s.names[i]) || (i === 0 ? '방장' : '손님'),
      money: (s.money && s.money[i]) || 0,
      isHuman: i === me, isCom: false, isOnline: i !== me,
      hand: i === me ? (s.myHand || []).map(cardOf) : Array.from({ length: s.oppHandCount || 0 }, (_, k) => ({ key: 'opp:' + k, placeholder: true })),
      eaten: ((s.eaten && s.eaten[i]) || []).map(cardOf)
    }));
    G.goCount = (s.goCount || [0, 0]).slice(); G.lastGoScore = (s.lastGoScore || [null, null]).slice(); G.mult = (s.mult || [1, 1]).slice();
    G.shaken = new Set(s.shaken || []); G.bombBy = Object.assign({}, s.bombBy || {}); G.shakeBy = Object.assign({}, s.shakeBy || {});
    G.kukjinPi = (s.kukjinPi || [false, false]).slice();
    G.items = { peek: s.peekLeft || 0 }; G.roundUsed = { peek: s.peekUsed || 0 };
    G.lastSettlement = s.settlement || null; G.nagari = !!s.nagari; G.onlineReady = (s.readyNext || [false, false]).slice();
    G.freeLeft = (s.freeLeft != null) ? s.freeLeft : null;
    G.viewSeat = me;
    G.just = new Set(s.just || []);
    G.busy = true;
  }
  function renderOnline() {
    G.online = true; G.mode = 'matgo';
    const scr = document.getElementById('screen-matgo');
    if (!scr || !scr.classList.contains('active')) show('screen-matgo');
    render();
  }

  /* ---------------- 이벤트 재생 (1단계와 같은 타이밍·사운드) ---------------- */
  const ANNOUNCE_ON = {
    godeuli: { text: '고도리!', voice: 'godori', kind: 'gold' },
    hong: { text: '홍단!', voice: 'hongdan', kind: 'red' },
    cheong: { text: '청단!', voice: 'cheongdan', kind: 'blue' },
    cho: { text: '초단!', voice: 'chodan', kind: 'red' }
  };
  async function handleEvent(ev) {
    switch (ev.t) {
      case 'deal':
        hideLayer('#settleLayer'); { const sl = $('#settleLayer'); if (sl) sl._sig = ''; }
        promptKey = 'none'; hideKukjinPopupOnline(); hideLayer('#choiceLayer'); hideLayer('#shakeLayer'); hideLayer('#goLayer');
        renderOnline(); break;
      case 'turn': renderOnline(); if (ev.seat === O.seat) Sound.sfxTurn(); break;
      case 'sync': renderOnline(); break;
      case 'slap': renderOnline(); Sound.sfxSlap(); await wait(350); break;
      case 'eat': renderOnline(); Sound.sfxEat(); await wait(170); break;
      case 'kukjinSet': renderOnline(); toast(ev.asPi ? '9월 국진 → 쌍피(피 2장)로 전환!' : '9월 국진 → 열끗(1장)으로 전환!'); await wait(40); break;
      case 'announce': { const a = ANNOUNCE_ON[ev.kind]; if (a) { fxShout(a.text, a.kind); Sound.sfxShout(); Sound.speak(a.voice); } await wait(520); break; }
      case 'flip': renderOnline(); Sound.sfxFlip(); await wait(330); break;
      case 'flipLand': renderOnline(); if (ev.slap) Sound.sfxSlap(); await wait(ev.slap ? 360 : 140); break;
      case 'bbeok': renderOnline(); fxShout('뻑!', 'red'); Sound.sfxBeokk(); if (!ev.quiet) Sound.speak('bbeok'); await wait(420); break;
      case 'piMove': renderOnline(); await wait(ev.ms || 260); break;
      case 'bbeokEat': renderOnline(); fxShout('뻑 한꺼번에!', 'red'); Sound.sfxBeokk(); Sound.speak('bbeok'); await wait(420); break;
      case 'jappeok': renderOnline(); fxShout('자뻑!', 'red'); Sound.sfxBeokk(); Sound.speak('jappeok'); await wait(420); break;
      case 'jjok': renderOnline(); fxShout('쪽!', 'blue'); Sound.sfxShout(); Sound.speak('jjok'); await wait(380); break;
      case 'ttadak': renderOnline(); fxShout('따닥!', 'blue'); Sound.sfxShout(); Sound.speak('ttadak'); await wait(380); break;
      case 'sseul': renderOnline(); fxShout('쓸! 판쓸이', 'gold'); Sound.sfxShout(); Sound.speak('sseul'); await wait(400); break;
      case 'bombPlay': renderOnline(); Sound.sfxSlap(); await wait(260); fxShout('💣 폭탄!', 'gold'); Sound.sfxBomb(); Sound.speak('poktan'); await wait(560); break;
      case 'bombEat': renderOnline(); Sound.sfxEat(); await wait(220); break;
      case 'bombMult': renderOnline(); Sound.sfxGo(); await wait(240); break;
      case 'bombPasses': renderOnline(); fxShout('💣 폭탄패 2장!', 'blue'); await wait(420); break;
      case 'shakeReveal': {
        renderOnline(); fxShout('흔들기!', 'blue'); Sound.sfxGo(); Sound.speak('heundeulgi'); await wait(300);
        await showShakeReveal(ev);
        break;
      }
      case 'bombpass': renderOnline(); fxShout('💣 폭탄패 뒤집기!', 'blue'); await wait(320); break;
      case 'go': renderOnline(); fxShout('고!', 'red'); Sound.sfxGo(); Sound.speak('go'); await wait(520); break;
      case 'chongtong': renderOnline(); fxShout('총통!', 'gold'); Sound.speak('chongtong'); Sound.sfxGo(); await wait(600); break;
      case 'win': renderOnline(); fxShout(ev.via === 'chongtong' ? '총통!' : '승리!', 'gold'); Sound.sfxWin(); await wait(700); break;
      case 'nagari': renderOnline(); Sound.sfxNagari(); fxShout('나가리!', 'blue'); Sound.speak('sseul'); await wait(650); break;
      case 'wait': await wait(ev.ms || 0); break;
      default: break;
    }
  }
  /* 애니메이션 대기: 테스트에서는 window.__MULTI_SPEED 로 배속 (기본 1 = 1단계와 같은 속도) */
  function wait(ms) { const sp = Math.max(0.02, Number(window.__MULTI_SPEED) || 1); return new Promise(r => setTimeout(r, Math.round(ms * sp))); }
  async function showShakeReveal(ev) {
    const layer = $('#shakeLayer'); if (!layer) return;
    const cards = (ev.cards || []).map(cardOf).filter(Boolean);
    const p = G.players[ev.seat];
    layer.innerHTML = `<div class="shake-modal panel reveal">
      <div class="shake-title">🔀 흔들기! ${ev.month}월 3장 공개 <b>×2배</b></div>
      <div class="shake-cards">${cards.map(c => `<div class="hcard t-${c.kind}">${cardSVG(c.key)}</div>`).join('')}</div>
      <div class="shake-sub">${esc(p ? p.name : '상대')}의 ${ev.month}월 패 3장을 공개합니다!</div>
    </div>`;
    layer.classList.add('show');
    await wait(950);
    layer.classList.remove('show');
  }

  async function drain() {
    if (O.draining) return;
    O.draining = true;
    try {
      while (O.queue.length) {
        const msg = O.queue.shift();
        O.state = msg.state; O.pending = msg.pending; G.pending = msg.pending;
        O.screen = 'game';
        G.busy = true;
        for (const ev of (msg.events || [])) {
          if (ev.snap) applySnap(ev.snap);
          await handleEvent(ev);
        }
        if (msg.state) applySnap(msg.state);
      }
    } catch (err) { console.error('[multi] drain error', err); }
    O.draining = false;
    onQueueIdle();
    if (O.queue.length) drain();
  }

  /* ---------------- 입력 대기 프롬프트 (선택·흔들기·고/스톱·국진) ---------------- */
  let promptKey = '', kukjinTimer = null;
  function hideKukjinPopupOnline() { clearTimeout(kukjinTimer); kukjinTimer = null; const l = document.getElementById('kukjinLayer'); if (l) l.classList.remove('show'); }
  function syncPrompts() {
    const p = G.pending;
    const mine = !!(p && p.seat === O.seat);
    if (G.roundOver || !mine) {
      hideLayer('#choiceLayer'); hideLayer('#shakeLayer'); hideLayer('#goLayer'); hideKukjinPopupOnline();
      promptKey = 'none';
      return;
    }
    const key = p.type === 'gostop' ? `gostop:${p.score}` : p.type === 'shake' ? `shake:${p.month}:${p.key}` : p.type === 'choose' ? `choose:${(p.matches || []).join(',')}` : p.type;
    if (p.type === 'play') {
      hideLayer('#choiceLayer'); hideLayer('#shakeLayer'); hideLayer('#goLayer'); hideKukjinPopupOnline();
      promptKey = key; return;
    }
    if (p.type === 'choose') {
      hideLayer('#shakeLayer'); hideLayer('#goLayer'); hideKukjinPopupOnline();
      if (promptKey !== key) showChoicePrompt(p);
    } else if (p.type === 'shake') {
      hideLayer('#choiceLayer'); hideLayer('#goLayer'); hideKukjinPopupOnline();
      if (promptKey !== key) showShakePrompt(p);
    } else if (p.type === 'gostop') {
      hideLayer('#choiceLayer'); hideLayer('#shakeLayer'); hideKukjinPopupOnline();
      if (promptKey !== key) showGostopPrompt(p);
    } else if (p.type === 'kukjin') {
      hideLayer('#choiceLayer'); hideLayer('#shakeLayer'); hideLayer('#goLayer');
      if (promptKey !== key) showKukjinPrompt(p);
    }
    promptKey = key;
  }

  function showChoicePrompt(p) {
    const layer = $('#choiceLayer'); if (!layer) return;
    const cards = (p.matches || []).map(cardOf).filter(Boolean);
    layer.innerHTML = `<div class="choice-modal panel">
      <div class="modal-title">◆ 먹을 패를 골라주세요</div>
      <div class="choice-sub">바닥에 같은 월 패가 2장! 1장을 먹으면 나머지 1장은 바닥에 남아요.</div>
      <div class="choice-cards">${cards.map(c => `<button class="choice-card" data-act="choose" data-key="${c.key}"><div class="hcard t-${c.kind}">${cardSVG(c.key)}</div><span>${cardLabel(c)}</span></button>`).join('')}</div>
    </div>`;
    layer.classList.add('show');
  }
  function showShakePrompt(p) {
    const layer = $('#shakeLayer'); if (!layer) return;
    const me = G.players[O.seat];
    const three = sortCards((me.hand || []).filter(c => c.month === p.month && !c.bombPass)).slice(0, 3);
    layer.innerHTML = `<div class="shake-modal panel">
      <div class="shake-title">🔀 ${p.month}월 패 3장을 흔드시겠습니까? <b>(×2배)</b></div>
      <div class="shake-cards">${three.map(c => `<div class="hcard t-${c.kind}">${cardSVG(c.key)}</div>`).join('')}</div>
      <div class="shake-sub">흔들기 ×2배! 3장을 상대에게 공개한 뒤, 누른 패 1장을 바닥에 냅니다.</div>
      <div class="shake-btns">
        <button class="shake-btn yes" data-act="shake-yes" data-month="${p.month}" data-key="${esc(p.key)}"><b>흔들기</b><small>×2배 · 3장 공개</small></button>
        <button class="shake-btn no" data-act="shake-no" data-month="${p.month}" data-key="${esc(p.key)}"><b>그냥 1장 내기</b><small>흔들기 없이 진행</small></button>
      </div>
    </div>`;
    layer.classList.add('show');
  }
  function showGostopPrompt(p) {
    const layer = $('#goLayer'); if (!layer) return;
    const seat = p.seat, pl = G.players[seat];
    const b = scoreBreakdown(seat);
    const go = applyGo(b.raw, G.goCount[seat] || 0);
    const sc = p.score;
    const nextGo = (G.goCount[seat] || 0) + 1;
    const multAll = (G.mult[seat] || 1) * (G.roundMult || 1);
    const nextScore = applyGo(b.raw, nextGo).score * multAll;
    const stopScore = sc * multAll;
    const items = b.items.map(i => `<span class="go-chip">${i.name} <b>+${i.pts}</b></span>`).join('');
    layer.innerHTML = `<div class="go-modal panel">
      <div class="go-head">
        <div>
          <div class="go-name">${esc(pl.name)} <span class="score-pop">${sc}점 났어요!</span></div>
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
  }
  function showKukjinPrompt(p) {
    const layer = document.getElementById('kukjinLayer'); if (!layer) return;
    const seat = p.seat; const asPi = isKukjinPi(seat);
    layer.innerHTML = `<div class="kukjin-box panel">
      <div class="kukjin-head"><div class="hcard kukjin-mini t-yeol">${cardSVG('9:yeol')}</div><div><div class="kukjin-title">9월 국화(국진)를 먹었어요!</div><div class="kukjin-sub">어떻게 쓸까요? 내 턴에 먹은 패의 국진을 눌러 언제든 바꿀 수 있어요</div></div></div>
      <div class="kukjin-btns">
        <button class="kukjin-btn yeol ${!asPi ? 'sel' : ''}" data-act="kukjin-mode" data-pi="0"><b>열끗(1장)으로 쓰기</b><small>열끗 1장으로 계산</small></button>
        <button class="kukjin-btn pi ${asPi ? 'sel' : ''}" data-act="kukjin-mode" data-pi="1"><b>쌍피(피 2장)로 쓰기</b><small>피 2장(쌍피)으로 계산</small></button>
      </div>
    </div>`;
    layer.classList.add('show');
    clearTimeout(kukjinTimer);
    kukjinTimer = setTimeout(() => {
      if (O.pending && O.pending.type === 'kukjin' && O.pending.seat === O.seat) { hideKukjinPopupOnline(); send({ type: 'action', action: { act: 'kukjin', asPi: false, auto: true } }); }
      else hideKukjinPopupOnline();
    }, 4500);
  }

  /* ---------------- 온라인 정산 화면 ---------------- */
  function showOnlineSettle() {
    const st = G.lastSettlement; const layer = $('#settleLayer'); if (!st || !layer) return;
    const me = O.seat, other = 1 - me;
    const readyMe = !!(G.onlineReady && G.onlineReady[me]), readyOpp = !!(G.onlineReady && G.onlineReady[other]);
    const myName = G.players[me].name, oppName = G.players[other].name;
    const rem = (G.freeLeft != null) ? G.freeLeft : freeChargeRemaining();
    const note = readyOpp && !readyMe ? '상대방이 재대결을 준비했어요!' : (readyMe && !readyOpp ? '상대방도 [재대결]을 누르면 다음 판이 시작돼요' : '&nbsp;');
    let html;
    if (st.nagari) {
      const nextMult = st.nextMult || G.pendingMult || 2;
      const list = [
        { key: 'go', label: '고', on: false, sub: '' }, { key: 'gobak', label: '고박', on: false, sub: '' },
        { key: 'gwang', label: '광박', on: false, sub: '' }, { key: 'pi', label: '피박', on: false, sub: '' },
        { key: 'meong', label: '멍따', on: false, sub: '' }, { key: 'shake', label: '흔들', on: false, sub: '' },
        { key: 'bomb', label: '폭탄', on: false, sub: '' }, { key: 'nagari', label: '나가리', on: true, sub: nextMult + '배' }
      ];
      const mainBtn = readyMe
        ? `<button class="next-btn done" data-act="next-round" disabled><span class="nb-ico">✔</span><span><b>재대결 준비 완료</b><small>상대방을 기다리는 중…</small></span></button>`
        : `<button class="next-btn" data-act="next-round"><span class="nb-ico">▶</span><span><b>재대결 (다음 판)</b><small>×${nextMult} 판돈으로 이어서</small></span></button>`;
      html = `<div class="settle-modal panel draw">
        <div class="stl-result draw">무승부</div>
        <div class="stl-sub">${st.round || G.round}판 · 나가리 — 아무도 ${threshold()}점을 넘기지 못했어요</div>
        <div class="stl-stamps">${stampsHTML(list)}</div>
        <div class="stl-calc">다음 판은 판배수가 <b>×${nextMult}</b>로 올라가요 <span>(현재 ×${st.multRound || 1} → 다음 판 ×${nextMult})</span></div>
        <div class="stl-money"><span>${esc(myName)} <b>${fmtN(G.players[me].money)}냥</b></span><span>${esc(oppName)} <b>${fmtN(G.players[other].money)}냥</b></span></div>
        <div class="stl-ready-note">${note}</div>
        <div class="stl-btns">${mainBtn}<button class="lobby-btn" data-act="to-lobby"><b>방 나가기</b></button></div>
      </div>`;
    } else {
      const isWin = st.winner === me;
      const meLose = st.losers.find(l => l.seat === me);
      const mePay = isWin ? st.pot : (meLose ? meLose.pay : 0);
      const otherLose = st.losers.find(l => l.seat === other);
      const otherDelta = isWin ? -(otherLose ? otherLose.pay : 0) : st.pot;
      const K = (st.multPlayer || 1) * (st.multRound || 1);
      const viaText = ({ stop: '스톱!', exhaust: '판 종료 승리', chongtong: '총통!' })[st.via] || '승리';
      const itemsHTML = (st.items && st.items.length) ? st.items.map(it => `<span class="go-chip${it.name === '고도리' || it.name === '광' ? ' goldc' : ''}">${it.name} <b>+${it.pts}</b></span>`).join('') : '<span class="go-chip">족보 없음 <b>0</b></span>';
      const calc = `총 <b>${st.finalScore}점</b> <span>(기본 ${st.raw}점${st.gc ? ' · ' + st.go.desc + ' → ' + st.go.score + '점' : ''}${K > 1 ? ' × ' + K + '배' : ''})</span> <em>× 점당 ${st.unit}냥</em>`;
      const meBroke = G.players[me].money <= 0;
      const oppBroke = G.players[other].money <= 0;
      const brokeHTML = meBroke ? `<div class="stl-broke">💸 오링! 판돈이 0냥이 되었어요</div>` : '';
      let mainBtn;
      if (readyMe) {
        mainBtn = `<button class="next-btn done" data-act="next-round" disabled><span class="nb-ico">✔</span><span><b>재대결 준비 완료</b><small>상대방을 기다리는 중…</small></span></button>`;
      } else if (meBroke && rem > 0) {
        mainBtn = `<button class="next-btn free" data-act="free-charge"><span class="nb-ico">⚡</span><span><b>무료 충전 (오늘 ${rem}/3회)</b><small>내 판돈 ${fmtN(G.startMoney)}냥으로 채우고 재대결</small></span></button>`;
      } else {
        mainBtn = `<button class="next-btn" data-act="next-round"><span class="nb-ico">▶</span><span><b>재대결 (다음 판)</b><small>${meBroke ? '오늘 무료 충전 소진 · 0냥으로 계속' : '판돈 이어서 계속'}</small></span></button>`;
      }
      const oppBrokeNote = (oppBroke && !meBroke) ? `<div class="stl-broke-note">상대방이 0냥이 되었어요. 상대가 무료 충전하거나 재대결을 누르면 시작됩니다.</div>` : '';
      html = `<div class="settle-modal panel ${isWin ? 'win' : 'lose'}">
        <div class="stl-result">${isWin ? '승' : '패'}</div>
        <div class="stl-sub">맞고 · ${st.round || G.round}판 · 점당 ${st.unit}냥 · <span class="stl-via">${viaText}</span></div>
        <div class="stl-stamps">${stampsHTML(settlementStamps(st))}</div>
        <div class="stl-chips">${itemsHTML}</div>
        <div class="stl-calc">${calc}</div>
        <div class="stl-amount ${isWin ? 'plus' : 'minus'}">${isWin ? '+' : '-'}${fmtN(mePay)}냥</div>
        <div class="stl-money">
          <span class="${isWin ? 'win' : ''}">${esc(myName)} <b>${fmtN(G.players[me].money)}냥</b></span>
          <span class="${!isWin ? 'win' : ''}">${esc(oppName)} <b>${fmtN(G.players[other].money)}냥</b> <i>(${otherDelta >= 0 ? '+' : '-'}${fmtN(Math.abs(otherDelta))}냥)</i></span>
        </div>
        ${brokeHTML}
        <div class="stl-ready-note">${note}</div>
        <div class="stl-btns">${mainBtn}<button class="lobby-btn" data-act="to-lobby"><b>방 나가기</b></button></div>
        ${oppBrokeNote}
      </div>`;
    }
    if (layer._sig !== html) { layer.innerHTML = html; layer._sig = html; }
    layer.classList.add('show');
  }

  function onQueueIdle() {
    if (O.screen !== 'game' || !G.players.length) return;
    const p = O.pending;
    G.pending = p;
    G.busy = !(p && p.seat === O.seat && p.type === 'play');
    if (G.roundOver) { hideLayer('#settleLayer'); }
    renderOnline();
    // 먹은 패 크게 보기 팝업이 열려 있으면 내용 갱신(국진 전환 등)
    const el = $('#eatenLayer');
    if (el && el.classList.contains('show')) { try { openEaten(O.eatenSeat != null ? O.eatenSeat : G.viewSeat); } catch (e) { } }
    syncPrompts();
    if (G.roundOver && G.lastSettlement) showOnlineSettle();
  }

  /* ---------------- 뒷패보기 결과 (본인에게만 서버가 보냄) ---------------- */
  function showPeekResult(m) {
    const c = cardOf(m.key); if (!c) return;
    G.items = { peek: m.left }; G.roundUsed = { peek: m.used };
    if (O.screen === 'game') renderOnline();
    Sound.sfxFlip();
    const kindNm = c.kind === 'gwang' ? '광' : c.kind === 'yeol' ? '열' : c.kind === 'tti' ? (RIB_NAME[c.ribbon] || '띠') : (c.dbl ? '쌍피' : '피');
    const layer = $('#peekLayer'); if (!layer) return;
    layer.innerHTML = `<div class="peek-modal panel">
      <div class="peek-title">◈ 뒷패보기 · 다음 더미 패</div>
      <div class="peek-card hcard t-${c.kind}">${cardSVG(c.key)}</div>
      <div class="peek-label">${c.month}월 · ${kindNm}</div>
      <div class="peek-note">남은 뒷패보기 <b>${m.left}회</b> · 이번 판 ${m.used}/3</div>
    </div>`;
    layer.classList.add('show');
    clearTimeout(showPeekResult._t);
    showPeekResult._t = setTimeout(() => hideLayer('#peekLayer'), 2400);
  }

  /* ---------------- 대국 액션 ---------------- */
  function act(action) { send({ type: 'action', action }); }
  function play(key) {
    const p = O.pending;
    if (O.draining || !p || p.seat !== O.seat || p.type !== 'play') return;
    const me = G.players[O.seat];
    if (!me || !me.hand.some(c => c.key === key)) return;
    Sound.resume(); Sound.sfxClick();
    G.busy = true; renderOnline();
    act({ act: 'play', key });
  }
  function answerShake(v) { Sound.sfxClick(); act({ act: 'shake', value: v === 'shake' ? 'shake' : 'no' }); }
  function choose(key) { Sound.sfxClick(); act({ act: 'choose', key }); }
  function gostop(v) {
    if (v === 'stop') { Sound.sfxStop(); Sound.speak('stop'); }
    act({ act: 'gostop', value: v === 'stop' ? 'stop' : 'go' });
  }
  function setKukjin(asPi) {
    Sound.sfxClick();
    const p = O.pending;
    if (!p || p.seat !== O.seat) { toast('내 차례에만 9월 국진을 바꿀 수 있어요'); return; }
    if (p.type === 'kukjin') hideKukjinPopupOnline();
    act({ act: 'kukjin', asPi: !!asPi });
  }
  function peek() {
    Sound.resume();
    if (!G.allowItems) { toast('이 방은 아이템 사용이 꺼져 있어요'); return; }
    if (G.roundOver) { toast('판이 끝났어요'); return; }
    if (!G.deck.length) { toast('더미가 비었어요'); return; }
    if (!(G.items && G.items.peek > 0)) { toast('이번 판 뒷패보기를 모두 사용했어요'); return; }
    Sound.sfxClick();
    act({ act: 'peek' });
  }
  function nextRound() {
    if (!G.roundOver) return;
    if (G.onlineReady && G.onlineReady[O.seat]) return;
    act({ act: 'nextRound' });
  }
  function freeCharge() {
    if (G.freeLeft != null) { if (G.freeLeft <= 0) { toast('오늘 무료 충전 3회를 모두 사용했습니다.'); return; } }
    else if (freeChargeRemaining() <= 0) { toast('오늘 무료 충전 3회를 모두 사용했습니다.'); return; }
    act({ act: 'freeCharge' });
  }
  function denied(what) {
    Sound.sfxClick();
    toast(what + '은(는) 온라인 대전에서 사용할 수 없어요');
  }
  function toggleItems() {
    Sound.sfxClick();
    toast('아이템 설정은 방을 만들 때 정할 수 있어요 (' + (G.allowItems ? '현재 켜짐' : '현재 꺼짐') + ')');
  }
  function leaveRoom() {
    O._leaving = true;
    try { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'leave' })); } catch (e) { }
    setTimeout(() => { O._leaving = false; }, 300);
    returnToLobby('multi');
  }
  function returnToLobby(mode, msg) {
    O.screen = 'lobby'; O.code = null; O.token = null; O.room = null; O.seat = 0; O.queue = []; O.pending = null; O.state = null;
    O._rejoinTries = 0; O._autoJoinTried = false; O.joinPending = null; O.joinError = '';
    O.urlRoom = '';
    ML.code = '';
    clearSession();
    hideAutoJoin();
    G.online = false; G.pending = null; G.players = []; G.roundOver = true; G.busy = true; G.lastSettlement = null;
    ['#settleLayer', '#choiceLayer', '#shakeLayer', '#goLayer', '#peekLayer', '#eatenLayer', '#itemLayer', '#helpLayer', '#settingsLayer'].forEach(s => hideLayer(s));
    hideKukjinPopupOnline();
    const sl = $('#settleLayer'); if (sl) sl._sig = '';
    const rb = $('#roomBtns'); if (rb) rb._sig = '';
    // 초대 링크(?room=XXXX) 주소가 남아 새로고침 때 다시 들어가지 않도록 정리
    if (location.search) { try { history.replaceState(null, '', location.pathname); } catch (e) { } }
    const cd = $('#mpCode'); if (cd) cd.value = '';
    if (msg) toast(msg);
    renderLobby();
    show('screen-lobby');
  }

  /* ---------------- 초기화 · URL(?room=) · 재접속 ---------------- */
  function tryRejoin(saved) {
    O.code = saved.code; O.token = saved.token; O._rejoinTries = 0;
    ensureSocket().then(() => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'rejoin', code: saved.code, token: saved.token })); })
      .catch(() => { clearSession(); O.code = null; O.token = null; if (O.urlRoom) attemptAutoJoin(O.urlRoom); });
  }

  function init() {
    const gear = document.querySelector('#screen-room [data-act="open-settings"]'); if (gear) gear.innerHTML = GEAR_SVG;

    // 저장된 이름 자동 채움
    ML.name = loadName();
    const nm = $('#mpName');
    if (nm) {
      nm.value = ML.name;
      const onName = () => { ML.name = nm.value; saveName(ML.name); };
      nm.addEventListener('input', onName);
      nm.addEventListener('change', onName);
      nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nm.blur(); const cd = $('#mpCode'); if (cd && cd.value.replace(/\D/g, '').length !== 4) cd.focus(); } });
    }
    const cd = $('#mpCode');
    if (cd) {
      cd.addEventListener('input', () => {
        const d = String(cd.value || '').replace(/\D/g, '').slice(0, 4);
        if (cd.value !== d) cd.value = d;
        ML.code = d;
        if (O.joinError) { O.joinError = ''; renderLobby(); }
      });
      cd.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onJoinClick(); } });
    }

    const params = new URLSearchParams(location.search);
    const urlRoom = String(params.get('room') || '').replace(/\D/g, '').slice(0, 4);
    const saved = loadSession();
    O.urlRoom = urlRoom.length === 4 ? urlRoom : '';

    renderLobby();

    if (O.urlRoom) {
      // 초대 링크 접속 → 로비를 거치지 않고 저장된 이름(없으면 '손님')으로 즉시 자동 입장
      ML.code = O.urlRoom;
      if (cd) cd.value = O.urlRoom;
      if (saved && saved.code === O.urlRoom && saved.token) { tryRejoin(saved); }
      else { attemptAutoJoin(O.urlRoom); }
    } else if (saved && saved.code && saved.token) {
      // 같은 주소로 새로고침 → 저장된 자리로 자동 복구
      tryRejoin(saved);
    }

    // multi.js 전용 클릭 액션 (app.js 위임과 별개)
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      const a = el.dataset.act;
      if (a === 'mp-ante') {
        if (el.disabled) return;
        ML.ante = +el.dataset.ante; Sound.sfxClick(); renderLobby();
      }
      else if (a === 'mp-toggle-items') {
        ML.itemsOn = ML.itemsOn === false; Sound.sfxClick(); renderLobby();
      }
      else if (a === 'room-create') { createRoom(); }
      else if (a === 'room-join') { onJoinClick(); }
      else if (a === 'room-start') { Sound.resume(); Sound.sfxClick(); send({ type: 'start' }); }
      else if (a === 'room-leave') { Sound.sfxClick(); leaveRoom(); }
      else if (a === 'copy-invite') {
        if (!O.room) return;
        const url = inviteUrl(O.room.code);
        copyText(url, '초대 링크가 복사됐어요! 상대방에게 보내 보세요').then(ok => { if (ok) flashCopyBtn(el, '✔ 복사됐어요!'); });
      }
      else if (a === 'copy-code') {
        if (!O.room) return;
        copyText(String(O.room.code), '입장 코드 ' + O.room.code + '가 복사됐어요!').then(ok => { if (ok) flashCopyBtn(el, '✔ 복사됐어요!'); });
      }
      else if (a === 'cancel-autojoin') { cancelAutoJoin(); }
      else if (a === 'open-eaten') { O.eatenSeat = +el.dataset.seat; }
      else if (a === 'to-lobby' || a === 'exit-lobby' || a === 'next-round' || a === 'free-charge') { /* app.js 위임에서 처리 */ }
    }, true);
  }

  window.Multi = {
    isMultiLobby, isOnlineGame, inOnlineContext, play, answerShake, choose, gostop, setKukjin, peek, nextRound, freeCharge, denied, toggleItems, leaveRoom, returnToLobby,
    createRoom, onJoinClick, attemptAutoJoin, cancelAutoJoin, renderLobby, renderMultiLobby, renderRoom, copyText, _showSettle: showOnlineSettle,
    _state: O, _ML: ML, _NAME_KEY: NAME_KEY
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
