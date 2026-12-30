/* ============================================================
   타짜의 한판 (19+) — 카톡으로 초대하기 (초기 선행 로드 + 클릭 동기 호출 + 3단 폴백)
     0) 페이지 초기 로드 직후 Kakao JS SDK 2.8.5 를 async 로 미리 불러오고 Kakao.init(JS_KEY) 까지 끝내 둔다.
        (오프라인·차단 환경에서도 조용히 무시 — 앱 동작에는 전혀 영향 없음)
     1) [카톡으로 초대하기] 클릭 시 SDK 가 이미 준비(sdkReady())돼 있으면, .then()/await 비동기 체인을 거치지 않고
        클릭 핸들러의 같은 호출 스택에서 '동기적으로' Kakao.Share.sendDefault(...) 를 호출한다.
        → 모바일 Chrome 에서 user activation 이 만료돼 카톡 공유창(kakaolink://)이 뜨지 않던 문제 해결.
     2) SDK 가 아직 로드 중이거나 실패/미지원이면 기존 폴백: navigator.share(OS 공유 시트) → 원탭 링크 복사 + 큰 토스트.
   - 초대 URL 은 항상 ?room=<6자리>&t=<비밀 토큰> 포맷(호출자가 만들어 넘긴다).
   - 설정 값은 js/kakao-config.js (window.TAZZA_KAKAO) 한 곳에 모여 있습니다.
   ============================================================ */
