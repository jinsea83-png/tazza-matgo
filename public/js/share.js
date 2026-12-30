/* ============================================================
   타짜의 한판 (19+) — 카톡으로 초대하기 (1탭 공유 + 3단 폴백)
     1) Kakao.Share.sendDefault  (Kakao JS SDK 지연 로드 → Kakao.init(JS_KEY) → 피드 템플릿)
     2) navigator.share          (모바일 OS 공유 시트 · 카톡 앱이 있으면 카톡 선택 가능)
     3) 원탭 링크 복사 + 큰 토스트 (Kakao SDK 미로드·실패·미등록 도메인·PC 등)
   - 설정 값은 js/kakao-config.js (window.TAZZA_KAKAO) 한 곳에 모여 있습니다.
   ============================================================ */
(function () {
  'use strict';
  const CFG = window.TAZZA_KAKAO || {};
  let sdkPromise = null;

  /* Kakao JS SDK 2.8.5 는 Kakao.init() 전에는 window.Kakao.Share 가 없다(init 때 Share/Auth/API 등이 붙음).
     그래서 '로드됨'은 init 함수 존재로, '공유 가능'은 Share 존재로 나눠 판정한다. */
  function sdkLoaded() { return !!(window.Kakao && typeof window.Kakao.init === 'function'); }
  function sdkReady() { return !!(window.Kakao && window.Kakao.Share); }

  /* Kakao JS SDK 1회 지연 로드 (실패/차단 시 4초 안에 포기하고 폴백으로) */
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
        if (CFG.SDK_INTEGRITY && location.protocol === 'https:') { s.integrity = CFG.SDK_INTEGRITY; s.crossOrigin = 'anonymous'; }        s.onload = () => finish(true);
        s.onerror = () => finish(false);
        setTimeout(() => finish(false), 4000);
        document.head.appendChild(s);
      } catch (e) { finish(false); }
    }).catch(() => false);
    return sdkPromise;
  }

  /* Kakao.init(JS_KEY) — 이미 초기화됐으면 그대로 사용 */
  function ensureKakao() {
    return loadSdk().then((ok) => {
      if (!ok || !window.Kakao) return false;
      try {
        if (window.Kakao.isInitialized && window.Kakao.isInitialized()) return sdkReady();
        window.Kakao.init(CFG.JS_KEY);
        return sdkReady() && !!(window.Kakao.isInitialized && window.Kakao.isInitialized());
      } catch (e) { return false; }
    });
  }

  /* 카카오 기본 피드 템플릿 — 초대 링크(?room=XXXX)가 mobile/PC 모두에서 그대로 열린다 */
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

  function tryKakao(code, url) {
    return ensureKakao().then((ok) => {
      if (!ok) return { ok: false, reason: 'sdk' };
      if (!window.Kakao.Share) return { ok: false, reason: 'kakao' };
      try {
        const ret = window.Kakao.Share.sendDefault(buildTemplate(code, url));
        return Promise.resolve(ret).then(() => ({ ok: true, via: 'kakao' })).catch((err) => ({ ok: false, reason: 'kakao', error: err }));
      } catch (err) { return { ok: false, reason: 'kakao', error: err }; }
    });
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

  /* 3단 폴백 체인: 카카오 → OS 공유 → 링크 복사 + 큰 토스트 */
  function share(code, url) {
    return tryKakao(code, url).then((r) => {
      if (r.ok) return r;
      return trySystemShare(code, url).then((r2) => {
        if (r2.ok) return r2;
        if (r2.reason === 'abort') return { ok: false, via: 'cancelled' };   // 사용자가 공유 시트를 닫음
        const msg = '초대 링크를 복사했어요!\n카톡에 붙여 넣어 보내세요';
        if (window.Multi && window.Multi.copyText) {
          return Promise.resolve(window.Multi.copyText(url, msg, true)).then((copied) => ({ ok: !!copied, via: 'copy' }));
        }
        return { ok: false, via: 'nocopy' };
      });
    });
  }

  window.Invite = {
    share, buildTemplate,
    _ensureKakao: ensureKakao, _loadSdk: loadSdk,
    _resetForTest: () => { sdkPromise = null; }
  };
})();
