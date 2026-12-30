/* ============================================================
   타짜의 한판 (19+) — 수익화 설계 (UI/훅만 · 결제 SDK 미연동)
   - window.TAZZA_AD.AD_ENABLED = false (숨김 플래그) → 기본 비노출, 기존 플레이 방해 0
   - true 로 켜면:
       · 5판마다 전면 광고(#adLayer)가 정산 화면 뒤에 뜬다  (onRoundFinish 훅)
       · 설정(⚙) 팝업의 [광고 제거] 카드는 PAY_ENABLED=true 이고 결제·영수증 검증이 연동된 뒤에만 보인다
   - [보안 메모 · tajza_ad_free_v1 우회]
       지금 '광고 제거' 여부는 브라우저 localStorage['tajza_ad_free_v1'] === '1' 로만 판단한다.
       클라이언트 저장소는 사용자가 얼마든 바꿀 수 있으므로(개발자도구로 '1' 저장 → 광고 무료 제거) 권위 값이 될 수 없다.
       · 광고를 실제로 켜기 전에는 AD_ENABLED=false 기본값을 그대로 둔다.
       · 광고 제거를 실제로 판매할 때는 결제 영수증(스토어 영수증 / PG 승인번호)을 서버에서 검증하고,
         서버(계정·DO 지갑)가 '광고 제거' 권한을 기록해 내려주는 값으로만 판단해야 한다.
         클라이언트가 보낸 광고 제거 플래그·영수증 문자열을 그대로 신뢰하면 안 된다.
       · 서버 영수증 검증으로 전환하기 전까지는 grantAdFree() 가 DEV_GRANT=false 로 막혀 있어
         실제 판매·지급 경로로 쓸 수 없다.
   ============================================================ */
window.TAZZA_AD = {
  AD_ENABLED: false,          // 숨김 플래그 · 기본 비노출
  PAY_ENABLED: false,         // 결제 SDK + 서버 영수증 검증 연동 전까지 판매·지급 비노출
  DEV_GRANT: false,           // 개발용 로컬 지급(grantAdFree) 허용 여부 · 배포값은 항상 false
  AD_EVERY_ROUNDS: 5,         // 5판마다 전면 광고
  REMOVE_AD_PRICE_KRW: 3900,  // 광고 제거 (3,900원)
  AD_FREE_KEY: 'tajza_ad_free_v1',
  ROUND_COUNT_KEY: 'tajza_ad_round_count_v1'
};

window.Monetization = (function () {
  'use strict';
  function cfg() { return window.TAZZA_AD || {}; }
  function enabled() { return !!cfg().AD_ENABLED; }
  function payEnabled() { return !!cfg().PAY_ENABLED; }
  /* 개발용 로컬 캐시 — 실제 판매 시에는 서버가 영수증을 검증해 내려준 권한으로 대체한다 */
  function adFree() { try { return localStorage.getItem(cfg().AD_FREE_KEY || 'tajza_ad_free_v1') === '1'; } catch (e) { return false; } }
  function priceText() { return '광고 제거 (' + Number(cfg().REMOVE_AD_PRICE_KRW || 3900).toLocaleString('ko-KR') + '원)'; }
  function every() { return Math.max(1, Number(cfg().AD_EVERY_ROUNDS) || 5); }

  let _count = null;
  function count() {
    if (_count !== null) return _count;
    try { _count = Math.max(0, parseInt(localStorage.getItem(cfg().ROUND_COUNT_KEY || 'tajza_ad_round_count_v1'), 10) || 0); } catch (e) { _count = 0; }
    return _count;
  }
  function saveCount(n) {
    _count = Math.max(0, n | 0);
    try { localStorage.setItem(cfg().ROUND_COUNT_KEY || 'tajza_ad_round_count_v1', String(_count)); } catch (e) { }
    return _count;
  }

  /* 설정 팝업의 광고 카드 표시/숨김 (AD_ENABLED=false 이면 언제나 숨김 · 판매 버튼은 PAY_ENABLED=true 일 때만) */
  function refreshUI() {
    const show = enabled() && !adFree();
    const card = document.getElementById('adCard'); if (card) card.hidden = !(show && payEnabled());
    const btn = document.getElementById('adRemoveBtn'); if (btn) btn.textContent = priceText();
    const note = document.getElementById('adNote');
    if (note) note.textContent = show ? ('매 ' + every() + '판마다 전면 광고가 표시돼요') : '';
    if (!enabled()) hideInterstitial();
    return show;
  }

  function showInterstitial(n) {
    const layer = document.getElementById('adLayer'); if (!layer) return false;
    layer.innerHTML = `<div class="ad-modal panel" role="dialog" aria-label="광고">
        <div class="ad-tag">광고</div>
        <div class="ad-title">🎬 잠깐 광고</div>
        <div class="ad-sub">${every()}판마다 표시되는 광고예요${n ? ' · 지금 ' + n + '판째' : ''}</div>
        <div class="ad-slot" id="adSlot" aria-hidden="true"></div>
        ${payEnabled() ? `<button class="ad-buy-btn" data-act="ad-remove">${priceText()}</button>` : ''}
        <button class="ad-close-btn" data-act="ad-close">광고 닫고 계속하기</button>
      </div>`;
    layer.classList.add('show');
    return true;
  }
  function hideInterstitial() { const l = document.getElementById('adLayer'); if (l) l.classList.remove('show'); }

  /* 판 종료 훅 — 온라인 대전 정산 화면이 처음 뜰 때 1회 호출된다 (multi.js showOnlineSettle) */
  function onRoundFinish(round) {
    const n = saveCount(count() + 1);
    if (!enabled() || adFree()) return false;
    if (n % every() === 0) { showInterstitial(n); return true; }
    return false;
  }

  /* [광고 제거] 구매 — 결제 SDK·서버 영수증 검증을 연결한 뒤 이 함수에서 결제를 시작한다.
     지금은 판매 경로가 없으므로(PAY_ENABLED=false) 어떤 권한도 지급하지 않는다. */
  function removeAds() { return false; }
  /* 개발·검증 전용: 로컬 캐시에 광고 제거 표시 (DEV_GRANT=true 일 때만 동작 · 배포값 false) */
  function grantAdFree() {
    if (!cfg().DEV_GRANT) return false;
    try { localStorage.setItem(cfg().AD_FREE_KEY || 'tajza_ad_free_v1', '1'); } catch (e) { }
    hideInterstitial(); refreshUI();
    return true;
  }
  function setEnabled(v) { cfg().AD_ENABLED = !!v; refreshUI(); return enabled(); }
  function resetCounter() { saveCount(0); }

  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    const a = el.dataset.act;
    if (a === 'ad-close') { hideInterstitial(); }
    else if (a === 'ad-remove') { removeAds(); }
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refreshUI); else refreshUI();

  return {
    enabled, payEnabled, adFree, priceText, every, count, refreshUI,
    onRoundFinish, showInterstitial, hideInterstitial, removeAds, grantAdFree,
    setEnabled, resetCounter, _saveCount: saveCount, _config: cfg
  };
})();
