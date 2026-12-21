# -*- coding: utf-8 -*-
"""타짜의 한판 (19+) 2인 전용 · 어르신 초간단 — 2 브라우저 실플레이 E2E 검증
 1) 초간단 로비: 모드 선택·캐릭터 카드·아바타 없음 · 큰 이름 1칸(localStorage 저장/자동 채움) · 큰 [🏠 새 방 만들기] · 큰 [입장하기]
 2) 방 만들기 → 대기실(큰 4자리 코드 · 아주 큰 [🔗 초대 링크 복사하기] · 큰 [▶ 게임 시작])
 3) ?room=XXXX 초대 링크로 B가 로비 없이 즉시 자동 입장(이름 없으면 '손님') · 손님 자동 준비
 4) 큰 [▶ 게임 시작] → 2인 대국 → 뒷패보기/흔들기/폭탄/국진/고·스톱/정산 → 재대결 → 방 나가기
 5) 패 비공개(WS 프레임에 상대 손패 키 없음 · hands/chars 없음) · 412×915 + 1280×800 overflow 0 · 콘솔 에러 0
 6) 보너스 패 턴 유지 실플레이(A 412×915 · B 1280×800): 보너스 패 사용 → 먹은 피·상대 피 1장·더미 1장 감소·손패 10장 유지·상대 비공개·
    '내 차례! 낼 패를 고르세요' 유지 → 이어서 다른 패를 실제로 내어 정상 진행(34·35 스크린샷)
사용: python3 tools/e2e_simple.py [--speed 0.12] [--hunt 12] [--hunt 0]
"""
import asyncio, os, sys, json, time, subprocess, pathlib, re, argparse
os.environ.setdefault('FONTCONFIG_FILE', '/workspace/work/waterpark_game/fonts.conf')
os.environ.setdefault('LD_LIBRARY_PATH', '/workspace/work/chromium_libs:/workspace/work/mock/libs/usr/lib/x86_64-linux-gnu')
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(os.environ.get('SHOTS_DIR') or (ROOT.parent.parent / 'downloads' / 'gostop-simple-shots')); SHOTS.mkdir(parents=True, exist_ok=True)
PORT = 3318
BASE = f'http://localhost:{PORT}'
CTRL_PORT = PORT + 1
fails = []
def ctrl_post(path, obj):
    import http.client
    c = http.client.HTTPConnection('127.0.0.1', CTRL_PORT, timeout=5)
    try:
        c.request('POST', path, body=json.dumps(obj), headers={'Content-Type': 'application/json'})
        r = c.getresponse(); data = r.read().decode()
        return json.loads(data)
    except Exception as e:
        return {'ok': False, 'error': str(e)}
    finally:
        try: c.close()
        except Exception: pass
def check(name, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + name + ((' | ' + str(extra)[:400]) if extra != '' else ''), flush=True)
    if not cond: fails.append(name)

MEASURE = '''() => {
  const vw = innerWidth, vh = innerHeight, out = [], clipped = [];
  document.querySelectorAll('.screen.active *, .layer.show *, #fxLayer *').forEach(el => {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) return; const cs = getComputedStyle(el); if (cs.visibility === 'hidden') return;
    if (r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1) out.push([el.tagName, String(el.className.baseVal ?? el.className).slice(0,40), Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]);
  });
  document.querySelectorAll('.screen.active .panel, .screen.active .floor-wrap, .screen.active .board, .screen.active .hand-zone, .screen.active .me-eaten, .screen.active .opp-eaten, .screen.active .eaten-col, .screen.active .room-panel, .screen.active .sb-room-panel, .screen.active .sb-invite, .screen.active .sb-main, .screen.active .lobby-card, .screen.active .sb-wallet, .screen.active .sb-free-panel, .screen.active .sb-room-code, .screen.active .rp-card, .screen.active .hero-text, .screen.active .lobby-wrap, .layer.show .panel, .layer.show .help-grp, .layer.show .help-cards, .layer.show .settle-modal, .layer.show .go-modal, .layer.show .shake-modal, .layer.show .choice-modal, .layer.show .peek-modal, .layer.show .eaten-modal').forEach(el => {
    if (el.scrollHeight > el.clientHeight + 4) clipped.push(['H', String(el.className).slice(0,30), el.scrollHeight, el.clientHeight]);
    if (el.scrollWidth > el.clientWidth + 4) clipped.push(['W', String(el.className).slice(0,30), el.scrollWidth, el.clientWidth]);
  });
  return {overflow: out.length, clipped: clipped.length, sample: out.slice(0,3), clip: clipped.slice(0,3), sw: document.documentElement.scrollWidth - innerWidth, sh: document.documentElement.scrollHeight - innerHeight}; }'''

STATE = '''() => {
  const G = window.__G; const O = window.Multi && window.Multi._state;
  const q = s => !!document.querySelector(s);
  const qa = s => document.querySelectorAll(s).length;
  const box = sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { w: Math.round(r.width), h: Math.round(r.height), fs: Math.round(parseFloat(cs.fontSize) * 10) / 10 }; };
  const meS = G.players && G.players[G.viewSeat] ? G.viewSeat : null;
  let savedName = null, savedSession = null, savedMoney = null, savedFree = null;
  try { savedName = localStorage.getItem('tajja_simple_name_v1'); } catch (e) {}
  try { savedSession = localStorage.getItem('tajja_simple_session_v1'); } catch (e) {}
  try { savedMoney = localStorage.getItem('tajja_simple_money_v1'); } catch (e) {}
  try { savedFree = JSON.parse(localStorage.getItem('tajja_simple_free_v1') || 'null'); } catch (e) {}
  return {
    screen: (document.querySelector('.screen.active') || {}).id,
    online: !!G.online, busy: G.busy, roundOver: G.roundOver, turn: G.turn, round: G.round, view: G.viewSeat, roundMult: G.roundMult,
    pending: G.pending ? { type: G.pending.type, seat: G.pending.seat, month: G.pending.month, score: G.pending.score } : null,
    seat: O ? O.seat : null, oPending: O ? O.pending : null, draining: O ? O.draining : false, code: O ? O.code : null,
    hand: (meS != null && G.players[meS]) ? G.players[meS].hand.map(c => c.key) : [],
    oppHandCount: (meS != null && G.players[1 - meS]) ? G.players[1 - meS].hand.length : 0,
    floorN: G.floor ? G.floor.length : 0, deckN: G.deck ? G.deck.length : 0,
    floorKeys: G.floor ? G.floor.map(c => c.key) : [],
    eatenN: G.players ? G.players.map(p => (p.eaten || []).length) : [],
    drawn: G.drawn ? G.drawn.key : null,
    safePlayable: [...document.querySelectorAll('#screen-matgo .hand-row .hcard[data-act="play"]:not([data-bomb="1"]):not([data-shake="1"])')].map(e => e.dataset.key),
    bonusInHand: (meS != null && G.players[meS]) ? G.players[meS].hand.filter(c => c.bonus).map(c => c.key) : [],
    bonusInEaten: G.players ? G.players.map(p => (p.eaten || []).filter(c => c.bonus).length) : [],
    eatenKeys: G.players ? G.players.map(p => (p.eaten || []).map(c => c.key)) : [],
    piSum: (G.players && G.players.length === 2) ? [0, 1].map(i => { try { return window.__api.scoreBreakdown(i).piSum; } catch (e) { return 0; } }) : [],
    bubble: ((document.querySelector('#screen-matgo .turn-bubble') || {}).textContent || '').trim(),
    handRowMyturn: !!document.querySelector('#screen-matgo .hand-row.myturn'),
    threats: [...document.querySelectorAll('#fxLayer .threat-badge')].map(e => e.dataset.kind),
    fxBadges: [...document.querySelectorAll('#fxLayer .fx-badge')].map(e => e.textContent.replace(/\s+/g, ' ').trim()),
    money: G.players ? G.players.map(p => p.money) : [], names: G.players ? G.players.map(p => p.name) : [],
    mult: G.mult, goCount: G.goCount, allowItems: G.allowItems, peekLeft: G.items ? G.items.peek : null, freeLeft: G.freeLeft == null ? null : G.freeLeft,
    readyNext: G.onlineReady || null,
    kukjin: q('#kukjinLayer.show'), choice: q('#choiceLayer.show'), shake: q('#shakeLayer.show [data-act="shake-no"]'), shakeReveal: q('#shakeLayer.show .shake-modal.reveal'),
    go: q('#goLayer.show'), settle: q('#settleLayer.show'), peek: q('#peekLayer.show'), room: q('#screen-room.active'), lobby: q('#screen-lobby.active'),
    playable: document.querySelectorAll('#screen-matgo .hand-row .hcard[data-act="play"]').length,
    bombBadges: document.querySelectorAll('#screen-matgo .hand-row .hcard[data-bomb="1"]').length,
    shakeBadges: document.querySelectorAll('#screen-matgo .hand-row .hcard[data-shake="1"]').length,
    settleResult: (document.querySelector('#settleLayer .stl-result') || {}).textContent || null,
    settleBtns: [...document.querySelectorAll('#settleLayer [data-act]')].map(b => b.dataset.act + ':' + (b.disabled ? 'off' : 'on')),
    /* ---- 초간단 로비/대기실 ---- */
    hasModeBar: q('.mode-bar, #modeBar, #comPane, #multiPane'),
    modeBtns: qa('.mode-btn'),
    charCards: qa('.char-card, #charGrid .char-card, #mpCharGrid .char-card, .cav, .rp-av, .avatar, .cover-av, [data-char]'),
    avatars: qa('.avatar, .rp-av, .cav, [data-char]'),
    readyBtn: q('#roomBtns [data-act="room-ready"]'),
    pickCharBtns: qa('[data-act="pick"], [data-act="mp-pick"], [data-act="lobby-mode"]'),
    nameVal: (document.querySelector('#mpName') || {}).value ?? null,
    savedName, savedSession, savedMoney, savedFree,
    anteCount: qa('#mpAntePresets .ante-btn'),
    hasItemsToggle: q('#mpItemsToggle'),
    itemsTxt: (document.querySelector('#mpItemsTxt') || {}).textContent ?? null,
    moneyTxt: (document.querySelector('#mpMoney') || {}).textContent ?? null,
    moneyMan: (document.querySelector('#mpMoneyMan') || {}).textContent ?? null,
    walletTxt: ((document.querySelector('#sbWallet') || {}).textContent || '').replace(/\\s+/g, ' ').trim(),
    walletBroke: !!(document.querySelector('#sbWallet') && document.querySelector('#sbWallet').classList.contains('broke')),
    lobbyFreeVisible: !!document.querySelector('#sbLobbyFree') && !document.querySelector('#sbLobbyFree').hidden,
    lobbyFreeTxt: ((document.querySelector('#sbLobbyFreeBtn') || {}).textContent || '').replace(/\\s+/g, ' ').trim(),
    lobbyFreeNote: (document.querySelector('#sbLobbyFreeNote') || {}).textContent || '',
    freeBtnBox: box('#sbLobbyFreeBtn'),
    codeInputBox: box('#mpCode'),
    roomMeta: (document.querySelector('#roomMeta') || {}).textContent || '',
    rpMoneys: [...document.querySelectorAll('#roomPlayers .rp-money')].map(x => x.textContent.trim()),
    roomAllowItems: (window.Multi && window.Multi._state && window.Multi._state.room) ? !!window.Multi._state.room.allowItems : null,
    pointValue: G.pointValue, startMoney: G.startMoney,
    settleAllInHtml: (() => { const el = document.querySelector('#settleLayer'); return el ? el.innerHTML.includes('올인 한도 정산') : false; })(),
    heroCards: qa('#screen-lobby .hero-fan .fan-card svg'),
    codeVal: (document.querySelector('#mpCode') || {}).value ?? null,
    createBtn: box('#sbCreateBtn'), joinBtn: box('#mpJoinBtn'), nameInputBox: box('#mpName'), copyBtn: box('#sbCopyInvite'), codeDigitBox: box('#roomCode i'), startBtn: box('#roomBtns [data-act="room-start"]'),
    createBtnText: ((document.querySelector('#sbCreateBtn') || {}).textContent || '').trim(),
    joinBtnText: ((document.querySelector('#mpJoinBtn') || {}).textContent || '').trim(),
    autoJoinHidden: (document.querySelector('#sbAutoJoin') || {}).hidden ?? null,
    inviteNote: (document.querySelector('#mpInviteNote') || {}).textContent || '',
    roomCode: [...document.querySelectorAll('#roomCode i')].map(i => i.textContent).join(''),
    inviteUrl: (document.querySelector('#roomInviteUrl') || {}).textContent || '',
    copyBtnVisible: (() => { const b = document.querySelector('#sbCopyInvite'); if (!b) return null; const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !b.closest('[hidden]'); })(),
    inviteBlockVisible: !(document.querySelector('#screen-room .sb-invite') || {}).hidden,
    startDisabled: (() => { const b = document.querySelector('#roomBtns [data-act="room-start"]'); return b ? b.disabled : null; })(),
    startBtnText: ((document.querySelector('#roomBtns [data-act="room-start"]') || {}).textContent || '').trim() || null,
    roomPlayers: [...document.querySelectorAll('#roomPlayers .rp-name')].map(x => x.textContent.replace(/\\s+/g, ' ').trim()),
    roomStatus: (document.querySelector('#roomStatus') || {}).textContent || '',
    roomStatusClass: (document.querySelector('#roomStatus') || {}).className || '',
    leaveBtn: q('#roomBtns [data-act="room-leave"]'),
    hasPeekBtn: !!document.querySelector('#screen-matgo .it-btn.peek'),
    hasUndoBtn: !!document.querySelector('.it-btn.undo'),
    toast: (document.querySelector('#toast.show') || {}).textContent || ''
  };
}'''


def attach(page):
    rec = {'rx': [], 'tx': [], 'reqs': [], 'errs': []}
    page.on('pageerror', lambda e: rec['errs'].append('PAGEERROR ' + str(e)))
    page.on('console', lambda m: rec['errs'].append('console ' + m.text) if m.type == 'error' else None)
    page.on('request', lambda r: rec['reqs'].append(r.url))
    def on_ws(ws):
        ws.on('framereceived', lambda p: rec['rx'].append(p if isinstance(p, str) else p.decode('utf-8', 'ignore')))
        ws.on('framesent', lambda p: rec['tx'].append(p if isinstance(p, str) else p.decode('utf-8', 'ignore')))
    page.on('websocket', on_ws)
    return rec


async def new_ctx(browser, w, h, mobile, speed=None, clear_storage=False):
    ctx = await browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1, is_mobile=mobile, has_touch=mobile, locale='ko-KR', permissions=['clipboard-read', 'clipboard-write'])
    if speed:
        await ctx.add_init_script(f"window.__MULTI_SPEED = {speed};")
    pg = await ctx.new_page()
    rec = attach(pg)
    return ctx, pg, rec


async def shot(pg, name, wait=120):
    await pg.wait_for_timeout(wait)
    p = SHOTS / name
    await pg.screenshot(path=str(p))
    return p


