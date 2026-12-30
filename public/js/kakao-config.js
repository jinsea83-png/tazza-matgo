/* ============================================================
   타짜의 한판 (19+) — 카카오톡 공유 설정 (한 곳에서 관리)
   - 카카오 앱: 진구니 맞고 (앱 ID 1717545) · 엔터테인먼트 · Jinguni Studio
   - JavaScript 키는 클라이언트 SDK용 공개 키입니다 (카카오 디벨로퍼스에서 도메인 제한 적용).
     새 키로 교체하거나 도메인을 추가할 때는 이 파일의 값만 바꾸면 됩니다.
   - 등록 도메인(카카오 디벨로퍼스 > JavaScript SDK 도메인 + 제품 링크 관리 웹 도메인):
       https://tazza-matgo.onrender.com  (기존 Render 배포)
       https://matgo.jinguni.com         (Cloudflare Workers 배포 · 커스텀 도메인)
     ※ 새 도메인이 생기면 카카오 디벨로퍼스에도 함께 등록해야 Kakao.Share 가 동작합니다.
       미등록 도메인·SDK 차단·오프라인에서는 자동으로 OS 공유 시트 → 링크 복사로 넘어갑니다.
   - Kakao SDK 스크립트는 페이지 로드 때 불러오지 않고, [카톡으로 초대하기]를 처음 누를 때
     1회만 지연 로드합니다 (초기 로딩 외부 요청 0 유지 · 차단 환경에서도 앱은 정상 동작).
   ============================================================ */
window.TAZZA_KAKAO = {
  APP_NAME: '진구니 맞고',
  APP_ID: 1717545,
  JS_KEY: '182184382750d1e247fd0024c6822b4e',
  SDK_URL: 'https://t1.kakaocdn.net/kakao_js_sdk/2.8.5/kakao.min.js',
  SDK_INTEGRITY: 'sha384-v6JKY3z4FUkWq21oZDHZe74YvuPk/WUrVLrDHTBojHXClOSa3iXy7sCXPY1jkFbj',
  REGISTERED_DOMAINS: ['https://tazza-matgo.onrender.com', 'https://matgo.jinguni.com'],
  SHARE: {
    title: '🎴 타짜의 한판 — 한 판 붙으실래요?',
    desc: '진구니 맞고 · 방 코드 {code} · 누르면 바로 입장',
    button: '🎴 바로 입장하기'
  }
};
