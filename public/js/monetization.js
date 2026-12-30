/* ============================================================
   타짜의 한판 (19+) — 수익화 자리 설계 (UI/훅만 · 결제 SDK 미연동)
   - window.TAZZA_AD.AD_ENABLED = false (숨김 플래그) → 기본 비노출, 기존 플레이 방해 0
   - true 로 켜면:
       · 5판마다 전면 광고 자리(#adLayer)가 정산 화면 뒤에 뜬다  (onRoundFinish 훅)
       · 설정(⚙) 팝업에 [광고 제거 (3,900원)] 버튼 자리가 보인다  (결제 SDK 미연동 · 안내만)
   - 광고 제거를 실제로 판매할 때: RAZOR/결제 버튼에 결제 SDK를 붙이고
     결제 성공 시 Monetization.grantAdFree() 를 호출하면 됩니다.
   ============================================================ */
window.TAZZA_AD = {
  AD_ENABLED: false,          // 숨김 플래그 · 기본 비노출
  AD_EVERY_ROUNDS: 5,         // 5판마다 전면 광고 자리
  REMOVE_AD_PRICE_KRW: 3900,  // 광고 제거 (3,900원)
  AD_FREE_KEY: 'tajza_ad_free_v1',
  ROUND_COUNT_KEY: 'tajza_ad_round_count_v1'
};

window.Monetization = (function () {
  'use strict';
  function cfg() { return window.TAZZA_AD || {}; }
  function enabled() { return !!cfg().AD_ENABLED; }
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

  /* 설정 팝업의 광고 카드 표시/숨김 (AD_ENABLED=false 이면 언제나 숨김) */
  function refreshUI() {
    const show = enabled() && !adFree();
    const card = document.getElementById('adCard'); if (card) card.hidden = !show;
    const btn = document.getElementById('adRemoveBtn'); if (btn) btn.textContent = priceText();
    const note = document.getElementById('adNote');
    if (note) note.textContent = show ? ('매 ' + every() + '판마다 전면 광고가 나와요 · 결제 연동은 준비 중') : '';
    if (!enabled()) hideInterstitial();
    return show;
  }

  function showInterstitial(n) {
    const layer = document.getElementById('adLayer'); if (!layer) return false;
    layer.innerHTML = `<div class="ad-modal panel" role="dialog" aria-label="광고">
        <div class="ad-tag">광고 자리</div>
        <div class="ad-title">🎬 전면 광고</div>
        <div class="ad-sub">${every()}판마다 이 자리에 전면 광고가 표시돼요${n ? ' · 지금 ' + n + '판째' : ''}</div>
        <div class="ad-slot" aria-hidden="true">AD SLOT</div>
        <button class="ad-buy-btn" data-act="ad-remove">${priceText()}</button>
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

  /* [광고 제거 (3,900원)] 자리 — 결제 SDK 미연동: 지금은 안내만 */
  function removeAds() { if (window.toast) toast(priceText() + ' · 결제는 준비 중이에요', { ms: 2600 }); return false; }
  function grantAdFree() { try { localStorage.setItem(cfg().AD_FREE_KEY || 'tajza_ad_free_v1', '1'); } catch (e) { } hideInterstitial(); refreshUI(); }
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
    enabled, adFree, priceText, every, count, refreshUI,
    onRoundFinish, showInterstitial, hideInterstitial, removeAds, grantAdFree,
    setEnabled, resetCounter, _saveCount: saveCount, _config: cfg
  };
})();