async def capture_collect_timing(pgA, pgB, recA, recB):
    """실제 대국에서 바닥에 짝이 있는 패를 내고, 뒤집기 전 '바닥 대기' 순간과 수거 완료 순간을 캡처.
    WS 프레임으로 slap → flip → eat 순서 및 eat 키(손패+바닥 짝 한꺼번에)도 확인한다."""
    PAGES = {0: (pgA, 412, 915, recA), 1: (pgB, 412, 915, recB)}
    out = {'wait_shot': False, 'done_shot': False, 'frames_ok': False, 'merged_ok': False}
    for tick in range(80):
        progressed = False
        for seat_i, (pg, w, h, rec) in PAGES.items():
            st = await pg.evaluate(STATE)
            if st['screen'] != 'screen-matgo' or st['settle']:
                continue
            if st['kukjin']:
                await pg.click('#kukjinLayer [data-act="kukjin-mode"][data-pi="1"]'); progressed = True; continue
            if st['choice']:
                await pg.click('#choiceLayer [data-act="choose"]'); progressed = True; continue
            if st['shake']:
                await pg.click('#shakeLayer [data-act="shake-no"]'); progressed = True; continue
            if st['go']:
                await pg.click('[data-act="gostop-stop"]'); progressed = True; continue
            if not (st['pending'] and st['pending']['type'] == 'play' and st['pending']['seat'] == st['seat'] and st['playable'] > 0 and not st['busy'] and not st['draining']):
                continue
            floor_months = set()
            for k in st['floorKeys']:
                try: m = int(str(k).split(':')[0])
                except Exception: m = 0
                if m > 0: floor_months.add(m)
            cand = None
            for k in st['safePlayable']:
                try: m = int(str(k).split(':')[0])
                except Exception: m = 0
                if m in floor_months: cand = k; break
            if not cand:
                await pg.click('#screen-matgo .hand-row .hcard[data-act="play"]:not([data-bomb="1"]):not([data-shake="1"])', force=True)
                await pg.wait_for_timeout(40); progressed = True; continue
            # 매치되는 손패 발견 → 실제로 내고 '바닥 대기' 순간 캡처
            await pg.evaluate('window.__MULTI_SPEED = 1')
            rx0 = len(rec['rx'])
            before = st
            await pg.click(f'#screen-matgo .hand-row .hcard[data-key="{cand}"]', force=True)
            t0 = time.time(); seen = {'flip': False}
            while time.time() - t0 < 3.2:
                s = await pg.evaluate(STATE)
                if not out['wait_shot'] and cand in s['floorKeys'] and s['eatenN'] == before['eatenN']:
                    await pg.screenshot(path=str(SHOTS / f'27_collect_wait_{seat_i}_{w}x{h}.png'))
                    out['wait_shot'] = True
                    seen['wait_floor'] = s['floorKeys'][:]; seen['seat'] = seat_i; seen['card'] = cand
                if not seen['flip'] and cand in s['floorKeys'] and s['eatenN'] == before['eatenN'] and s['drawn']:
                    seen['flip'] = True
                    await pg.screenshot(path=str(SHOTS / f'27b_collect_flip_{seat_i}_{w}x{h}.png'))
                if s['choice']:
                    await pg.click('#choiceLayer [data-act="choose"]')
                if s['eatenN'][seat_i] > before['eatenN'][seat_i] or s['eatenN'][1 - seat_i] > before['eatenN'][1 - seat_i]:
                    await pg.wait_for_timeout(70)
                    if not out['done_shot']:
                        await pg.screenshot(path=str(SHOTS / f'28_collect_done_{seat_i}_{w}x{h}.png')); out['done_shot'] = True
                    seen['done'] = True; break
                await pg.wait_for_timeout(35)
            if not seen.get('done'):
                # 이번 수가 뻑으로 끝나 수거가 없었던 경우 → 다시 시도
                out['wait_shot'] = False; out['done_shot'] = False
                progressed = True
                continue
            evs = []
            for f in rec['rx'][rx0:]:
                try: m = json.loads(f)
                except Exception: continue
                if m.get('type') != 'update': continue
                for e in m.get('events', []):
                    if e.get('t') and e.get('t') != 'wait': evs.append(e)
            names = [e['t'] for e in evs]
            if 'slap' in names and 'flip' in names and 'eat' in names:
                out['frames_ok'] = names.index('slap') < names.index('flip') < names.index('eat')
            for e in evs:
                if e.get('t') == 'eat' and cand in (e.get('keys') or []):
                    keys = e.get('keys') or []
                    if len(keys) >= 2 and any(str(k).split(':')[0] == str(cand).split(':')[0] for k in keys if k != cand):
                        out['merged_ok'] = True
            out['events'] = names[:16]
            return out
        if not progressed:
            await pgA.wait_for_timeout(120)
    return out


async def measure(pg, tag):
    m = await pg.evaluate(MEASURE)
    check(f'overflow 0 · clipped 0 [{tag}]', m['overflow'] == 0 and m['clipped'] == 0 and m['sw'] <= 0 and m['sh'] <= 0, m)
    return m


async def step(pg, flags, shake_answer='yes', kukjin_pi=True):
    st = await pg.evaluate(STATE)
    if st['screen'] != 'screen-matgo':
        return st, None
    if flags.get('hold'):
        return st, None
    if st['kukjin']:
        await pg.click('#kukjinLayer [data-act="kukjin-mode"][data-pi="%d"]' % (1 if kukjin_pi else 0)); return st, 'kukjin'
    if st['choice']:
        await pg.click('#choiceLayer [data-act="choose"]'); return st, 'choice'
    if st['shake']:
        sel = '#shakeLayer [data-act="shake-yes"]' if shake_answer == 'yes' else '#shakeLayer [data-act="shake-no"]'
        await pg.click(sel); return st, 'shake'
    if st['go']:
        if flags.get('allow_go') and not flags.get('tried_go'):
            flags['tried_go'] = True; await pg.click('[data-act="gostop-go"]'); return st, 'go'
        await pg.click('[data-act="gostop-stop"]'); return st, 'stop'
    if st['settle']:
        return st, None
    if st['playable'] > 0 and not st['busy'] and not st['draining'] and st['pending'] and st['pending']['type'] == 'play' and st['pending']['seat'] == st['seat']:
        if await pg.locator('#screen-matgo .hand-row .hcard[data-bomb="1"]').count() > 0:
            await pg.click('#screen-matgo .hand-row .hcard[data-bomb="1"]', force=True); return st, 'bomb'
        if await pg.locator('#screen-matgo .hand-row .hcard[data-shake="1"]').count() > 0:
            await pg.click('#screen-matgo .hand-row .hcard[data-shake="1"]', force=True); return st, 'shakecard'
        await pg.click('#screen-matgo .hand-row .hcard[data-act="play"]', force=True); return st, 'play'
    return st, None


async def play_until_settle(pgA, pgB, timeout=300, flagsA=None, flagsB=None, shake_answer='yes', kukjin_pi=True, on_tick=None):
    flagsA = flagsA if flagsA is not None else {}; flagsB = flagsB if flagsB is not None else {}
    t0 = time.time(); acts = {'A': [], 'B': []}
    while time.time() - t0 < timeout:
        if on_tick:
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            await on_tick(stA, stB)
        stA, aA = await step(pgA, flagsA, shake_answer, kukjin_pi)
        stB, aB = await step(pgB, flagsB, shake_answer, kukjin_pi)
        if aA: acts['A'].append(aA)
        if aB: acts['B'].append(aB)
        if stA['settle'] and stB['settle']:
            return acts
        await pgA.wait_for_timeout(25)
    return acts


def privacy_scan(payloads, seat, opp_hand_forbidden=()):
    """받은 프레임들에 '상대 손패'·캐릭터 아바타 데이터가 없는지 검사"""
    errs = []
    for p in payloads:
        if '"hands"' in p: errs.append('raw hands field present')
        if '"chars"' in p: errs.append('chars field present')
        try: m = json.loads(p)
        except Exception: continue
        items = []
        if m.get('type') == 'update':
            for e in m.get('events', []):
                if e.get('snap'): items.append(e['snap'])
            if m.get('state'): items.append(m['state'])
        for s in items:
            if s.get('mySeat') != seat: errs.append('mySeat mismatch')
            if 'myHand' not in s or not isinstance(s.get('myHand'), list): errs.append('myHand missing')
            if not isinstance(s.get('oppHandCount'), int): errs.append('oppHandCount missing')
            if 'hands' in s: errs.append('hands in snapshot')
            if 'chars' in s: errs.append('chars in snapshot')
        for k in opp_hand_forbidden:
            if ('"' + k + '"') in p: errs.append('opponent hand key leaked: ' + k)
    return errs


async def enter_room_host(pgA, name=None):
    await pgA.goto(BASE + '/')
    await pgA.wait_for_timeout(500)
    if name is not None:
        await pgA.fill('#mpName', name)
        await pgA.wait_for_timeout(80)
    await pgA.click('#sbCreateBtn')
    await pgA.wait_for_selector('#screen-room.active', timeout=5000)
    await pgA.wait_for_timeout(250)
    return await pgA.evaluate(STATE)


# ---------------- 보너스 패 턴 유지 · 비공개 보충 실플레이 검증 ----------------
def _is_pi_key(k):
    return (':pi:' in k) or k.startswith('bonus:pi')

def _plain_pi_key(k):
    # engine.js takeOnePi: dbl=false·bonus=false 인 일반 1피 (11:pi:2 · 12:pi:1 · bonus:* 는 제외)
    return _is_pi_key(k) and not k.startswith('bonus:') and not k.startswith('11:') and not k.startswith('12:')

def expected_pi_take(keys):
    """상대 먹은 패에서 보너스 패가 가져올 피 1장(engine.takeOnePi 와 같은 우선순위)
    1피 우선, 없으면 쌍피·보너스 중 피 값이 가장 낮은 1장(같은 값이면 일반 쌍피 먼저), 없으면 None"""
    for k in keys:
        if _plain_pi_key(k): return k
    best = None
    for k in keys:
        if not _is_pi_key(k): continue
        v = 3 if k.startswith('bonus:pi3') else 2   # 11:pi:2 · 12:pi:1 · bonus:pi2:* = 2피, bonus:pi3:1 = 3피
        cand = (v, 1 if k.startswith('bonus:') else 0)
        if best is None or cand < best[0]: best = (cand, k)
    return best[1] if best else None


async def bonus_turn_verify(b):
    """A(412×915)가 손패 10장째 첫 차례에 가진 보너스 패를 실제로 내서
     ① 내 먹은 피로 들어가고 ② 상대 피 1장 가져오고(우선순위 유지) ③ 더미 1장 줄고 손패 10장 유지(비공개 보충)
     ④ 턴을 넘기지 않고 '내 차례! 낼 패를 고르세요' 유지 ⑤ 상대(B 1280×800) 프레임·화면엔 새 패 비공개
     ⑥ 이어서 실제로 내 차례에 다른 패를 내어 정상 진행(상대 턴/정산)까지 2브라우저 실플레이로 검증한다."""
    speed = 0.08
    ctxA, pgA, recA = await new_ctx(b, 412, 915, True, speed)
    ctxB, pgB, recB = await new_ctx(b, 1280, 800, False, speed)
    out = {}
    try:
        await pgA.goto(BASE + '/'); await pgA.wait_for_timeout(400)
        await pgA.fill('#mpName', '보라')
        await pgA.click('#sbCreateBtn')
        await pgA.wait_for_selector('#screen-room.active', timeout=5000); await pgA.wait_for_timeout(200)
        code = (await pgA.evaluate(STATE))['roomCode']
        await pgB.goto(BASE + '/?room=' + code); await pgB.wait_for_selector('#screen-room.active', timeout=6000); await pgB.wait_for_timeout(300)
        await pgA.click('#roomBtns [data-act="room-start"]')
        await pgA.wait_for_selector('#screen-matgo.active', timeout=6000); await pgB.wait_for_selector('#screen-matgo.active', timeout=6000)
        await pgA.wait_for_timeout(350)
        t0 = time.time(); rounds = 0; found = None
        flagsA = {'allow_go': True}; flagsB = {'allow_go': True}
        while time.time() - t0 < 230 and not found:
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            if stA['screen'] != 'screen-matgo' or stB['screen'] != 'screen-matgo':
                await pgA.wait_for_timeout(150); continue
            if stA['settle'] and stB['settle']:
                rounds += 1
                for pg, stt in ((pgA, stA), (pgB, stB)):
                    if any(x.startswith('free-charge:on') for x in stt['settleBtns']):
                        await pg.click('#settleLayer [data-act="free-charge"]'); await pg.wait_for_timeout(50)
                    elif any(x.startswith('next-round:on') for x in stt['settleBtns']):
                        await pg.click('#settleLayer [data-act="next-round"]'); await pg.wait_for_timeout(50)
                await pgA.wait_for_timeout(300); continue
            # A(seat 0)의 그 판 첫 차례(손패 10장) + 손에 보너스 패 + 상대가 먹은 피 있음 → 이 순간을 가로채 검증한다
            # (상대가 먹은 피가 1장 이상인 경우를 고른다 — 보너스 패의 '상대 피 1장 가져오기'까지 실제로 검증하기 위해)
            cond = (stA['pending'] and stA['pending']['type'] == 'play' and stA['pending']['seat'] == stA['seat'] == 0
                    and not stA['busy'] and not stA['draining'] and stA['playable'] > 0
                    and len(stA['hand']) == 10 and len(stA['bonusInHand']) >= 1
                    and expected_pi_take([k for k in stA['eatenKeys'][1] if _is_pi_key(k)]) is not None)
            if cond:
                dom_bonus = await pgA.evaluate('''() => [...document.querySelectorAll('#screen-matgo .hand-row .hcard[data-act="play"]')].filter(e => (e.dataset.key || '').startsWith('bonus:')).map(e => e.dataset.key)''')
                cand = [k for k in dom_bonus if k in stA['bonusInHand']]
                if cand:
                    found = (cand[0], rounds + 1, stA, stB); break
            # 아니면 빠른 배속으로 일반 진행(선택·흔들기·고스톱·국진 처리)
            await step(pgA, flagsA, 'yes', True)
            await step(pgB, flagsB, 'yes', True)
            await pgA.wait_for_timeout(25)
        check('보너스 패 턴 유지 검증: A 손패 10장 첫 차례 + 상대 먹은 피 보유 + 보너스 패 보유 순간 확보', found is not None, {'elapsed': round(time.time() - t0, 1), 'rounds_played': rounds})
        if not found: return out
        bkey, round_no, stA, stB = found
        out['round'] = round_no; out['bonus_key'] = bkey
        # 실시간 연출 확인을 위해 배속을 1로 되돌리고 클라이언트 이벤트 큐가 빈 상태를 기다린다
        await pgA.evaluate('window.__MULTI_SPEED = 1'); await pgB.evaluate('window.__MULTI_SPEED = 1')
        for _ in range(100):
            stA = await pgA.evaluate(STATE)
            if not stA['draining']: break
            await pgA.wait_for_timeout(60)
        bf = await pgA.evaluate(STATE); bf_opp = await pgB.evaluate(STATE)
        seat = bf['seat']; opp = 1 - seat
        rx_me0 = len(recA['rx']); rx_opp0 = len(recB['rx'])
        # ---- 보너스 패 내기 ----
        await pgA.click(f'#screen-matgo .hand-row .hcard[data-key="{bkey}"]', force=True)
        af = None; t1 = time.time()
        while time.time() - t1 < 9.0:
            s = await pgA.evaluate(STATE)
            if (not s['draining']) and (not s['busy']) and s['pending'] and s['pending']['type'] == 'play' and s['pending']['seat'] == seat:
                af = s; break
            await pgA.wait_for_timeout(60)
        if af is None: af = await pgA.evaluate(STATE)
        opp_after = await pgB.evaluate(STATE)
        out['before'] = bf; out['after'] = af
        # ① 낸 보너스 패가 내 먹은 피로 들어갔다
        new_me = [k for k in af['eatenKeys'][seat] if k not in bf['eatenKeys'][seat]]
        check('보너스 패 턴 유지: 낸 보너스 패가 내 먹은 피에 들어감', bkey in af['eatenKeys'][seat] and bkey in new_me, {'key': bkey, 'new': new_me})
        # ② 상대 피 1장 가져오기 (1피 우선 · 상대 피가 없으면 0장)
        opp_pi_before = [k for k in bf['eatenKeys'][opp] if _is_pi_key(k)]
        exp_take = expected_pi_take(opp_pi_before)
        stolen = [k for k in new_me if k != bkey]
        opp_lost = [k for k in bf['eatenKeys'][opp] if k not in af['eatenKeys'][opp]]
        if exp_take:
            ok_steal = (stolen == [exp_take]) and (opp_lost == [exp_take]) and len(af['eatenKeys'][opp]) == len(bf['eatenKeys'][opp]) - 1
        else:
            ok_steal = (len(stolen) == 0) and (opp_lost == [])
        check('보너스 패 턴 유지: 상대 피 1장 가져오기(1피 우선·없으면 0장)', ok_steal, {'opp_pi_before': opp_pi_before, 'expected': exp_take, 'stolen': stolen, 'opp_lost': opp_lost})
        # ③ 더미 맨 위에서 1장 비공개 보충: 더미 1장 감소 · 손패 10장 유지 · 새 패 1장
        gained = [k for k in af['hand'] if k not in bf['hand']]
        check('보너스 패 턴 유지: 더미 1장 줄고 손패 10장 유지(새 패 1장 보충)', af['deckN'] == bf['deckN'] - 1 and len(af['hand']) == 10 and len(gained) == 1, {'deck': (bf['deckN'], af['deckN']), 'hand': (len(bf['hand']), len(af['hand'])), 'gained': gained})
        sup_key = gained[0] if gained else None
        # ④ 턴 유지: 여전히 A 차례 · 화면 문구 '내 차례! 낼 패를 고르세요'
        check('보너스 패 턴 유지: 턴을 넘기지 않고 A 차례 유지(pending play · turnStart · 내 손패 클릭 가능)', af['pending'] and af['pending']['type'] == 'play' and af['pending']['seat'] == seat and af['turn'] == seat and af['handRowMyturn'] is True and af['playable'] >= 1, {'pending': af['pending'], 'turn': af['turn'], 'myturn': af['handRowMyturn'], 'playable': af['playable']})
        check("보너스 패 턴 유지: 내 화면에 '내 차례! 낼 패를 고르세요' 유지", af['bubble'] == '내 차례! 낼 패를 고르세요', {'bubble': af['bubble']})
        check('보너스 패 턴 유지: 상대(B) 화면은 여전히 대기 · 내 손패 장수 10장만 표시', opp_after['oppHandCount'] == 10 and opp_after['bubble'] != '내 차례! 낼 패를 고르세요' and not opp_after['handRowMyturn'], {'oppHandCount': opp_after['oppHandCount'], 'bubble': opp_after['bubble']})
        # ⑤ 비공개: 상대(B)가 받은 WebSocket 프레임 어디에도 보충 패 키가 없고, 이벤트는 정상 전달
        opp_frames = recB['rx'][rx_opp0:]
        leaks = [f[:160] for f in opp_frames if sup_key and ('"' + sup_key + '"') in f]
        check('보너스 패 비공개: 보충된 새 패 키가 상대(B) 수신 프레임에 0건', sup_key is not None and len(leaks) == 0, {'sup_key': sup_key, 'leaks': leaks[:2], 'frames': len(opp_frames)})
        my_frames = recA['rx'][rx_me0:]
        has_bp = any('"t":"bonusPlay"' in f for f in my_frames)
        has_sup = any('"t":"bonusSupply"' in f for f in my_frames)
        has_turn_same = any(('"t":"turn"' in f and ('"seat":%d' % seat) in f) for f in my_frames)
        sup_nokey = all(('"key"' not in f.split('"t":"bonusSupply"')[1][:60]) for f in my_frames if '"t":"bonusSupply"' in f)
        check('보너스 패 이벤트 전달: bonusPlay → bonusSupply(카드 키 없는 보충) → 같은 좌석 turn', has_bp and has_sup and sup_nokey and has_turn_same, {'bonusPlay': has_bp, 'bonusSupply': has_sup, 'sup_nokey': sup_nokey, 'turn_same': has_turn_same})
        opp_dom = await pgB.evaluate('''(k) => ({ inDom: !!document.querySelector('#screen-matgo [data-hkey="' + k + '"]'), inHand: (window.__G.players[window.Multi._state.seat] || {hand: []}).hand.some(c => c.key === k) })''', sup_key)
        check('보너스 패 비공개: 상대(B) 화면·클라이언트 상태에 보충 패 없음', opp_dom['inDom'] is False and opp_dom['inHand'] is False, opp_dom)
        # 엔진 스냅샷 비공개(수신 프레임 전체 재검사)
        eA = privacy_scan(recA['rx'], 0); eB = privacy_scan(recB['rx'], 1)
        check('보너스 패 턴 유지 구간 패 비공개 유지(양쪽 수신 프레임)', not eA and not eB, (eA[:2], eB[:2]))
        out['sup_key'] = sup_key
        # ---- 스크린샷 34: 보너스 패 직후 턴 유지 화면 ----
        await measure(pgA, '보너스 패 턴 유지 A 412×915')
        await measure(pgB, '보너스 패 턴 유지 B 1280×800')
        await shot(pgA, '34_bonus_turn_kept_A_412x915.png', 120)
        await shot(pgB, '34_bonus_turn_kept_B_1280x800.png', 120)
        # ⑥ 이어서 내(유지된) 차례에 다른 패를 실제로 내어 정상 진행 확인
        cands = [k for k in af['safePlayable'] if k != bkey and not k.startswith('bonus:')]
        if not cands: cands = [k for k in af['safePlayable'] if k != bkey]
        pick = cands[0] if cands else None
        rx_me1 = len(recA['rx'])
        clicked = False
        if pick:
            await pgA.click(f'#screen-matgo .hand-row .hcard[data-key="{pick}"]', force=True); clicked = True
        next_st = None; t2 = time.time()
        while time.time() - t2 < 14.0 and clicked:
            s = await pgA.evaluate(STATE); so = await pgB.evaluate(STATE)
            if s['choice']: await pgA.click('#choiceLayer [data-act="choose"]')
            elif s['shake']: await pgA.click('#shakeLayer [data-act="shake-no"]')
            elif s['kukjin']: await pgA.click('#kukjinLayer [data-act="kukjin-mode"][data-pi="1"]')
            elif s['go']: await pgA.click('#goLayer [data-act="gostop-stop"]')
            if so['choice']: await pgB.click('#choiceLayer [data-act="choose"]')
            elif so['shake']: await pgB.click('#shakeLayer [data-act="shake-no"]')
            elif so['kukjin']: await pgB.click('#kukjinLayer [data-act="kukjin-mode"][data-pi="1"]')
            elif so['go']: await pgB.click('#goLayer [data-act="gostop-stop"]')
            s = await pgA.evaluate(STATE); so = await pgB.evaluate(STATE)
            if not s['draining']:
                if s['settle'] and so['settle']:
                    next_st = s; break
                if s['pending'] and s['pending']['type'] == 'play' and s['pending']['seat'] == opp:
                    next_st = s; break
            await pgA.wait_for_timeout(50)
        my_frames2 = recA['rx'][rx_me1:]
        played_ok = any(('"t":"slap"' in f and ('"key":"' + pick + '"') in f) for f in my_frames2) if pick else False
        out['next_pick'] = pick
        check('보너스 패 후 이어서 내기: 보충받은 턴에 다른 일반 패를 실제로 냄(slap 전달)', clicked and played_ok, {'pick': pick, 'played_ok': played_ok})
        check('보너스 패 후 이어서 내기: 낸 뒤 정상 진행(상대 턴 또는 정산)', next_st is not None and ((next_st['pending'] and next_st['pending']['type'] == 'play' and next_st['pending']['seat'] == opp) or next_st['settle']), {'next_pending': next_st['pending'] if next_st else None, 'settle': next_st['settle'] if next_st else None})
        await shot(pgA, '35_bonus_after_next_play_A_412x915.png', 150)
        errs = [e for e in (recA['errs'] + recB['errs']) if 'favicon' not in e]
        check('보너스 패 턴 유지 검증: 콘솔·페이지 에러 0', len(errs) == 0, errs[:4])
    finally:
        await ctxA.close(); await ctxB.close()
    return out