(function () {
  'use strict';
  const CFG = window.TAZZA_KAKAO || {};
  let sdkPromise = null;
  let preloadPromise = null;

  /* Kakao JS SDK 2.8.5 는 Kakao.init() 전에는 window.Kakao.Share 가 없다(init 때 Share/Auth/API 등이 붙음).
     그래서 '로드됨'은 init 함수 존재로, '공유 가능'은 Share 존재로 나눠 판정한다. */
  function sdkLoaded() { return !!(window.Kakao && typeof window.Kakao.init === 'function'); }
  function sdkReady() { return !!(window.Kakao && window.Kakao.Share); }

  /* Kakao JS SDK 1회 로드 (실패/차단 시 4초 안에 포기 · 비동기) */
  function loadSdk() {
    if (sdkLoaded()) return Promise.resolve(true);
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise((resolve) => {
      if (!CFG.SDK_URL) return resolve(false);
      let done = false;
      const finish = (ok) => { if (done) return; done = true; resolve(!!ok && sdkLoaded()); };
      try {
        const s = document.createElement('script');
        s.src = CFG.SDK_URL;
        s.async = true;
        // SRI(integrity)는 공식 HTTPS 도메인에서만 검사 (localhost·http 개발/검증 환경은 서명 없는 로드)
        if (CFG.SDK_INTEGRITY && location.protocol === 'https:') { s.integrity = CFG.SDK_INTEGRITY; s.crossOrigin = 'anonymous'; }
        s.onload = () => finish(true);
        s.onerror = () => finish(false);
        setTimeout(() => finish(false), 4000);
        document.head.appendChild(s);
      } catch (e) { finish(false); }
    }).catch(() => false);
    return sdkPromise;
  }

  /* Kakao.init(JS_KEY) — 동기 함수. 이미 초기화됐으면 그대로 사용 */
  function initKakao() {
    try {
      if (!sdkLoaded()) return false;
      if (window.Kakao.isInitialized && window.Kakao.isInitialized()) return sdkReady();
      window.Kakao.init(CFG.JS_KEY);
      return sdkReady();
    } catch (e) { return false; }
  }

  /* 페이지 초기 로드 직후 1회 선행 로드 + 사전 init (성공/실패 모두 조용히 · 앱 동작과 무관) */
  function preload() {
    if (preloadPromise) return preloadPromise;
    if (sdkReady()) { preloadPromise = Promise.resolve(true); return preloadPromise; }
    preloadPromise = loadSdk()
      .then((ok) => (ok ? (sdkReady() || initKakao()) : false))
      .catch(() => false);
    return preloadPromise;
  }

  /* 이미 로드된 SDK 를 보장하고 초기화 (수동 호출용) */
  function ensureKakao() {
    if (sdkReady()) return Promise.resolve(true);
    if (sdkLoaded()) return Promise.resolve(initKakao());
    return loadSdk().then((ok) => (ok ? initKakao() : false)).catch(() => false);
  }

  /* 카카오 기본 피드 템플릿 — 초대 링크(?room=6자리&t=토큰)가 mobile/PC 모두에서 그대로 열린다 */
  function buildTemplate(code, url) {
    const S = CFG.SHARE || {};
    const desc = String(S.desc || '').replace('{code}', code || '');
    const imageUrl = location.origin + '/icon_512.png';
    const link = { mobileWebUrl: url, webUrl: url };
    return {
      objectType: 'feed',
      content: { title: S.title || '타짜의 한판', description: desc, imageUrl, imageWidth: 512, imageHeight: 512, link },
      buttons: [{ title: S.button || '바로 입장하기', link: { mobileWebUrl: url, webUrl: url } }]
    };
  }

  function trySystemShare(code, url) {
    if (typeof navigator === 'undefined' || !navigator.share) return Promise.resolve({ ok: false, reason: 'nosys' });
    try {
      const S = CFG.SHARE || {};
      return Promise.resolve(navigator.share({ title: S.title || '타짜의 한판', text: '진구니 맞고 초대 · 방 코드 ' + code, url }))
        .then(() => ({ ok: true, via: 'system' }))
        .catch((err) => ({ ok: false, reason: (err && err.name === 'AbortError') ? 'abort' : 'system' }));
    } catch (e) { return Promise.resolve({ ok: false, reason: 'system' }); }
  }

  /* 2단 폴백 체인(SDK 미준비 시): OS 공유 시트 → 원탭 링크 복사 + 큰 토스트 */
  function shareFallback(code, url) {
    return trySystemShare(code, url).then((r2) => {
      if (r2.ok) return r2;
      if (r2.reason === 'abort') return { ok: false, via: 'cancelled' };   // 사용자가 공유 시트를 닫음
      const msg = '초대 링크를 복사했어요!\n카톡에 붙여 넣어 보내세요';
      if (window.Multi && window.Multi.copyText) {
        return Promise.resolve(window.Multi.copyText(url, msg, true)).then((copied) => ({ ok: !!copied, via: 'copy' }));
      }
      return { ok: false, via: 'nocopy' };
    });
  }

  /* SDK 가 준비돼 있으면 '지금 이 호출 스택에서' Kakao.Share.sendDefault 를 동기 호출.
     준비 안 됨(로드 중·실패·미지원)이면 null 을 돌려 폴백으로 넘긴다. */
  function tryKakaoSync(code, url) {
    if (!sdkReady() && sdkLoaded()) initKakao();   // init 도 동기 함수
    if (!sdkReady()) return null;
    try {
      const ret = window.Kakao.Share.sendDefault(buildTemplate(code, url));
      if (ret && typeof ret.then === 'function') {
        // 호출 자체는 이미 동기 완료. 거부(도메인 미등록 등)만 비동기로 후처리해 기존 폴백 체인으로 넘긴다.
        ret.then(() => { }, () => { shareFallback(code, url); });
      }
      return { ok: true, via: 'kakao' };
    } catch (err) {
      return { ok: false, reason: 'kakao', error: err };
    }
  }

  /* 공개 API: 항상 Promise 를 돌려주되, SDK 가 준비돼 있으면 sendDefault 는 반환 전에 동기적으로 호출 완료 */
  function share(code, url) {
    const sync = tryKakaoSync(code, url);
    if (sync && sync.ok) return Promise.resolve(sync);
    return shareFallback(code, url);
  }

  window.Invite = {
    share, buildTemplate, preload,
    _tryKakaoSync: tryKakaoSync,
    _ensureKakao: ensureKakao, _loadSdk: loadSdk,
    _isReady: sdkReady, _isLoaded: sdkLoaded,
    _resetForTest: () => { sdkPromise = null; preloadPromise = null; }
  };

  /* 페이지 로드 직후 선행 로드 시작 (DOM 준비 후 · async · 실패해도 조용히 무시) */
  function boot() { try { preload(); } catch (e) { } }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
})();