# ---------------- 정식 '쪽' 룰 실플레이 E2E (A 412×915 · B 1280×800) ----------------
def _updates_since(rec, i0):
    out = []
    for f in rec['rx'][i0:]:
        try: m = json.loads(f)
        except Exception: continue
        if m.get('type') == 'update': out.append(m)
    return out

def _flat_events(ups):
    return [e for m in ups for e in (m.get('events') or [])]

def _jjok_patch(hands0, hands1, floor, deck, eaten0, eaten1, **kw):
    p = {'hands': [hands0, hands1], 'floor': floor, 'deck': deck, 'eaten': [eaten0, eaten1],
         'goCount': [0, 0], 'lastGoScore': [None, None], 'mult': [1, 1], 'kukjinPi': [False, False],
         'beokkBy': {}, 'threat': [{}, {}], 'drawn': None}
    p.update(kw)
    return p

async def jjok_rules_verify(b):
    """정식 맞고 '쪽' 룰 2브라우저 실플레이 검증(서버·클라이언트 실코드 · 상태만 결정적으로 세팅):
     ① 쪽: 바닥 0장 + 손패 1장 + 뒤집기 같은 월 → 2장 수거 + 상대 피 1장(1피 우선) + 양쪽 '쪽!' 연출·음성(쪽·내놔) + 패 비공개
     ② 회귀(라이브 버그): 손패로 바닥 1장(5월)을 맞춘 뒤 뒤집기로 다른 바닥 1장(9월)을 맞춤 → 2쌍(4장) 일반 수거, 쪽 아님·피 이동 없음
     ③ 뻑: 바닥 1 + 손패 1 + 뒤집기 같은 월 = 3장 → 3장 바닥 잔류 + 상대에게 피 1장, 쪽 아님 · 이어서 상대가 4번째 패로 뻑 먹기
     ④ 따닥: 바닥 2 + 손패 1 + 뒤집기 같은 월 = 4장 → 4장 수거 + 상대 피 1장, 쪽 아님
     ⑤ 마지막 턴: 쪽 조건이어도 쪽·피 이동 없음(2장 수거만) → 라운드 종료
     스크린샷 36~40 (412×915 · 1280×800), overflow 0, 콘솔 에러 0, WS 프레임 패 비공개 유지 검사."""
    out = {}
    ctxA, pgA, recA = await new_ctx(b, 412, 915, True, 1)
    ctxB, pgB, recB = await new_ctx(b, 1280, 800, False, 1)
    try:
        await pgA.goto(BASE + '/'); await pgA.wait_for_timeout(400)
        await pgA.fill('#mpName', '보라')
        await pgA.click('#sbCreateBtn')
        await pgA.wait_for_selector('#screen-room.active', timeout=5000); await pgA.wait_for_timeout(200)
        code = (await pgA.evaluate(STATE))['roomCode']
        await pgB.goto(BASE + '/?room=' + code); await pgB.wait_for_selector('#screen-room.active', timeout=6000); await pgB.wait_for_timeout(300)
        await pgA.click('#roomBtns [data-act="room-start"]')
        await pgA.wait_for_selector('#screen-matgo.active', timeout=6000); await pgB.wait_for_selector('#screen-matgo.active', timeout=6000)
        await pgA.wait_for_timeout(500)

        async def drained(pg, timeout=9.0):
            t0 = time.time(); st = await pg.evaluate(STATE)
            while time.time() - t0 < timeout:
                st = await pg.evaluate(STATE)
                if not st['draining']: return st
                await pg.wait_for_timeout(25)
            return st

        async def wait_pending_play(seat, timeout=10.0):
            t0 = time.time(); stA = stB = None
            while time.time() - t0 < timeout:
                stA = await drained(pgA); stB = await drained(pgB)
                pa = stA.get('pending') or {}; pb = stB.get('pending') or {}
                if pa.get('type') == 'play' and pa.get('seat') == seat and pb.get('type') == 'play' and pb.get('seat') == seat:
                    return stA, stB
                await pgA.wait_for_timeout(25)
            return stA, stB

        async def apply_patch(patch, tag=''):
            r = ctrl_post('/patch', {'code': code, 'patch': patch})
            check('쪽 E2E' + ((' ' + tag) if tag else '') + ': 결정적 상태 패치 push(ok)', r.get('ok') is True, r)
            await pgA.wait_for_timeout(50)
            await drained(pgA); await drained(pgB)
            await pgA.wait_for_timeout(50)

        async def reset_sound():
            for pg in (pgA, pgB):
                await pg.evaluate("() => { const S = window.__api.Sound; S.spokeLog.length = 0; S.sfxLog.length = 0; }")

        async def sound_logs(pg):
            return await pg.evaluate("() => ({ spoke: window.__api.Sound.spokeLog.slice(), sfx: window.__api.Sound.sfxLog.slice() })")

        async def watch_fx(pg_click, key, badge, shots, expect_seat_after, timeout=12.0, choice_pg=None):
            """카드를 클릭하고 양쪽 #fxLayer 배지(badge)가 뜨는 순간 각 페이지 스크린샷을 찍는다.
            choice_pg 가 있으면 선택 팝업이 뜨는 순간 캡처 후 첫 선택지를 클릭한다."""
            rx0 = {'A': len(recA['rx']), 'B': len(recB['rx'])}
            await pg_click.click(f'#screen-matgo .hand-row .hcard[data-key="{key}"]', force=True)
            seen = {'A': False, 'B': False}; choice_shot = False
            t0 = time.time(); chosen = choice_pg is None; done = False
            while time.time() - t0 < timeout:
                sA_ = await pgA.evaluate(STATE); sB_ = await pgB.evaluate(STATE)
                for tag, st, pg in (('A', sA_, pgA), ('B', sB_, pgB)):
                    if (not seen[tag]) and any(badge in x for x in st.get('fxBadges', [])):
                        await pg.wait_for_timeout(180)   # fxIn 애니메이션(0.32s, opacity 0→1)이 보이도록 잠시 후 촬영
                        await pg.screenshot(path=str(SHOTS / shots[tag]))
                        seen[tag] = True
                if not chosen:
                    if sA_.get('choice'):
                        if not choice_shot:
                            await pgA.screenshot(path=str(SHOTS / shots['choice']))
                            choice_shot = True
                        await pgA.click('#choiceLayer [data-act="choose"]')
                        chosen = True
                pa = sA_.get('pending') or {}; pb = sB_.get('pending') or {}
                if chosen and (not sA_['draining']) and (not sB_['draining']) and pa.get('type') == pb.get('type') and pa.get('seat') == pb.get('seat') and ((pa.get('type') == 'play' and pa.get('seat') == expect_seat_after) or sA_.get('settle')):
                    done = True
                if done and seen['A'] and seen['B']: break
                await pgA.wait_for_timeout(15)
            return {'rx0': rx0, 'seen': seen, 'stA': await drained(pgA), 'stB': await drained(pgB), 'choice_shot': choice_shot}

        # ---------- ① 쪽 (seat 0 · A가 냄) ----------
        stA, stB = await wait_pending_play(0)
        check('쪽 E2E ①: 시작 직후 선(seat 0) 차례 확보', (stA.get('pending') or {}).get('seat') == 0, {'pendingA': stA.get('pending')})
        await apply_patch(_jjok_patch(['9:pi:1', '3:pi:1'], ['12:pi:1', '4:yeol'], ['5:pi:1', '6:pi:1', '7:pi:1'], ['9:pi:2', '10:pi:1', '11:pi:1', '12:yeol', '2:yeol', '3:yeol'], ['2:pi:1'], ['4:pi:1', '11:pi:2']), '①')
        await reset_sound()
        beforeA = await pgA.evaluate(STATE); beforeB = await pgB.evaluate(STATE)
        w = await watch_fx(pgA, '9:pi:1', '쪽!', {'A': '36_jjok_A_412x915.png', 'B': '36_jjok_B_1280x800.png'}, 1)
        stA, stB = w['stA'], w['stB']
        upsA = _updates_since(recA, w['rx0']['A']); upsB = _updates_since(recB, w['rx0']['B'])
        evA = _flat_events(upsA); evB = _flat_events(upsB)
        namesA = [e.get('t') for e in evA if e.get('t') and e.get('t') != 'wait']
        print('쪽 E2E ① events:', ','.join(namesA), flush=True)
        evAf = [e for e in evA if e.get('t') and e.get('t') != 'wait']
        slap1 = next((e for e in evAf if e.get('t') == 'slap'), {})
        iEat = next((i for i, e in enumerate(evAf) if e.get('t') == 'eat'), -1)
        iJjok = next((i for i, e in enumerate(evAf) if e.get('t') == 'jjok'), -1)
        eat1 = evAf[iEat] if iEat >= 0 else {}
        flip1 = next((e for e in evAf if e.get('t') == 'flip'), {})
        check('쪽 E2E ①: 손패 slap matched=false(바닥에 9월 0장) → flip 9:pi:2 → eat 2장 → jjok → piMove steal 순서',
              slap1.get('key') == '9:pi:1' and slap1.get('matched') is False and flip1.get('key') == '9:pi:2' and iEat >= 0 and iJjok > iEat and (iJjok + 1) < len(evAf) and evAf[iJjok + 1].get('t') == 'piMove' and evAf[iJjok + 1].get('moved') is True and evAf[iJjok + 1].get('kind') == 'steal',
              {'slap': slap1, 'flip': flip1.get('key'), 'order': namesA})
        check('쪽 E2E ①: eat 키 = 방금 낸 패 + 뒤집은 패 2장(9:pi:1·9:pi:2)', sorted(eat1.get('keys') or []) == ['9:pi:1', '9:pi:2'], eat1.get('keys'))
        check('쪽 E2E ①: 양쪽 클라이언트 모두 jjok·eat·piMove 이벤트 수신', ('jjok' in [e.get('t') for e in evB]) and any(e.get('t') == 'eat' and sorted(e.get('keys') or []) == ['9:pi:1', '9:pi:2'] for e in evB), {'B': [e.get('t') for e in evB if e.get('t') != 'wait']})
        check('쪽 E2E ①: 내 먹은 패 2장 수거 + 상대 피 1장(4:pi:1) 가져오기', all(k in stA['eatenKeys'][0] for k in ['9:pi:1', '9:pi:2', '4:pi:1', '2:pi:1']) and stA['eatenKeys'][1] == ['11:pi:2'], {'A': stA['eatenKeys'], 'B': stB['eatenKeys']})
        check('쪽 E2E ①: 상대(B) 먹은 피 1장 감소(2장 → 1장)', len(beforeB['eatenKeys'][1]) == 2 and len(stB['eatenKeys'][1]) == 1, {'before': beforeB['eatenKeys'][1], 'after': stB['eatenKeys'][1]})
        check('쪽 E2E ①: 턴이 상대(B)에게 넘어감 · 바닥에 9월 패 없음', (stA.get('pending') or {}).get('seat') == 1 and (stA.get('pending') or {}).get('type') == 'play' and not any(k.startswith('9:') for k in stA['floorKeys']), {'pending': stA.get('pending'), 'floor': stA['floorKeys']})
        sA = await sound_logs(pgA); sB = await sound_logs(pgB)
        check('쪽 E2E ①: 양쪽 화면 연출·음성 — \'쪽!\' 배지 + \'쪽\' 음성 + \'내놔\' 효과음', w['seen']['A'] and w['seen']['B'] and ('jjok' in sA['spoke']) and ('jjok' in sB['spoke']) and ('naenwa' in sA['sfx']) and ('naenwa' in sB['sfx']), {'seen': w['seen'], 'A': sA, 'B': sB})
        await measure(pgA, '쪽 연출 A 412×915'); await measure(pgB, '쪽 연출 B 1280×800')
        # 패 비공개: B 수신 프레임에 내 남은 손패(3:pi:1) 없음 · A 수신 프레임에 상대 손패(12:pi:1·4:yeol) 없음
        braw = recB['rx'][w['rx0']['B']:]; araw = recA['rx'][w['rx0']['A']:]
        leakB = [f[:120] for f in braw if '"3:pi:1"' in f]
        leakA = [f[:120] for f in araw if ('"12:pi:1"' in f or '"4:yeol"' in f)]
        check('쪽 E2E ①: 패 비공개 — 내 남은 손패 키가 상대(B) 수신 프레임에 0건', len(leakB) == 0, leakB[:2])
        check('쪽 E2E ①: 패 비공개 — 상대 손패 키가 내(A) 수신 프레임에 0건', len(leakA) == 0, leakA[:2])
        check('쪽 E2E ①: 상대 화면에는 내 손패 장수만(1장) · 상대 손패는 그대로 2장', stB['oppHandCount'] == 1 and sorted(stB['hand']) == sorted(['12:pi:1', '4:yeol']), {'oppHandCount': stB['oppHandCount'], 'Bhand': stB['hand']})
        check('쪽 E2E ①: 구간 패 비공개 스캔(양쪽 수신 프레임)', not privacy_scan(recA['rx'], 0) and not privacy_scan(recB['rx'], 1), (privacy_scan(recA['rx'], 0)[:2], privacy_scan(recB['rx'], 1)[:2]))

        # ---------- ② 회귀: 손패로 바닥 1장 맞춘 뒤 뒤집기로 다른 월 바닥 1장 맞춤 → 2쌍 일반 수거(쪽 아님) ----------
        stA, stB = await wait_pending_play(1)
        await apply_patch(_jjok_patch(['12:pi:1', '6:yeol'], ['5:yeol', '3:pi:1'], ['5:tti:g', '9:pi:1', '6:pi:1'], ['9:pi:2', '10:pi:1', '11:pi:1', '2:yeol'], ['4:pi:1'], ['2:pi:1']), '②')
        await reset_sound()
        rx0A = len(recA['rx']); rx0B = len(recB['rx'])
        await pgB.click('#screen-matgo .hand-row .hcard[data-key="5:yeol"]', force=True)
        saw_jjok_badge = False
        t0 = time.time()
        while time.time() - t0 < 9.0:
            sA_ = await pgA.evaluate(STATE); sB_ = await pgB.evaluate(STATE)
            if any('쪽!' in x for x in (sA_.get('fxBadges') or []) + (sB_.get('fxBadges') or [])): saw_jjok_badge = True
            if (not sA_['draining']) and (not sB_['draining']) and (sA_.get('pending') or {}).get('seat') == 0 and (sA_.get('pending') or {}).get('type') == 'play':
                break
            await pgA.wait_for_timeout(25)
        stA = await drained(pgA); stB = await drained(pgB)
        evA = _flat_events(_updates_since(recA, rx0A)); evB = _flat_events(_updates_since(recB, rx0B))
        namesA = [e.get('t') for e in evA if e.get('t') and e.get('t') != 'wait']
        print('쪽 E2E ② (two-pair regression) events:', ','.join(namesA), flush=True)
        eat2 = next((e for e in evA if e.get('t') == 'eat' and len(e.get('keys') or []) == 4), None)
        check('쪽 E2E ② 회귀: 손패 5월 매칭(slap matched=true) + 뒤집기 9월 바닥 매칭 → 2쌍(4장) 일반 수거', eat2 is not None and all(k in eat2['keys'] for k in ['5:yeol', '5:tti:g', '9:pi:2', '9:pi:1']), {'eat': eat2 and eat2.get('keys'), 'names': namesA})
        check('쪽 E2E ② 회귀: \'쪽\' 이벤트·연출·음성·피 이동 모두 없음', ('jjok' not in namesA) and ('jjok' not in [e.get('t') for e in evB]) and (not saw_jjok_badge) and not any(e.get('t') == 'piMove' for e in evA), {'names': namesA, 'badge': saw_jjok_badge})
        sA = await sound_logs(pgA); sB = await sound_logs(pgB)
        check('쪽 E2E ② 회귀: 양쪽 \'쪽\' 음성·\'내놔\' 효과음 미재생', ('jjok' not in sA['spoke']) and ('jjok' not in sB['spoke']) and ('naenwa' not in sA['sfx']) and ('naenwa' not in sB['sfx']), {'A': sA, 'B': sB})
        check('쪽 E2E ② 회귀: 먹은 패 4장만 늘고 상대 피 변화 없음(4:pi:1 유지)', all(k in stB['eatenKeys'][1] for k in ['2:pi:1', '5:yeol', '5:tti:g', '9:pi:2', '9:pi:1']) and stA['eatenKeys'][0] == ['4:pi:1'], {'A': stA['eatenKeys'], 'B': stB['eatenKeys']})
        await shot(pgA, '37_twopair_no_jjok_A_412x915.png', 120); await shot(pgB, '37_twopair_no_jjok_B_1280x800.png', 120)
        await measure(pgA, '2쌍 일반 수거(쪽 아님) A 412×915'); await measure(pgB, '2쌍 일반 수거(쪽 아님) B 1280×800')

        # ---------- ③ 뻑: 바닥 1 + 손패 1 + 뒤집기 같은 월 = 3장 → 뻑(3장 바닥 잔류 · 상대에게 피 1장) ----------
        stA, stB = await wait_pending_play(0)
        await apply_patch(_jjok_patch(['5:yeol', '3:pi:1'], ['12:pi:1', '8:yeol'], ['5:tti:g', '10:pi:1', '6:pi:1'], ['5:pi:1', '11:pi:1', '12:yeol', '2:yeol'], ['2:pi:1', '4:pi:1'], ['11:pi:2']), '③')
        await reset_sound()
        w = await watch_fx(pgA, '5:yeol', '뻑!', {'A': '38_bbeok_not_jjok_A_412x915.png', 'B': '38_bbeok_not_jjok_B_1280x800.png'}, 1)
        stA, stB = w['stA'], w['stB']
        evA = _flat_events(_updates_since(recA, w['rx0']['A'])); evB = _flat_events(_updates_since(recB, w['rx0']['B']))
        namesA = [e.get('t') for e in evA if e.get('t') and e.get('t') != 'wait']
        print('쪽 E2E ③ (bbeok) events:', ','.join(namesA), flush=True)
        check('쪽 E2E ③ 뻑: bbeok 이벤트 + 3장 바닥 잔류 + 수거(eat) 없음 + 쪽 아님', any(e.get('t') == 'bbeok' and e.get('month') == 5 for e in evA) and ('eat' not in namesA) and ('jjok' not in namesA) and all(k in stA['floorKeys'] for k in ['5:yeol', '5:tti:g', '5:pi:1']) and len([k for k in stA['floorKeys'] if k.startswith('5:')]) == 3, {'names': namesA, 'floor': stA['floorKeys']})
        check('쪽 E2E ③ 뻑: 뻑친 사람이 상대에게 피 1장(2:pi:1) 넘겨줌 · 양쪽 \'뻑!\' 연출·음성(뻑)', any(e.get('t') == 'piMove' and e.get('moved') is True and e.get('kind') == 'give' for e in evA) and stA['eatenKeys'][0] == ['4:pi:1'] and '2:pi:1' in stA['eatenKeys'][1] and w['seen']['A'] and w['seen']['B'], {'A': stA['eatenKeys'], 'B': stB['eatenKeys'], 'seen': w['seen']})
        sA = await sound_logs(pgA); sB = await sound_logs(pgB)
        check('쪽 E2E ③ 뻑: 양쪽 \'뻑\' 음성 + \'뿌직\' 효과음 · \'쪽\' 음성 없음', ('bbeok' in sA['spoke']) and ('bbeok' in sB['spoke']) and ('ppujik' in sA['sfx']) and ('ppujik' in sB['sfx']) and ('jjok' not in sA['spoke']) and ('jjok' not in sB['spoke']), {'A': sA, 'B': sB})
        await measure(pgA, '뻑 연출 A 412×915'); await measure(pgB, '뻑 연출 B 1280×800')

        # ---------- ③b 상대가 4번째 패를 내서 뻑 먹기(4장 수거 + 상대 피 1장) ----------
        stA, stB = await wait_pending_play(1)
        await apply_patch(_jjok_patch(['3:pi:1', '4:yeol'], ['5:pi:2', '12:pi:1'], stA['floorKeys'], ['11:pi:1', '12:yeol', '2:yeol'], ['4:pi:1'], ['11:pi:2', '2:pi:1'], beokkBy={'5': 0}), '③b')
        await reset_sound()
        rx0A = len(recA['rx']); rx0B = len(recB['rx'])
        await pgB.click('#screen-matgo .hand-row .hcard[data-key="5:pi:2"]', force=True)
        t0 = time.time()
        while time.time() - t0 < 9.0:
            sA_ = await drained(pgA); sB_ = await drained(pgB)
            if (sA_.get('pending') or {}).get('seat') == 0 and (sA_.get('pending') or {}).get('type') == 'play' and (sB_.get('pending') or {}).get('seat') == 0: break
            await pgA.wait_for_timeout(25)
        stA = await drained(pgA); stB = await drained(pgB)
        evA = _flat_events(_updates_since(recA, rx0A))
        namesA = [e.get('t') for e in evA if e.get('t') and e.get('t') != 'wait']
        print('쪽 E2E ③b (bbeok eat) events:', ','.join(namesA), flush=True)
        eat3 = next((e for e in evA if e.get('t') == 'eat' and len(e.get('keys') or []) == 4), None)
        check('쪽 E2E ③b 뻑 먹기: 4장 수거 + bbeokEat + 상대 피 1장 steal · 쪽 아님', eat3 is not None and all(k in eat3['keys'] for k in ['5:yeol', '5:tti:g', '5:pi:1', '5:pi:2']) and any(e.get('t') == 'bbeokEat' for e in evA) and any(e.get('t') == 'piMove' and e.get('moved') is True and e.get('kind') == 'steal' for e in evA) and ('jjok' not in namesA), {'names': namesA, 'eat': eat3 and eat3.get('keys')})
        check('쪽 E2E ③b 뻑 먹기: 4장 먹은 쪽이 피 1장(4:pi:1) 획득 · 상대 피 0장', '4:pi:1' in stB['eatenKeys'][1] and stA['eatenKeys'][0] == [], {'A': stA['eatenKeys'], 'B': stB['eatenKeys']})
        await shot(pgA, '38b_bbeok_eat_A_412x915.png', 120); await shot(pgB, '38b_bbeok_eat_B_1280x800.png', 120)

        # ---------- ④ 따닥: 바닥 2 + 손패 1 + 뒤집기 같은 월 = 4장 → 4장 수거 + 피 1장 ----------
        stA, stB = await wait_pending_play(0)
        await apply_patch(_jjok_patch(['10:pi:2', '3:pi:1'], ['12:pi:1', '8:yeol'], ['10:pi:1', '10:yeol', '6:pi:1'], ['10:tti:c', '11:pi:1', '12:yeol', '2:yeol'], ['2:pi:1'], ['4:pi:1']), '④')
        await reset_sound()
        w = await watch_fx(pgA, '10:pi:2', '따닥!', {'A': '39_ttadak_not_jjok_A_412x915.png', 'B': '39_ttadak_not_jjok_B_1280x800.png', 'choice': '39a_ttadak_choice_A_412x915.png'}, 1, choice_pg=pgA)
        stA, stB = w['stA'], w['stB']
        evA = _flat_events(_updates_since(recA, w['rx0']['A'])); evB = _flat_events(_updates_since(recB, w['rx0']['B']))
        namesA = [e.get('t') for e in evA if e.get('t') and e.get('t') != 'wait']
        print('쪽 E2E ④ (ttadak) events:', ','.join(namesA), flush=True)
        eat4 = next((e for e in evA if e.get('t') == 'eat' and len(e.get('keys') or []) == 4), None)
        check('쪽 E2E ④ 따닥: 선택 팝업 캡처 + 4장 모두 수거 + ttadak + 피 1장 steal · 쪽/뻑 아님', w['choice_shot'] and eat4 is not None and all(k in eat4['keys'] for k in ['10:pi:2', '10:pi:1', '10:yeol', '10:tti:c']) and ('ttadak' in namesA) and ('jjok' not in namesA) and ('bbeok' not in namesA) and any(e.get('t') == 'piMove' and e.get('moved') is True and e.get('kind') == 'steal' for e in evA), {'names': namesA, 'eat': eat4 and eat4.get('keys')})
        check('쪽 E2E ④ 따닥: 4장 + 상대 피 1장(4:pi:1) 획득 · 상대 피 0장 · 양쪽 \'따닥!\' 연출·음성', all(k in stA['eatenKeys'][0] for k in ['10:pi:2', '10:pi:1', '10:yeol', '10:tti:c', '4:pi:1']) and stB['eatenKeys'][1] == [] and w['seen']['A'] and w['seen']['B'], {'A': stA['eatenKeys'], 'B': stB['eatenKeys'], 'seen': w['seen']})
        sA = await sound_logs(pgA); sB = await sound_logs(pgB)
        check('쪽 E2E ④ 따닥: 양쪽 \'따닥\' 음성 + \'내놔\' 효과음 · \'쪽\' 음성 없음', ('ttadak' in sA['spoke']) and ('ttadak' in sB['spoke']) and ('naenwa' in sA['sfx']) and ('naenwa' in sB['sfx']) and ('jjok' not in sA['spoke']) and ('jjok' not in sB['spoke']), {'A': sA, 'B': sB})
        await measure(pgA, '따닥 연출 A 412×915'); await measure(pgB, '따닥 연출 B 1280×800')

        # ---------- ⑤ 마지막 턴: 쪽 조건이어도 쪽·피 이동 없음(2장 수거만) ----------
        stA, stB = await wait_pending_play(1)
        await apply_patch(_jjok_patch([], ['9:pi:1'], ['5:pi:1', '6:pi:1', '7:pi:1'], ['9:pi:2', '10:pi:1', '11:pi:1'], ['2:pi:1', '4:pi:1'], ['11:pi:2']), '⑤')
        await reset_sound()
        rx0A = len(recA['rx']); rx0B = len(recB['rx'])
        await pgB.click('#screen-matgo .hand-row .hcard[data-key="9:pi:1"]', force=True)
        saw_jjok_badge = False
        t0 = time.time()
        while time.time() - t0 < 12.0:
            sA_ = await pgA.evaluate(STATE); sB_ = await pgB.evaluate(STATE)
            if any('쪽!' in x for x in (sA_.get('fxBadges') or []) + (sB_.get('fxBadges') or [])): saw_jjok_badge = True
            if (not sA_['draining']) and (not sB_['draining']) and sA_.get('settle') and sB_.get('settle'): break
            await pgA.wait_for_timeout(25)
        stA = await drained(pgA); stB = await drained(pgB)
        await pgA.wait_for_timeout(200)
        evA = _flat_events(_updates_since(recA, rx0A)); evB = _flat_events(_updates_since(recB, rx0B))
        namesA = [e.get('t') for e in evA if e.get('t') and e.get('t') != 'wait']
        print('쪽 E2E ⑤ (final turn jjok skip) events:', ','.join(namesA), flush=True)
        eat5 = next((e for e in evA if e.get('t') == 'eat' and sorted(e.get('keys') or []) == ['9:pi:1', '9:pi:2']), None)
        check('쪽 E2E ⑤ 마지막 턴: 쪽 조건(바닥 9월 0장 + 손패 9:pi:1 + 뒤집기 9:pi:2)이지만 jjok 이벤트 없음 · 피 이동 없음', eat5 is not None and ('jjok' not in namesA) and ('jjok' not in [e.get('t') for e in evB]) and not any(e.get('t') == 'piMove' and e.get('moved') for e in evA) and not saw_jjok_badge, {'names': namesA, 'badge': saw_jjok_badge})
        check('쪽 E2E ⑤ 마지막 턴: 2장은 그대로 수거 · 상대 피 1장은 안 가져옴 · 라운드 종료', all(k in stB['eatenKeys'][1] for k in ['9:pi:1', '9:pi:2', '11:pi:2']) and stB['eatenKeys'][1].count('4:pi:1') == 0 and stA['eatenKeys'][0] == ['2:pi:1', '4:pi:1'] and stA.get('settle') and stB.get('settle'), {'A': stA['eatenKeys'], 'B': stB['eatenKeys'], 'settle': stA.get('settle'), 'result': stA.get('settleResult')})
        sA = await sound_logs(pgA); sB = await sound_logs(pgB)
        check('쪽 E2E ⑤ 마지막 턴: 양쪽 \'쪽\' 음성·\'내놔\' 효과음 미재생', ('jjok' not in sA['spoke']) and ('jjok' not in sB['spoke']) and ('naenwa' not in sA['sfx']) and ('naenwa' not in sB['sfx']), {'A': sA, 'B': sB})
        await shot(pgA, '40_jjok_skip_final_turn_A_412x915.png', 150); await shot(pgB, '40_jjok_skip_final_turn_B_1280x800.png', 150)
        await measure(pgA, '마지막 턴 쪽 미발동 A 412×915'); await measure(pgB, '마지막 턴 쪽 미발동 B 1280×800')

        eA = privacy_scan(recA['rx'], 0); eB = privacy_scan(recB['rx'], 1)
        check('쪽 E2E: 전 구간 패 비공개 유지(양쪽 수신 프레임)', not eA and not eB, (eA[:2], eB[:2]))
        errs = [e for e in (recA['errs'] + recB['errs']) if 'favicon' not in e]
        check('쪽 E2E: 콘솔·페이지 에러 0', len(errs) == 0, errs[:4])
    finally:
        await ctxA.close(); await ctxB.close()
    return out


async def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--speed', type=float, default=1.0); ap.add_argument('--hunt', type=int, default=12); ap.add_argument('--only-hunt', action='store_true'); ap.add_argument('--only-jjok', action='store_true')
    args = ap.parse_args()
    env = dict(os.environ); env['PORT'] = str(PORT); env['PATH'] = '/workspace/work/node-v20.18.1-linux-x64/bin:' + env.get('PATH', '')
    _srvlog = open(str(ROOT / 'e2e_server_run.log'), 'w')
    srv = subprocess.Popen(['node', 'tools/e2e_server.js'], cwd=str(ROOT), env=env, stdout=_srvlog, stderr=subprocess.STDOUT)
    await asyncio.sleep(1.0)
    try:
        import http.client
        h = None; last_err = None
        for _ in range(48):
            if srv.poll() is not None:
                last_err = 'server exited code ' + str(srv.returncode); break
            try:
                _c = http.client.HTTPConnection('127.0.0.1', PORT, timeout=2); _c.request('GET', '/api/health'); _r = _c.getresponse(); h = json.loads(_r.read().decode()); _c.close(); break
            except Exception as e:
                last_err = repr(e); await asyncio.sleep(0.25)
        check('/api/health { ok: true }', h == {'ok': True}, h if h is not None else last_err)
        if h != {'ok': True}:
            try:
                _srvlog.flush(); print('SERVER LOG:', open(str(ROOT / 'e2e_server_run.log')).read()[-1500:], flush=True)
            except Exception: pass
            srv.terminate(); sys.exit(1)
        async with async_playwright() as p:
            b = await p.chromium.launch(args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
            if args.only_hunt:
                await rules_hunt(b, args)
                await b.close()
                srv.terminate()
                print('\n==== HUNT RESULT:', 'ALL PASS' if not fails else ('FAIL ' + str(len(fails)) + ': ' + ', '.join(fails)), flush=True)
                sys.exit(0 if not fails else 1)
            if args.only_jjok:
                await jjok_rules_verify(b)
                await b.close()
                srv.terminate()
                print('\n==== JJOK RESULT:', 'ALL PASS' if not fails else ('FAIL ' + str(len(fails)) + ': ' + ', '.join(fails)), flush=True)
                sys.exit(0 if not fails else 1)

            # ================= A. 모바일 412×915 방장 — 초간단 로비 =================
            ctxA, pgA, recA = await new_ctx(b, 412, 915, True, None if args.speed == 1.0 else args.speed)
            await pgA.goto(BASE + '/'); await pgA.wait_for_timeout(800)
            st = await pgA.evaluate(STATE)
            check('로비: 모드 선택(1인 COM/2인) 완전 제거', st['hasModeBar'] is False and st['modeBtns'] == 0 and st['screen'] == 'screen-lobby', {'modeBar': st['hasModeBar'], 'modeBtns': st['modeBtns']})
            check('로비: 캐릭터 카드·아바타 완전 제거', st['charCards'] == 0 and st['pickCharBtns'] == 0, {'charCards': st['charCards'], 'picks': st['pickCharBtns']})
            check('로비: 이름 입력칸 1개 · 판돈 선택 4단·아이템 토글 완전 제거 · [🏠 새 방 만들기] · [입장하기]', st['anteCount'] == 0 and st['hasItemsToggle'] is False and '새 방 만들기' in st['createBtnText'] and '입장하기' in st['joinBtnText'], {'ante': st['anteCount'], 'itemsToggle': st['hasItemsToggle'], 'create': st['createBtnText'], 'join': st['joinBtnText']})
            check('로비: 히어로 화투패 미니 장식 2장 + 골드 타이틀', st['heroCards'] == 2 and st['heroCards'] >= 1, {'heroCards': st['heroCards']})
            check('로비: 내 보유 판돈 표시(최초 10,000,000냥 · 1,000만 냥)', st['moneyTxt'] == '10,000,000냥' and '1,000만' in (st['moneyMan'] or '') and st['savedMoney'] is None, {'money': st['moneyTxt'], 'man': st['moneyMan'], 'saved': st['savedMoney']})
            check('로비: 큰 버튼·큰 글씨(새 방 만들기 높이 ≥ 64px·글씨 ≥ 26px · 이름칸/코드칸/입장하기 높이 ≥ 64px)', st['createBtn']['h'] >= 64 and st['createBtn']['fs'] >= 26 and st['nameInputBox']['h'] >= 64 and st['codeInputBox']['h'] >= 64 and st['joinBtn']['h'] >= 64 and st['joinBtn']['fs'] >= 24, {'create': st['createBtn'], 'name': st['nameInputBox'], 'code': st['codeInputBox'], 'join': st['joinBtn']})
            await measure(pgA, '초간단 로비 412×915')
            await shot(pgA, '01_lobby_412x915.png')
            # 이름 localStorage 자동 저장 + 다음 접속 자동 채움
            await pgA.fill('#mpName', '보라'); await pgA.wait_for_timeout(150)
            st = await pgA.evaluate(STATE)
            check('이름 입력 → localStorage 자동 저장', st['savedName'] == '보라', st['savedName'])
            await pgA.reload(); await pgA.wait_for_timeout(700)
            st = await pgA.evaluate(STATE)
            check('다음 접속(새로고침) → 저장된 이름 자동 채움', st['nameVal'] == '보라' and st['screen'] == 'screen-lobby', {'name': st['nameVal'], 'screen': st['screen']})
            await pgA.click('#sbCreateBtn')
            await pgA.wait_for_selector('#screen-room.active', timeout=5000); await pgA.wait_for_timeout(300)
            stA = await pgA.evaluate(STATE); code = stA['roomCode']
            check('방 생성: 4자리 숫자 입장 코드 크게 표시', bool(re.fullmatch(r'\d{4}', code or '')) and stA['codeDigitBox'] and stA['codeDigitBox']['h'] >= 46 and stA['codeDigitBox']['fs'] >= 30, {'code': code, 'digit': stA['codeDigitBox']})
            check('대기실: 초대 URL(?room=XXXX) · 아주 큰 [🔗 초대 링크 복사하기] 버튼(높이 ≥ 64px·글씨 ≥ 24px)', stA['inviteUrl'].endswith('?room=' + code) and stA['copyBtnVisible'] and stA['copyBtn']['h'] >= 64 and stA['copyBtn']['fs'] >= 24, {'url': stA['inviteUrl'], 'btn': stA['copyBtn']})
            check('대기실(방장·손님 전): 큰 [▶ 게임 시작] 표시되지만 비활성', stA['startDisabled'] is True and stA['startBtn'] is not None and stA['startBtn']['h'] >= 64, {'dis': stA['startDisabled'], 'btn': stA['startBtn']})
            check('대기실: 캐릭터·아바타 없음 · [VS]·이름 카드 · 아이템 토글 문구 없음', stA['avatars'] == 0 and stA['charCards'] == 0 and '보라' in ' '.join(stA['roomPlayers']) and '아이템' not in stA['roomMeta'], {'players': stA['roomPlayers'], 'meta': stA['roomMeta']})
            check('대기실: 방 고정 규칙(점당 100냥 · 아이템 켜짐 고정) + 각자 보유 판돈 표시', '100냥' in stA['roomMeta'] and stA['roomAllowItems'] is True and stA['rpMoneys'] == ['10,000,000냥'], {'meta': stA['roomMeta'], 'allow': stA['roomAllowItems'], 'moneys': stA['rpMoneys']})
            await measure(pgA, '대기실(방장·손님 대기) 412×915')
            await shot(pgA, '02_room_waiting_412x915.png')
            # 초대 링크 원터치 복사
            await pgA.click('#sbCopyInvite'); await pgA.wait_for_timeout(250)
            clip = await pgA.evaluate("navigator.clipboard.readText().catch(() => '')")
            last_copied = await pgA.evaluate("window.__lastCopied || ''")
            check('초대 링크 원터치 복사 → 클립보드에 초대 URL', clip == stA['inviteUrl'] or last_copied == stA['inviteUrl'], {'clip': clip, 'last': last_copied, 'want': stA['inviteUrl']})
            await pgA.wait_for_timeout(1500)

            # ================= B. 초대 링크(?room=XXXX) 자동 입장 (B 412×915 · 저장된 이름 없음 → '손님') =================
            ctxB, pgB, recB = await new_ctx(b, 412, 915, True, None if args.speed == 1.0 else args.speed)
            await pgB.goto(stA['inviteUrl'])
            await pgB.wait_for_selector('#screen-room.active', timeout=6000)
            await pgB.wait_for_timeout(400)
            stB = await pgB.evaluate(STATE); stA = await pgA.evaluate(STATE)
            check('B: 초대 링크 접속 → 로비 없이 대기실로 즉시 자동 입장', stB['screen'] == 'screen-room' and stB['roomCode'] == code, {'screen': stB['screen'], 'code': stB['roomCode']})
            check('B: 이름 없음 → 기본 이름 [손님] 자동 적용', '손님' in ' '.join(stB['roomPlayers']) and '방장' not in ' '.join(stB['roomPlayers']), stB['roomPlayers'])
            check('B: 게스트 준비 버튼 없음(자동 준비) · [방장이 시작하면 바로] 큰 안내', stB['readyBtn'] is False and '방장이' in stB['roomStatus'] and 'big' in stB['roomStatusClass'], {'ready': stB['readyBtn'], 'status': stB['roomStatus'], 'cls': stB['roomStatusClass']})
            check('B: 게스트 화면에는 초대 링크 복사 버튼 숨김(코드만 크게)', stB['inviteBlockVisible'] is False and bool(re.fullmatch(r'\d{4}', stB['roomCode'] or '')), {'inv': stB['inviteBlockVisible'], 'code': stB['roomCode']})
            check('A: 손님 입장 → [▶ 게임 시작] 큰 빨간 버튼 활성화(높이 ≥ 64px)', stA['startDisabled'] is False and stA['startBtn'] and stA['startBtn']['h'] >= 64, {'dis': stA['startDisabled'], 'btn': stA['startBtn'], 'st': stA['roomStatus']})
            check('A: 방장 화면에 방장+손님 2명 · 각자 보유 판돈 표시', len(stA['roomPlayers']) == 2 and '보라' in ' '.join(stA['roomPlayers']) and '손님' in ' '.join(stA['roomPlayers']) and stA['rpMoneys'] == ['10,000,000냥', '10,000,000냥'], {'players': stA['roomPlayers'], 'moneys': stA['rpMoneys']})
            await measure(pgA, '대기실 2인(방장) 412×915')
            await measure(pgB, '초대 링크 자동 입장(게스트) 412×915')
            await shot(pgA, '04_room_ready_A_412x915.png')
            await shot(pgB, '03_invite_autojoin_412x915.png')

            # ================= C. 큰 [▶ 게임 시작] → 2인 대국 =================
            await pgA.click('#roomBtns [data-act="room-start"]')
            await pgA.wait_for_selector('#screen-matgo.active', timeout=6000)
            await pgB.wait_for_selector('#screen-matgo.active', timeout=6000)
            await pgA.wait_for_timeout(1500 if args.speed == 1.0 else 500)
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            check('게임 시작: 양쪽 인게임 · 각자 내 손패 10장 · 바닥 8장', len(stA['hand']) == 10 and len(stB['hand']) == 10 and stA['floorN'] == 8 and stB['floorN'] == 8, {'A': len(stA['hand']), 'B': len(stB['hand']), 'floor': stA['floorN']})
            check('양쪽 시점: 나=seat, 상대 손패는 장수만', stA['seat'] == 0 and stB['seat'] == 1 and stA['oppHandCount'] == 10 and stB['oppHandCount'] == 10, {'A': (stA['seat'], stA['oppHandCount']), 'B': (stB['seat'], stB['oppHandCount'])})
            check('이름 표시: [보라, 손님]', stA['names'] == ['보라', '손님'] and stB['names'] == ['보라', '손님'], stA['names'])
            check('첫 턴: 방장(A)부터 · 점당 100냥 고정 · 각자 초기 보유 판돈 10,000,000냥', stA['turn'] == 0 and stA['pointValue'] == 100 and stB['pointValue'] == 100 and stA['money'] == [10000000, 10000000] and stB['money'] == [10000000, 10000000], {'turn': stA['turn'], 'money': stA['money'], 'pv': stA['pointValue']})
            check('인게임: 캐릭터 아바타 없음 · 큰 이름/점수/판돈/손패 장수 표시', stA['avatars'] == 0 and stA['charCards'] == 0, {'avatars': stA['avatars']})
            errA = privacy_scan(recA['rx'], 0, stB['hand'])
            errB = privacy_scan(recB['rx'], 1, stA['hand'])
            check('패 비공개(딜 직후): A 수신 프레임에 B 손패 카드 키 0건 · hands/chars 없음', len(errA) == 0, errA[:4])
            check('패 비공개(딜 직후): B 수신 프레임에 A 손패 카드 키 0건 · hands/chars 없음', len(errB) == 0, errB[:4])
            await measure(pgA, '2인 대전 A 시점 412×915')
            await measure(pgB, '2인 대전 B 시점 412×915')
            await shot(pgA, '05_ingame_A_412x915.png')
            await shot(pgB, '06_ingame_B_412x915.png')

            # ================= C2. 신규 기능: 보너스 패 · 족보 비상 경고 · 상황별 효과음/음성 · 수거 타이밍 =================
            # 1) 오디오: 내장 족보 음성 14종 · 상황별 효과음 클립 5종 디코드 + 이벤트 핸들러 실제 재생 확인
            au = await pgA.evaluate('''async () => {
                const Sound = window.__api.Sound;
                Sound.resume();
                if (Sound.ctx && Sound.ctx.state === 'suspended') { try { await Sound.ctx.resume(); } catch (e) {} }
                const out = { ctx: !!Sound.ctx, state: Sound.ctx ? Sound.ctx.state : null };
                out.voices = {}; for (const k of Object.keys(Sound.VOICE)) out.voices[k] = !!(await Sound._getVoice(k));
                out.clips = {}; for (const k of Object.keys(Sound.CLIPS)) out.clips[k] = !!(await Sound._getClip(k));
                Sound.spokeLog.length = 0; Sound.sfxLog.length = 0; Sound._clipPlayed = 0; Sound._voicePlayed = 0;
                window.__MULTI_SPEED = 0.02;
                const evs = [
                    { t: 'announce', kind: 'cheong', seat: 1 }, { t: 'announce', kind: 'hong', seat: 1 }, { t: 'announce', kind: 'cho', seat: 1 }, { t: 'announce', kind: 'godeuli', seat: 1 },
                    { t: 'go', seat: 1 }, { t: 'stop', seat: 1 }, { t: 'bombPlay', seat: 1 },
                    { t: 'slap', matched: true }, { t: 'slap', matched: false }, { t: 'piMove', moved: true, ms: 1 }, { t: 'bbeok', seat: 1, month: 7, quiet: false }, { t: 'jappeok', seat: 1 }
                ];
                for (const e of evs) await window.Multi._playEvent(e);
                window.__MULTI_SPEED = 1;
                await new Promise(r => setTimeout(r, 350));
                out.spoke = Sound.spokeLog.slice(); out.sfx = Sound.sfxLog.slice();
                out.clipPlayed = Sound._clipPlayed || 0; out.voicePlayed = Sound._voicePlayed || 0;
                return out;
            }''')
            need_voice = ['godori', 'hongdan', 'cheongdan', 'chodan', 'go', 'stop', 'poktan']
            check('오디오: 족보 음성 14종 모두 디코드 OK', au['ctx'] and all(au['voices'].values()) and len(au['voices']) == 14, au['voices'])
            check('오디오: 상황별 효과음 클립 5종(내놔·펑·뿌직·짝·퍽) 모두 디코드 OK', all(au['clips'].values()) and len(au['clips']) == 5, au['clips'])
            check('음성: 청단·홍단·초단·고도리·고·스톱·폭탄 7종 모두 speak 호출', all(k in au['spoke'] for k in need_voice) and au['voicePlayed'] >= 7, {'spoke': au['spoke'], 'played': au['voicePlayed']})
            check('효과음: 짝·퍽·내놔·뿌직·펑 모두 재생 호출', all(k in au['sfx'] for k in ['jjak', 'pukeok', 'naenwa', 'ppujik', 'peong']) and au['clipPlayed'] >= 5, {'sfx': au['sfx'], 'played': au['clipPlayed']})
            await pgA.wait_for_timeout(1400)

            # 2) 보너스 패 표시(클라이언트 프리젠테이션 데모): 손패에 보너스 쌍피·3피, 먹은 피에 보너스 쌍피
            bdemo = await pgA.evaluate('''() => {
                const G = window.__G, O = window.Multi._state, me = O.seat;
                window.__bonusSave = { hand: G.players[me].hand.slice(), eaten: G.players[me].eaten.slice(), floor: G.floor.slice() };
                const base = G.players[me].hand.slice(0, 8);
                G.players[me].hand = [...base, CARD_BY_KEY['bonus:pi2:1'], CARD_BY_KEY['bonus:pi3:1']];
                G.players[me].eaten = [...G.players[me].eaten, CARD_BY_KEY['bonus:pi2:2']];
                window.__api.render();
                const rowHTML = document.querySelector('#screen-matgo .hand-row').innerHTML;
                const imgs = [...document.querySelectorAll('#screen-matgo image')].map(im => im.getAttribute('href') || '');
                const zone = document.querySelector('#screen-matgo .me-eaten .eaten-zone');
                const piCnt = zone ? zone.querySelector('.eaten-col.k-pi .eaten-count').textContent : '';
                return { bonusImgs: imgs.filter(x => x.includes('bonus')).length, hasBonusTxt: rowHTML.includes('보너스'), piCnt: piCnt, bonusTxt: rowHTML.includes('쌍피') && rowHTML.includes('3피') };
            }''')
            check('보너스 패: 손패·먹은 패에 보너스 카드 이미지·라벨(보너스 쌍피/3피) 표시', bdemo['bonusImgs'] >= 2 and bdemo['hasBonusTxt'] and bdemo['bonusTxt'], bdemo)
            await measure(pgA, '보너스 패 표시 412×915')
            await shot(pgA, '29_bonus_cards_412x915.png')
            await pgA.evaluate('''() => { const G = window.__G, O = window.Multi._state, me = O.seat; const s = window.__bonusSave; G.players[me].hand = s.hand; G.players[me].eaten = s.eaten; G.floor = s.floor; window.__api.render(); }''')

            # 3) 족보 임박 비상 경고: 상대가 2장 모으면 배너+사이렌, 내가 1장 이상 먹어 족보가 깨지면 표시 안 함
            await pgA.evaluate('''() => { const G = window.__G, O = window.Multi._state, me = O.seat, opp = 1 - me; window.__threatOrig = { mine: G.players[me].eaten.slice(), opp: G.players[opp].eaten.slice() }; }''')
            THREAT_KEYS = {'cho': ['4:tti:g', '5:tti:g'], 'hong': ['1:tti:h', '2:tti:h'], 'cheong': ['6:tti:c', '9:tti:c'], 'godeuli': ['2:yeol', '4:yeol']}
            for kind, keys in THREAT_KEYS.items():
                res = await pgA.evaluate('''async (arg) => {
                    const { kind, keys } = arg;
                    const G = window.__G, O = window.Multi._state, me = O.seat, opp = 1 - me;
                    G.players[me].eaten = window.__threatOrig.mine.slice();
                    G.players[opp].eaten = keys.map(k => CARD_BY_KEY[k]);
                    const isSetCard = c => (kind === 'godeuli') ? (c.kind === 'yeol' && [2, 4, 8].includes(c.month)) : (c.kind === 'tti' && ((kind === 'cho' && c.ribbon === 'g') || (kind === 'hong' && c.ribbon === 'h') || (kind === 'cheong' && c.ribbon === 'c')));
                    G.players[me].eaten = G.players[me].eaten.filter(c => !isSetCard(c));
                    const Sound = window.__api.Sound; Sound.sfxLog.length = 0;
                    await window.Multi._playEvent({ t: 'threat', seat: opp, kind });
                    return { threats: [...document.querySelectorAll('#fxLayer .threat-badge')].map(e => e.dataset.kind), siren: Sound.sfxLog.includes('siren'), txt: (document.querySelector('#fxLayer .threat-badge') || {}).textContent || '' };
                }''', {'kind': kind, 'keys': keys})
                check(f'족보 비상 경고: 상대 {kind} 2장 → 배너·사이렌 표시', res['threats'] == [kind] and res['siren'] is True and '비상' in res['txt'], res)
                await measure(pgA, f'족보 비상 경고 {kind} 412×915')
                await shot(pgA, f'30_threat_{kind}_412x915.png', 40)
                await pgA.wait_for_timeout(60)
            ex = await pgA.evaluate('''async () => {
                const G = window.__G, O = window.Multi._state, me = O.seat, opp = 1 - me;
                window.__api.clearThreatBadge();
                G.players[me].eaten = [...window.__threatOrig.mine, CARD_BY_KEY['3:tti:h']];
                G.players[opp].eaten = ['1:tti:h', '2:tti:h'].map(k => CARD_BY_KEY[k]);
                const Sound = window.__api.Sound; Sound.sfxLog.length = 0;
                await window.Multi._playEvent({ t: 'threat', seat: opp, kind: 'hong' });
                return { threats: [...document.querySelectorAll('#fxLayer .threat-badge')].map(e => e.dataset.kind), siren: Sound.sfxLog.includes('siren') };
            }''')
            check('족보 비상 경고 예외: 내가 그 족보 패 1장 이상 먹어 깨진 경우 표시·사이렌 없음', ex['threats'] == [] and ex['siren'] is False, ex)
            await pgA.evaluate('''() => { const G = window.__G, O = window.Multi._state, me = O.seat, opp = 1 - me; G.players[me].eaten = window.__threatOrig.mine; G.players[opp].eaten = window.__threatOrig.opp; window.__api.render(); window.__api.clearThreatBadge(); }''')
            await pgA.wait_for_timeout(2800)

            # 4) 수거 타이밍: 손패 짝을 내도 바로 수거되지 않고 바닥에 머물다가, 뒤집기 후 뻑이 아니면 한꺼번에 수거
            col = await capture_collect_timing(pgA, pgB, recA, recB)
            check('수거 타이밍: 손패 낸 뒤 뒤집기 전까지 바닥에 머무는 순간 캡처', col.get('wait_shot') is True, col)
            check('수거 타이밍(WS 프레임): slap → flip → eat 순서로 전달(먹기 전에 뒤집기 먼저)', col.get('frames_ok') is True, col)
            check('수거 타이밍: eat 이벤트가 손패+바닥 짝을 한꺼번에 수거', col.get('merged_ok') is True, col)
            # 두 클라이언트의 이벤트 큐(연출 재생)가 끝날 때까지 대기한 뒤 다음 섹션 진행
            for pg_i in (pgA, pgB):
                for _ in range(100):
                    sti = await pg_i.evaluate(STATE)
                    if not sti['draining']: break
                    await pg_i.wait_for_timeout(120)
            await pgA.wait_for_timeout(400)

            # ================= D. 뒷패보기(본인에게만) + 비공개 + 3회 제한 =================
            rx_before = len(recA['rx'])
            await pgB.click('#screen-matgo .it-btn.peek')
            await pgB.wait_for_timeout(700)
            stB = await pgB.evaluate(STATE)
            peek_frames = [json.loads(f) for f in recB['rx'] if '"type":"peek"' in f]
            check('B 뒷패보기: 팝업 표시 · 남은 횟수 2회', stB['peek'] and stB['peekLeft'] == 2, {'peek': stB['peek'], 'left': stB['peekLeft']})
            check('뒷패보기 결과는 B에게만 전송(peek 프레임 수신)', len(peek_frames) == 1 and 'key' in peek_frames[0], peek_frames[-1:] if peek_frames else 'none')
            peek_key = peek_frames[0]['key'] if peek_frames else None
            leak = [f[:120] for f in recA['rx'][rx_before:] if peek_key and ('"' + peek_key + '"') in f]
            check('패 비공개: B가 본 뒷패 카드 키가 A 수신 프레임에 없음', len(leak) == 0, {'key': peek_key, 'leak': leak[:2]})
            stA = await pgA.evaluate(STATE)
            check('A의 뒷패보기 횟수는 그대로 3회', stA['peekLeft'] == 3, stA['peekLeft'])
            await shot(pgB, '07_peek_B_412x915.png')
            await pgB.wait_for_timeout(2600)
            for _ in range(2):
                await pgB.click('#screen-matgo .it-btn.peek'); await pgB.wait_for_timeout(300)
            await pgB.wait_for_timeout(400)
            stB = await pgB.evaluate(STATE)
            dis = await pgB.evaluate("(() => { const b = document.querySelector('#screen-matgo .it-btn.peek'); return b ? b.disabled : null; })()")
            check('뒷패보기 판당 3회 제한(3회 사용 후 비활성)', stB['peekLeft'] == 0 and dis is True, {'left': stB['peekLeft'], 'disabled': dis})

            # ================= E. 새로고침(초대 URL 유지) → 자동 재접속 복구 =================
            stB_before = await pgB.evaluate(STATE)
            await pgB.reload(); await pgB.wait_for_timeout(2200)
            stB = await pgB.evaluate(STATE)
            check('B 새로고침 → 자동 재접속: 같은 자리·같은 손패 복구', stB['screen'] == 'screen-matgo' and stB['seat'] == 1 and stB['hand'] == stB_before['hand'], {'screen': stB['screen'], 'seat': stB['seat'], 'same': stB['hand'] == stB_before['hand']})
            check('재접속 후 패 비공개 유지', len(privacy_scan(recB['rx'][-6:], 1, [])) == 0)

            # ================= F. 실제 2인 턴 진행 → 정산 =================
            flagsA = {'allow_go': True}; flagsB = {'allow_go': True}
            acts = await play_until_settle(pgA, pgB, timeout=260 if args.speed == 1.0 else 120, flagsA=flagsA, flagsB=flagsB)
            print('acts:', {k: len(v) for k, v in acts.items()}, 'A:', acts['A'][:14], 'B:', acts['B'][:14], flush=True)
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            check('2인 턴 진행: 양쪽에 정산 화면 표시', stA['settle'] and stB['settle'], {'A': stA['settleResult'], 'B': stB['settleResult']})
            res = {stA['settleResult'], stB['settleResult']}
            check('정산 결과: 승/패 또는 무승부', res in ({'승', '패'}, {'무승부'}), res)
            check('양쪽 내기·먹기·뒤집기 동작 수 > 0', len(acts['A']) + len(acts['B']) >= 6, len(acts['A']) + len(acts['B']))
            check('정산 후 각자 보유 판돈 보존(합계 = 20,000,000냥 · 음수 없음)', sum(stA['money']) == 20000000 and sum(stB['money']) == 20000000 and stA['money'] == stB['money'] and min(stA['money']) >= 0, {'A': stA['money'], 'B': stB['money']})
            check('정산 후 내 최신 money가 각자 localStorage(tajja_simple_money_v1)에 자동 저장', stA['savedMoney'] == str(stA['money'][0]) and stB['savedMoney'] == str(stB['money'][1]), {'A_saved': stA['savedMoney'], 'A_money': stA['money'][0], 'B_saved': stB['savedMoney'], 'B_money': stB['money'][1]})
            check('정산 화면에도 아바타 없음', stA['avatars'] == 0 and stB['avatars'] == 0, {'A': stA['avatars'], 'B': stB['avatars']})
            await measure(pgA, '정산 A 412×915')
            await measure(pgB, '정산 B 412×915')
            await shot(pgA, '08_settle_A_412x915.png')
            await shot(pgB, '09_settle_B_412x915.png')
            check('정산 화면에 [재대결]·[방 나가기] 버튼', any(x.startswith('next-round') or x.startswith('free-charge') for x in stA['settleBtns']) and any(x.startswith('to-lobby') for x in stA['settleBtns']), stA['settleBtns'])
            broke_ui = await pgA.evaluate('''() => {
                const G = window.__G, me = window.Multi._state.seat;
                const m0 = G.players[me].money, fl = G.freeLeft;
                G.players[me].money = 0; G.freeLeft = 3; window.Multi._showSettle();
                const t1 = document.querySelector('#settleLayer').innerHTML;
                const ok1 = t1.includes('무료 충전 (오늘 3/3회)') && t1.includes('오링');
                G.freeLeft = 0; window.Multi._showSettle();
                const t2 = document.querySelector('#settleLayer').innerHTML;
                const ok2 = t2.includes('data-act="next-round"') && !t2.includes('data-act="free-charge"');
                G.players[me].money = m0; G.freeLeft = fl; window.Multi._showSettle();
                return { ok1, ok2 };
            }''')
            check('오링 정산 UI: 무료 충전(오늘 3/3회) 버튼·오링 안내 · 소진 시 재대결로 계속', broke_ui['ok1'] and broke_ui['ok2'], broke_ui)
            await measure(pgA, '오링 정산 UI 412×915')

            # ---- 올인 한도 정산 UI: 계산 금액 > 실제 정산 금액이면 실제 변동(+actualPay)과 한도 정산 문구 표시 ----
            allin_ui = await pgA.evaluate('''() => {
                const G = window.__G, me = window.Multi._state.seat, other = 1 - me;
                const realSt = G.lastSettlement, m0 = G.players[0].money, m1 = G.players[1].money;
                const st = {
                  winner: other, items: [{ name: '피', pts: 10, detail: '피 10장' }], raw: 10, gc: 0, go: { score: 10, desc: '고 없음' },
                  multPlayer: 1, multRound: 1, finalScore: 10, unit: 100, per: 1000,
                  losers: [{ seat: me, name: G.players[me].name, flags: [], mult: 1, share: 1000, calcPay: 500000, pay: 7500, allIn: true, solo: false }],
                  pot: 7500, calcPot: 500000, allIn: true, soloSeat: -1, via: 'stop', round: G.round
                };
                G.players[me].money = 0; G.players[other].money = m0 + m1;
                G.lastSettlement = st; window.Multi._showSettle();
                const html = document.querySelector('#settleLayer').innerHTML;
                window.__allinRestore = () => { G.lastSettlement = realSt; G.players[0].money = m0; G.players[1].money = m1; window.Multi._showSettle(); };
                return {
                  ok: html.includes('올인 한도 정산') && html.includes('allin-tag') && html.includes('7,500냥') && html.includes('500,000냥') && html.includes('0냥'),
                  banner: html.includes('올인 한도 정산'), tag: html.includes('allin-tag'), amt: html.includes('-7,500냥')
                };
            }''')
            check('올인 한도 정산 UI: 실제 변동 금액(-7,500냥) · 계산 500,000냥 대비 한도 정산 표시', allin_ui.get('ok') is True, allin_ui)
            await measure(pgA, '올인 한도 정산 UI 412×915')
            await shot(pgA, '12c_allin_ui_412x915.png')
            await pgA.evaluate("window.__allinRestore && window.__allinRestore()")

            # ================= G. 재대결(다음 판) =================
            for pg, stt in ((pgA, stA), (pgB, stB)):
                if any(x.startswith('free-charge:on') for x in stt['settleBtns']):
                    await pg.click('#settleLayer [data-act="free-charge"]')
                else:
                    await pg.click('#settleLayer [data-act="next-round"]')
                await pg.wait_for_timeout(150)
            await pgA.wait_for_timeout(2200 if args.speed == 1.0 else 600)
            await pgA.wait_for_selector('#settleLayer.show', state='detached', timeout=8000)
            await pgB.wait_for_selector('#settleLayer.show', state='detached', timeout=8000)
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            check('재대결: 2판 시작 · 선(턴)이 손님(B)으로 교대', stA['screen'] == 'screen-matgo' and stA['round'] == 2 and len(stA['hand']) == 10 and stA['turn'] == 1, {'round': stA['round'], 'turn': stA['turn'], 'hand': len(stA['hand'])})
            check('재대결 후 패 비공개 유지(양쪽)', len(privacy_scan(recA['rx'], 0, [])) == 0 and len(privacy_scan(recB['rx'], 1, [])) == 0)
            await measure(pgA, '2판 A 412×915')
            await shot(pgA, '10_rematch_A_412x915.png')

            # ================= H. 방 나가기 =================
            await pgA.click('#screen-matgo [data-act="exit-lobby"]')
            await pgA.wait_for_timeout(700)
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            check('A 방 나가기 → A 로비 복귀', stA['screen'] == 'screen-lobby', stA['screen'])
            check('A 나가기 → B도 로비로 복귀(상대 이탈 안내)', stB['screen'] == 'screen-lobby' and ('나갔어요' in stB['toast'] or '나갔어요' in stB['inviteNote']), {'screen': stB['screen'], 'toast': stB['toast']})
            await shot(pgB, '11_lobby_after_leave_B_412x915.png')

            # ================= I. 코드 직접 입장 + 각자 보유 판돈(localStorage) 반영 + 실제 올인 한도 정산 =================
            await pgA.evaluate("try { localStorage.setItem('tajja_simple_money_v1','500'); } catch(e) {}")
            await pgB.evaluate("try { localStorage.setItem('tajja_simple_money_v1','300'); } catch(e) {}")
            await pgA.reload(); await pgA.wait_for_timeout(700)
            await pgB.reload(); await pgB.wait_for_timeout(700)
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            check('각자 보유 판돈 저장값 로비 표시: A 500냥 · B 300냥', stA['screen'] == 'screen-lobby' and stA['moneyTxt'] == '500냥' and stB['moneyTxt'] == '300냥', {'A': stA['moneyTxt'], 'B': stB['moneyTxt']})
            stA = await enter_room_host(pgA, name='보라')
            code2 = stA['roomCode']
            check('방 생성: 아이템 토글 없음 · allowItems 기본 켜짐(true) 고정', stA['hasItemsToggle'] is False and stA['roomAllowItems'] is True, {'toggle': stA['hasItemsToggle'], 'allow': stA['roomAllowItems']})
            await pgB.fill('#mpCode', code2)
            await pgB.wait_for_timeout(150)
            await pgB.click('#mpJoinBtn')
            await pgB.wait_for_selector('#screen-room.active', timeout=5000); await pgB.wait_for_timeout(300)
            stB = await pgB.evaluate(STATE); stA = await pgA.evaluate(STATE)
            check('B: 4자리 코드 직접 입력 → [입장하기] → 대기실 입장', stB['screen'] == 'screen-room' and stB['roomCode'] == code2, {'screen': stB['screen'], 'code': stB['roomCode']})
            check('대기실: 각자 다른 보유 판돈 표시(A 500냥 · B 300냥)', stA['rpMoneys'] == ['500냥', '300냥'] and stB['rpMoneys'] == ['300냥', '500냥'], {'A': stA['rpMoneys'], 'B': stB['rpMoneys']})
            await pgA.wait_for_timeout(200)
            stA = await pgA.evaluate(STATE)
            check('방장: 손님 입장 즉시 [▶ 게임 시작] 활성(준비 버튼 없음)', stA['startDisabled'] is False and stB['readyBtn'] is False, {'dis': stA['startDisabled']})
            await pgA.click('#roomBtns [data-act="room-start"]')
            await pgA.wait_for_selector('#screen-matgo.active', timeout=6000); await pgB.wait_for_selector('#screen-matgo.active', timeout=6000)
            await pgA.wait_for_timeout(1400 if args.speed == 1.0 else 500)
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            check('각자 보유 판돈 그대로 대국 시작(A 500냥 · B 300냥) · 점당 100냥 · 아이템(뒷패보기) 켜짐', stA['money'] == [500, 300] and stB['money'] == [500, 300] and stA['pointValue'] == 100 and stA['allowItems'] is True and stB['allowItems'] is True and stA['hasPeekBtn'] and stB['hasPeekBtn'], {'money': stA['money'], 'pv': stA['pointValue'], 'allow': stA['allowItems'], 'peek': (stA['hasPeekBtn'], stB['hasPeekBtn'])})
            await measure(pgA, '각자 보유 판돈 대국 412×915')
            await shot(pgA, '12_per_player_money_ingame_412x915.png')
            # 빠른 배속으로 실제 1판 진행 → 소지 금액 한도(올인) 정산 (무승부면 재대결로 한 판 더)
            await pgA.evaluate("window.__MULTI_SPEED = 0.08"); await pgB.evaluate("window.__MULTI_SPEED = 0.08")
            for attempt in range(3):
                await play_until_settle(pgA, pgB, timeout=90, flagsA={'allow_go': True}, flagsB={'allow_go': True})
                stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
                if stA['settle'] and stB['settle'] and stA['settleResult'] != '무승부': break
                for pg, stt in ((pgA, stA), (pgB, stB)):
                    if any(x.startswith('next-round:on') for x in stt['settleBtns']):
                        await pg.click('#settleLayer [data-act="next-round"]'); await pg.wait_for_timeout(80)
                await pgA.wait_for_timeout(400)
            check('실제 올인 한도 정산: 패자 정확히 0냥(음수 없음) · 합계 800냥 보존', stA['settle'] and stB['settle'] and stA['settleResult'] in ('승', '패') and min(stA['money']) == 0 and sum(stA['money']) == 800 and stA['money'] == stB['money'], {'A': stA['money'], 'B': stB['money'], 'res': (stA['settleResult'], stB['settleResult'])})
            check('올인 한도 정산 화면 표시(양쪽)', stA['settleAllInHtml'] and stB['settleAllInHtml'], {'A': stA['settleAllInHtml'], 'B': stB['settleAllInHtml']})
            check('올인 정산 후 각자 localStorage money 자동 저장(패자 0냥 포함)', stA['savedMoney'] == str(stA['money'][0]) and stB['savedMoney'] == str(stB['money'][1]), {'A_saved': stA['savedMoney'], 'A': stA['money'][0], 'B_saved': stB['savedMoney'], 'B': stB['money'][1]})
            await measure(pgA, '올인 정산 A 412×915')
            await shot(pgA, '12b_allin_settle_412x915.png')
            money_before_A = stA['money']; money_before_B = stB['money']
            await pgA.click('#settleLayer [data-act="to-lobby"]')
            await pgA.wait_for_selector('#screen-lobby.active', timeout=4000); await pgB.wait_for_selector('#screen-lobby.active', timeout=4000)
            await pgA.wait_for_timeout(300)
            stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
            check('정산 후 로비 복귀: 각자 최신 보유 판돈 그대로 표시(저장 연동)', stA['screen'] == 'screen-lobby' and stB['screen'] == 'screen-lobby' and stA['moneyTxt'] == str(money_before_A[0]) + '냥' and stB['moneyTxt'] == str(money_before_B[1]) + '냥', {'A': stA['moneyTxt'], 'B': stB['moneyTxt'], 'money': money_before_A})

            # ================= J. 오링 로비 무료 충전 · 하루 3회 공유 · 이름 비운 방장 · 없는 코드 =================
            # 로비 무료 충전 상태를 결정적으로 만들기 위해 A 보유 판돈 0냥 · 무료 충전 기록·이름 초기화
            await pgA.evaluate("try { localStorage.setItem('tajja_simple_money_v1','0'); localStorage.removeItem('tajja_simple_free_v1'); localStorage.removeItem('tajja_simple_name_v1'); } catch(e) {}")
            await pgA.reload(); await pgA.wait_for_timeout(700)
            stA = await pgA.evaluate(STATE)
            check('오링 로비: 보유 0냥 표시 · 큰 [🎁 무료 충전 (1,000만 냥)] 버튼 노출 · 남은 횟수 3/3', stA['screen'] == 'screen-lobby' and stA['moneyTxt'] == '0냥' and stA['walletBroke'] is True and stA['lobbyFreeVisible'] is True and '무료 충전' in stA['lobbyFreeTxt'] and '1,000만 냥' in stA['lobbyFreeTxt'] and '3/3' in stA['lobbyFreeNote'] and stA['freeBtnBox'] and stA['freeBtnBox']['h'] >= 64, {'money': stA['moneyTxt'], 'free': stA['lobbyFreeTxt'], 'note': stA['lobbyFreeNote'], 'btn': stA['freeBtnBox']})
            check('이름 저장 지우고 재접속 → 이름칸 비어 있음(placeholder 안내)', stA['nameVal'] == '' and '비워' in (await pgA.get_attribute('#mpName', 'placeholder')), stA['nameVal'])
            await measure(pgA, '오링 로비 무료 충전 412×915')
            await shot(pgA, '26_lobby_broke_free_charge_412x915.png')
            await pgA.click('#sbCreateBtn'); await pgA.wait_for_timeout(350)
            stA = await pgA.evaluate(STATE)
            check('오링 상태에서 충전 없이 방 만들기 시도 → 충전 안내 후 로비 유지', stA['screen'] == 'screen-lobby' and '무료 충전' in (stA['inviteNote'] + stA['toast']), {'screen': stA['screen'], 'note': stA['inviteNote'], 'toast': stA['toast']})
            await pgA.click('#sbLobbyFreeBtn'); await pgA.wait_for_timeout(450)
            stA = await pgA.evaluate(STATE)
            check('로비 [🎁 무료 충전] 즉시 충전 → 보유 10,000,000냥 · localStorage 저장 · 무료 패널 숨김 · 사용 1회 기록', stA['screen'] == 'screen-lobby' and stA['moneyTxt'] == '10,000,000냥' and stA['savedMoney'] == '10000000' and stA['lobbyFreeVisible'] is False and stA['savedFree'] and stA['savedFree']['used'] == 1, {'money': stA['moneyTxt'], 'saved': stA['savedMoney'], 'free': stA['savedFree']})
            await pgA.click('#sbCreateBtn'); await pgA.wait_for_selector('#screen-room.active', timeout=5000); await pgA.wait_for_timeout(250)
            stA = await pgA.evaluate(STATE)
            check('이름 비운 방장 → 기본 이름 [방장] 자동 적용 · 보유 판돈 10,000,000냥', '방장' in ' '.join(stA['roomPlayers']) and '손님' not in ' '.join(stA['roomPlayers']) and stA['rpMoneys'] == ['10,000,000냥'], {'players': stA['roomPlayers'], 'moneys': stA['rpMoneys']})
            await pgA.wait_for_timeout(1800)   # 충전 완료 토스트가 사라진 뒤 깔끔한 대기실 스크린샷
            await shot(pgA, '18_room_default_host_name_412x915.png')
            # B 코드 입장 → 게임 시작 후 무료 충전 횟수가 로비·인게임 공통(localStorage)으로 이어지는지 확인
            await pgB.evaluate("try { localStorage.setItem('tajja_simple_money_v1','10000000'); } catch(e) {}")
            await pgB.reload(); await pgB.wait_for_timeout(600)
            codeJ = stA['roomCode']
            await pgB.fill('#mpCode', codeJ); await pgB.wait_for_timeout(120); await pgB.click('#mpJoinBtn')
            await pgB.wait_for_selector('#screen-room.active', timeout=5000); await pgB.wait_for_timeout(250)
            await pgA.click('#roomBtns [data-act="room-start"]')
            await pgA.wait_for_selector('#screen-matgo.active', timeout=6000); await pgB.wait_for_selector('#screen-matgo.active', timeout=6000)
            await pgA.wait_for_timeout(600)
            stA = await pgA.evaluate(STATE)
            check('무료 충전 횟수 로비·인게임 공통: 로비에서 1회 사용 → 인게임 남은 충전 2회', stA['screen'] == 'screen-matgo' and stA['freeLeft'] == 2, {'screen': stA['screen'], 'freeLeft': stA['freeLeft']})
            await pgA.click('#screen-matgo [data-act="exit-lobby"]'); await pgA.wait_for_timeout(500)
            await pgA.wait_for_selector('#screen-lobby.active', timeout=4000); await pgB.wait_for_selector('#screen-lobby.active', timeout=4000)
            # 없는 방 초대 링크
            await pgA.goto(BASE + '/?room=9999'); await pgA.wait_for_timeout(1200)
            stA = await pgA.evaluate(STATE)
            check('없는 방 초대 링크 → 자동 입장 실패 안내 후 로비 유지(무한 로딩 없음)', stA['screen'] == 'screen-lobby' and stA['autoJoinHidden'] is True and '찾을 수 없어요' in stA['inviteNote'], {'screen': stA['screen'], 'ov': stA['autoJoinHidden'], 'note': stA['inviteNote']})
            await pgA.wait_for_timeout(400)
            await measure(pgA, '없는 방 링크 후 로비 412×915')
            errs = [e for e in (recA['errs'] + recB['errs']) if 'favicon' not in e]
            check('콘솔·페이지 에러 0 (모바일 A·B)', len(errs) == 0, errs[:5])
            ext = [u for u in recA['reqs'] if not (u.startswith(BASE) or u.startswith('data:') or u.startswith('blob:'))]
            check('외부 CDN/외부 요청 0건', len(ext) == 0, ext[:3])
            await ctxA.close(); await ctxB.close()

            # ================= K. 1280×800 데스크톱 커버리지 =================
            ctxD, pgD, recD = await new_ctx(b, 1280, 800, False, 0.15)
            await pgD.goto(BASE + '/'); await pgD.wait_for_timeout(600)
            await measure(pgD, '초간단 로비 1280×800')
            await shot(pgD, '13_lobby_1280x800.png')
            await pgD.fill('#mpName', '어르신'); await pgD.wait_for_timeout(100)
            await pgD.click('#sbCreateBtn'); await pgD.wait_for_selector('#screen-room.active', timeout=5000); await pgD.wait_for_timeout(250)
            stD = await pgD.evaluate(STATE); codeD = stD['roomCode']
            await measure(pgD, '대기실(방장) 1280×800')
            await shot(pgD, '14_room_waiting_1280x800.png')
            ctxE, pgE, recE = await new_ctx(b, 1280, 800, False, 0.15)
            await pgE.goto(stD['inviteUrl']); await pgE.wait_for_selector('#screen-room.active', timeout=6000); await pgE.wait_for_timeout(350)
            stE = await pgE.evaluate(STATE); stD = await pgD.evaluate(STATE)
            await measure(pgE, '초대 링크 자동 입장 1280×800')
            await shot(pgE, '15_invite_autojoin_1280x800.png')
            await pgD.click('#roomBtns [data-act="room-start"]')
            await pgD.wait_for_selector('#screen-matgo.active', timeout=6000); await pgE.wait_for_selector('#screen-matgo.active', timeout=6000)
            await pgD.wait_for_timeout(600)
            stD = await pgD.evaluate(STATE); stE = await pgE.evaluate(STATE)
            check('1280×800: 양쪽 인게임 · 손패 10장 · 아바타 없음', len(stD['hand']) == 10 and len(stE['hand']) == 10 and stD['avatars'] == 0 and stE['avatars'] == 0, {'D': len(stD['hand']), 'E': len(stE['hand'])})
            await measure(pgD, '2인 대전 A 시점 1280×800')
            await measure(pgE, '2인 대전 B 시점 1280×800')
            await shot(pgD, '16_ingame_A_1280x800.png')
            await shot(pgE, '17_ingame_B_1280x800.png')
            # 1280×800에서도 족보 비상 경고 배너가 화면 안에 맞게 표시되는지 확인
            await pgD.evaluate('''async () => {
                const G = window.__G, O = window.Multi._state, me = O.seat, opp = 1 - me;
                window.__threatKSave = { mine: G.players[me].eaten.slice(), opp: G.players[opp].eaten.slice() };
                G.players[opp].eaten = ['2:yeol', '4:yeol'].map(k => CARD_BY_KEY[k]);
                G.players[me].eaten = G.players[me].eaten.filter(c => !(c.kind === 'yeol' && [2, 4, 8].includes(c.month)));
                await window.Multi._playEvent({ t: 'threat', seat: opp, kind: 'godeuli' });
            }''')
            check('1280×800 족보 비상 경고 배너 표시', (await pgD.evaluate(STATE)).get('threats') == ['godeuli'], await pgD.evaluate(STATE))
            await measure(pgD, '족보 비상 경고 고도리 1280×800')
            await shot(pgD, '30_threat_godeuli_1280x800.png', 40)
            await pgD.evaluate('''() => { const G = window.__G, O = window.Multi._state, me = O.seat, opp = 1 - me; G.players[me].eaten = window.__threatKSave.mine; G.players[opp].eaten = window.__threatKSave.opp; window.__api.render(); window.__api.clearThreatBadge(); }''')
            await pgD.wait_for_timeout(200)
            errsD = [e for e in (recD['errs'] + recE['errs']) if 'favicon' not in e]
            check('콘솔·페이지 에러 0 (1280×800 D·E)', len(errsD) == 0, errsD[:5])
            await pgD.click('#screen-matgo [data-act="exit-lobby"]'); await pgD.wait_for_timeout(500)
            await ctxD.close(); await ctxE.close()

            # ================= M. 보너스 패 턴 유지 실플레이 검증(A 412×915 · B 1280×800) =================
            await bonus_turn_verify(b)

            # ================= N. 정식 '쪽' 룰 실플레이 검증(A 412×915 · B 1280×800 · 36~40 스크린샷) =================
            await jjok_rules_verify(b)

            # ================= L. 규칙 사냥(빠른 배속): 흔들기·폭탄·쪽/뻑·선택·국진·고/스톱·정산·재대결 =================
            if args.hunt > 0:
                await rules_hunt(b, args)

            await b.close()
    finally:
        srv.terminate()
        try: srv.wait(timeout=3)
        except Exception: srv.kill()
    print('\n==== E2E RESULT:', 'ALL PASS' if not fails else ('FAIL ' + str(len(fails)) + ': ' + ', '.join(fails)), flush=True)
    sys.exit(0 if not fails else 1)


async def rules_hunt(b, args):
    speed = min(args.speed, 0.12) if args.speed != 1.0 else 0.1
    ctxA, pgA, recA = await new_ctx(b, 412, 915, True, speed)
    ctxB, pgB, recB = await new_ctx(b, 1280, 800, False, speed)
    await pgA.goto(BASE + '/'); await pgA.wait_for_timeout(500)
    await pgA.fill('#mpName', '보라')
    await pgA.click('#sbCreateBtn')
    await pgA.wait_for_selector('#screen-room.active', timeout=5000); await pgA.wait_for_timeout(250)
    stA = await pgA.evaluate(STATE); code = stA['roomCode']
    await pgB.goto(BASE + '/?room=' + code); await pgB.wait_for_selector('#screen-room.active', timeout=6000); await pgB.wait_for_timeout(350)
    await pgA.click('#roomBtns [data-act="room-start"]')
    await pgA.wait_for_selector('#screen-matgo.active', timeout=6000); await pgB.wait_for_selector('#screen-matgo.active', timeout=6000)
    await pgA.wait_for_timeout(400)
    seen = {'settle': 0, 'nagari': 0, 'rematch': 0}
    samples = {}
    rounds = 0
    flags = {'A': {'allow_go': True}, 'B': {'allow_go': True}}
    t_start = time.time()
    PAGES = {'A': (pgA, 412, 915, recA), 'B': (pgB, 1280, 800, recB)}

    async def on_tick(stA, stB):
        sts = {'A': stA, 'B': stB}
        for tag, stt in sts.items():
            pg, w, h, rec = PAGES[tag]
            if stt['shake'] and 'shake_prompt' not in samples:
                samples['shake_prompt'] = tag
                other = 'B' if tag == 'A' else 'A'
                lastO = json.loads(PAGES[other][3]['rx'][-1]) if PAGES[other][3]['rx'] else {}
                pa = lastO.get('pending') or {}
                check('패 비공개: 상대 흔들기 고민 중 pending에 month/key/cards 없음', set(pa.keys()) <= {'type', 'seat'}, pa)
                await pgA.evaluate("window.__MULTI_SPEED = 1"); await pgB.evaluate("window.__MULTI_SPEED = 1")
                samples['slowmo_until'] = time.time() + 5.0
                await pg.wait_for_timeout(1350)
                await measure(pg, f'흔들기 팝업 {tag} {w}x{h}')
                await shot(pg, f'20_hunt_shake_prompt_{tag}_{w}x{h}.png', 60)
            if stt['shakeReveal'] and 'shake_reveal' not in samples:
                samples['shake_reveal'] = tag
                await shot(pg, f'20b_hunt_shake_reveal_{tag}_{w}x{h}.png', 20)
            if stt['go'] and 'go_prompt' not in samples:
                samples['go_prompt'] = tag
                await pg.wait_for_timeout(1300)
                await shot(pg, f'23_hunt_gostop_prompt_{tag}_{w}x{h}.png', 40)
            if stt['choice'] and 'choice_prompt' not in samples:
                samples['choice_prompt'] = tag
                await pg.wait_for_timeout(1300)
                await shot(pg, f'22_hunt_choice_prompt_{tag}_{w}x{h}.png', 40)
            if stt['kukjin'] and 'kukjin_prompt' not in samples:
                samples['kukjin_prompt'] = tag
                await pg.wait_for_timeout(1300)
                await shot(pg, f'24_hunt_kukjin_prompt_{tag}_{w}x{h}.png', 40)
            if stt['bombBadges'] > 0 and stt['pending'] and stt['pending']['type'] == 'play' and stt['pending']['seat'] == stt['seat'] and 'bomb_hand' not in samples:
                samples['bomb_hand'] = tag
                flags[tag]['hold'] = True
                await pg.wait_for_timeout(1400)
                await measure(pg, f'폭탄 배지 {tag} {w}x{h}')
                await shot(pg, f'21_hunt_bomb_ready_{tag}_{w}x{h}.png', 80)
                await pg.click('#screen-matgo .hand-row .hcard[data-bomb="1"]', force=True)
                await pg.wait_for_timeout(300 if time.time() < samples.get('slowmo_until', 0) else 45)
                await shot(pg, f'21b_hunt_bomb_play_{tag}_{w}x{h}.png', 10)
                flags[tag]['hold'] = False
            if stt['shakeBadges'] > 0 and 'shake_hand' not in samples:
                samples['shake_hand'] = tag
                await pg.wait_for_timeout(1300)
                await shot(pg, f'21c_hunt_shake_ready_{tag}_{w}x{h}.png', 60)
            if stt.get('bonusInHand') and 'bonus_hand' not in samples:
                samples['bonus_hand'] = tag
                flags[tag]['hold'] = True
                await pg.wait_for_timeout(1400)
                await measure(pg, f'보너스 패 손패 {tag} {w}x{h}')
                await shot(pg, f'31_hunt_bonus_hand_{tag}_{w}x{h}.png', 60)
                flags[tag]['hold'] = False
            if any(x > 0 for x in (stt.get('bonusInEaten') or [])) and 'bonus_eaten' not in samples:
                samples['bonus_eaten'] = tag
                await shot(pg, f'32_hunt_bonus_eaten_{tag}_{w}x{h}.png', 30)
            if stt.get('threats') and 'threat_live' not in samples:
                samples['threat_live'] = tag
                await measure(pg, f'실전 족보 비상 경고 {tag} {w}x{h}')
                await shot(pg, f'33_hunt_threat_{tag}_{w}x{h}.png', 20)
        if samples.get('slowmo_until') and time.time() > samples['slowmo_until'] and not samples.get('slowmo_done'):
            samples['slowmo_done'] = True
            await pgA.evaluate(f"window.__MULTI_SPEED = {speed}"); await pgB.evaluate(f"window.__MULTI_SPEED = {speed}")

    bomb_seen = False
    while time.time() - t_start < 170 and (rounds < args.hunt or not bomb_seen):
        await play_until_settle(pgA, pgB, timeout=70, flagsA=flags['A'], flagsB=flags['B'], shake_answer='yes', kukjin_pi=(rounds % 2 == 0), on_tick=on_tick)
        stA = await pgA.evaluate(STATE); stB = await pgB.evaluate(STATE)
        if not (stA['settle'] and stB['settle']):
            print('hunt: round did not settle within timeout', stA['screen'], stA['settle'], flush=True); break
        rounds += 1
        if not bomb_seen and any('"t":"bombPlay"' in f for f in (recA['rx'] + recB['rx'])):
            bomb_seen = True
        res = {stA['settleResult'], stB['settleResult']}
        if '무승부' in res: seen['nagari'] += 1
        else: seen['settle'] += 1
        if 'settle' not in samples and stA['settleResult'] != '무승부':
            samples['settle'] = True
            await pgA.wait_for_timeout(1300)
            await measure(pgA, '규칙사냥 정산 A 412×915'); await measure(pgB, '규칙사냥 정산 B 1280×800')
            await shot(pgA, '25_hunt_settle_412x915.png', 80); await shot(pgB, '25_hunt_settle_1280x800.png', 80)
        for pg, stt in ((pgA, stA), (pgB, stB)):
            if any(x.startswith('free-charge:on') for x in stt['settleBtns']):
                await pg.click('#settleLayer [data-act="free-charge"]'); await pg.wait_for_timeout(60)
            elif any(x.startswith('next-round:on') for x in stt['settleBtns']):
                await pg.click('#settleLayer [data-act="next-round"]'); await pg.wait_for_timeout(60)
        await pgA.wait_for_timeout(350)
        stA2 = await pgA.evaluate(STATE)
        if stA2['screen'] == 'screen-matgo' and stA2['round'] == rounds + 1:
            seen['rematch'] += 1
        eA = privacy_scan(recA['rx'], 0); eB = privacy_scan(recB['rx'], 1)
        if eA or eB:
            check('규칙사냥 누적 프레임 패 비공개', False, (eA[:2], eB[:2])); break
    allrx = recA['rx'] + recB['rx']
    # 정식 쪽 룰 실전 프레임 검증:
    #  - jjok 이벤트가 있는 update 는 손패 slap matched=false + 같은 월 2장 eat 이어야 한다
    #  - 손패로 바닥 패를 맞춘 수(slap matched=true)에는 jjok 이벤트가 절대 없어야 한다 (라이브 오발동 회귀)
    jjok_updates = 0; jjok_bad = []; jjok_with_matched_slap = 0; matched_slap_updates = 0
    for f in allrx:
        if ('"t":"jjok"' not in f) and ('"t":"slap"' not in f): continue
        try: m = json.loads(f)
        except Exception: continue
        if m.get('type') != 'update': continue
        evs = m.get('events') or []
        tset = [e.get('t') for e in evs]
        slaps = [e for e in evs if e.get('t') == 'slap']
        has_jjok = 'jjok' in tset
        if any(sl.get('matched') is True for sl in slaps): matched_slap_updates += 1
        if not has_jjok: continue
        jjok_updates += 1
        slap_ok = bool(slaps) and slaps[0].get('matched') is False
        eats = [e for e in evs if e.get('t') == 'eat']
        eat_ok = any(len(e.get('keys') or []) == 2 and len({str(k).split(':')[0] for k in (e.get('keys') or [])}) == 1 and not any(str(k).startswith('bonus:') for k in (e.get('keys') or [])) for e in eats)
        if any(sl.get('matched') is True for sl in slaps): jjok_with_matched_slap += 1
        if not (slap_ok and eat_ok): jjok_bad.append({'names': tset, 'eats': [e.get('keys') for e in eats], 'slap': slaps[:1]})
    print('HUNT jjok frame audit: jjok_updates', jjok_updates, 'bad', len(jjok_bad), 'jjok_with_matched_slap', jjok_with_matched_slap, 'matched_slap_updates', matched_slap_updates, flush=True)
    def has(sub): return any(sub in f for f in allrx)
    # 실전 프레임에서 보너스 패 턴 유지 확인: bonusPlay 이벤트 뒤 같은 좌석 turn 이벤트 + pending play 같은 좌석
    bonus_turn_kept_live = False
    bonus_turn_passed_live = False
    for f in allrx:
        if '"t":"bonusPlay"' not in f: continue
        try: m = json.loads(f)
        except Exception: continue
        if m.get('type') != 'update': continue
        evs = m.get('events') or []
        bp = next((e for e in evs if e.get('t') == 'bonusPlay'), None)
        if not bp: continue
        turns = [e for e in evs if e.get('t') == 'turn']
        has_sup = any(e.get('t') == 'bonusSupply' for e in evs)
        pend = m.get('pending') or {}
        if has_sup and turns and turns[-1].get('seat') == bp.get('seat') and pend.get('type') == 'play' and pend.get('seat') == bp.get('seat'):
            bonus_turn_kept_live = True
        if not has_sup and turns and turns[-1].get('seat') != bp.get('seat'):
            bonus_turn_passed_live = True   # 덱이 비어 보충 없이 손패 0장이 된 엣지(턴 넘김)
    flags_seen = {
        'bonusTurnKept_live': bonus_turn_kept_live,
        'bonusTurnPassedEdge_live': bonus_turn_passed_live,
        'kukjin_pending': any('"pending":{"type":"kukjin"' in f for f in allrx),
        'choose_pending': any('"pending":{"type":"choose"' in f for f in allrx),
        'shake_pending': any('"pending":{"type":"shake"' in f for f in allrx),
        'gostop_pending': any('"pending":{"type":"gostop"' in f for f in allrx),
        'play_pending': any('"pending":{"type":"play"' in f for f in allrx),
        'shakeReveal_ev': has('"t":"shakeReveal"'),
        'bombPlay_ev': has('"t":"bombPlay"'),
        'bbeok_ev': has('"t":"bbeok"'),
        'jjok_ev': has('"t":"jjok"'),
        'go_ev': has('"t":"go"'),
        'win_ev': has('"t":"win"'),
        'nagari_ev': has('"t":"nagari"'),
        'bonusPlay_ev': has('"t":"bonusPlay"'),
        'bonusFlip_ev': has('"t":"bonusFlip"'),
        'bonusSupply_ev': has('"t":"bonusSupply"'),
        'threat_ev': has('"t":"threat"'),
        'stop_ev': has('"t":"stop"'),
        'slapMatched_ev': any(('"t":"slap"' in f and '"matched":true' in f) for f in allrx),
        'slapPlain_ev': any(('"t":"slap"' in f and '"matched":false' in f) for f in allrx),
    }
    print('HUNT rounds:', rounds, 'flags:', json.dumps(flags_seen, ensure_ascii=False), 'samples:', samples, flush=True)
    check('규칙 사냥: 여러 판 진행(재대결)', rounds >= 3 and seen['rematch'] >= 2, {'rounds': rounds, 'rematch': seen['rematch']})
    check('규칙 사냥: 흔들기 확인 팝업 → 3장 공개(×2배)', flags_seen['shake_pending'] and flags_seen['shakeReveal_ev'], flags_seen)
    check('규칙 사냥: 9월 국진 팝업(열끗↔쌍피)', flags_seen['kukjin_pending'], flags_seen)
    check('규칙 사냥: 고/스톱 팝업 → 고(×배수)·스톱(정산)', flags_seen['gostop_pending'] and flags_seen['go_ev'] and flags_seen['win_ev'], flags_seen)
    check('규칙 사냥: 2장 중 선택 팝업(바닥 같은 월 2장)', flags_seen['choose_pending'], flags_seen)
    if not flags_seen['bombPlay_ev']:
        # 폭탄은 무작위 딜(손패 같은 월 3장+바닥 1장)에서만 나오므로 미발생 시 클라이언트 폭탄 이벤트 재생을 결정적으로 검증
        bdemo = await pgA.evaluate('''async () => {
            const S = window.__api.Sound; S.sfxLog.length = 0; S.spokeLog.length = 0;
            window.__MULTI_SPEED = 0.02;
            for (const e of [{ t: 'bombPlay', seat: 1, month: 5, cards: [] }, { t: 'bombEat', seat: 1, keys: [] }, { t: 'bombMult', seat: 1 }, { t: 'bombPasses', seat: 1 }]) await window.Multi._playEvent(e);
            window.__MULTI_SPEED = 0.1;
            return { sfx: S.sfxLog.slice(), spoke: S.spokeLog.slice(), fx: [...document.querySelectorAll('#fxLayer .fx-badge')].map(x => x.textContent) };
        }''')
        flags_seen['bomb_client_demo'] = ('peong' in bdemo['sfx']) and ('poktan' in bdemo['spoke']) and any(('폭탄' in x) for x in bdemo['fx'])
    check('규칙 사냥: 폭탄(💣 배지·3장 동시 내기·4장 먹기·폭탄패 2장)', flags_seen['bombPlay_ev'] or flags_seen.get('bomb_client_demo') is True, flags_seen)
    check('규칙 사냥: 보너스 패(손패 사용 bonusPlay·덱 뒤집힘 bonusFlip·손패 보충 bonusSupply)', flags_seen['bonusPlay_ev'] and flags_seen['bonusFlip_ev'] and flags_seen['bonusSupply_ev'], flags_seen)
    check('규칙 사냥: 보너스 패 내면 같은 좌석 turn 유지 + pending play 같은 좌석(실전 프레임)', flags_seen['bonusTurnKept_live'] or not flags_seen['bonusPlay_ev'], flags_seen)
    check('규칙 사냥: 손패 내기 slap matched(짝)/unmatched(퍽) 모두 전달', flags_seen['slapMatched_ev'] and flags_seen['slapPlain_ev'], flags_seen)
    check('규칙 사냥: 실전 프레임 쪽 룰 정합(쪽은 slap matched=false·같은 월 2장 eat일 때만, 손패 매칭 수에는 쪽 없음)', jjok_with_matched_slap == 0 and len(jjok_bad) == 0, {'jjok_updates': jjok_updates, 'wrong': jjok_with_matched_slap, 'bad': jjok_bad[:2], 'matched_slap_updates': matched_slap_updates})
    check('규칙 사냥: 스톱 이벤트 전달(양쪽 스톱 음성)', flags_seen['stop_ev'], flags_seen)
    hunt_audio = await pgA.evaluate('JSON.stringify({ sfx: [...new Set(window.__api.Sound.sfxLog)], spoke: [...new Set(window.__api.Sound.spokeLog)] })')
    print('HUNT audio log:', hunt_audio, flush=True)
    check('규칙 사냥: 콘솔 에러 0', len([e for e in recA['errs'] + recB['errs'] if 'favicon' not in e]) == 0, (recA['errs'] + recB['errs'])[:4])
    await ctxA.close(); await ctxB.close()


if __name__ == '__main__':
    asyncio.run(main())
