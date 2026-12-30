/* ============================================================
   타짜의 한판 (19+) — Cloudflare Workers 진입점 (worker.js)
   - 정적 파일: Workers Static Assets (wrangler.toml [assets] · directory = ../public)
       · run_worker_first = ["/api/*", "/ws"] → index.html·css·js·cards·voice 등은 워커를 거치지 않고
         엣지(자산 서버)에서 바로 서빙된다 (DO 호출·요금 0)
       · not_found_handling = "single-page-application" → 확장자 없는 경로는 index.html 로 폴백
   - /api/* · /ws → Durable Object 바인딩 ROOMS (RoomDurableObject · 단일 인스턴스 "tazza-matgo-rooms-v1")
       · server.js(Render) 와 완전히 같은 HTTP/WebSocket 프로토콜을 그대로 처리한다.
       · 방 코드 6자리 · 방 조회/입장에는 비밀 초대 토큰(?t=) 필수 · 실패 10회/10분 → IP 차단(429 + Retry-After).
       · 클라이언트 IP 는 Cloudflare 신뢰 헤더(CF-Connecting-IP)를 DO 까지 전달해 판정한다.
   - GET /api/health 는 DO를 깨우지 않고 워커에서 바로 응답한다 (Render healthCheckPath 호환: {"ok":true}).
   기존 Render 배포(server.js · render.yaml · package.json)는 손대지 않았으므로 두 배포가 공존한다.
   ============================================================ */
import { RoomDurableObject } from './room-do.js';

export { RoomDurableObject };

const ROOMS_INSTANCE_NAME = 'tazza-matgo-rooms-v1';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
function hasExtension(path) {
  const last = path.split('/').pop() || '';
  return /\.[A-Za-z0-9]+$/.test(last);
}
function withCachePolicy(res, path) {
  try {
    const isHtml = path === '/' || path.endsWith('/') || path.endsWith('.html');
    if (!isHtml && !res.headers.get('cache-control')) return res;
    const headers = new Headers(res.headers);
    if (isHtml) headers.set('Cache-Control', 'no-cache');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } catch (e) { return res; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    /* 1) 헬스체크: 워커에서 즉시 응답 (DO 기동 없음 · Render /api/health 와 같은 {"ok":true} 유지) */
    if (path === '/api/health') {
      return json({ ok: true, edge: 'cloudflare-workers', durableObjects: true });
    }

    /* 2) 멀티플레이 API · WebSocket → RoomDurableObject 로 그대로 전달 */
    if (path === '/ws' || path.startsWith('/api/')) {
      if (!env || !env.ROOMS) return json({ ok: false, error: 'ROOMS durable object binding missing' }, 500);
      const stub = env.ROOMS.get(env.ROOMS.idFromName(ROOMS_INSTANCE_NAME));
      /* WebSocket 업그레이드는 원본 Request 를 그대로 전달해야 업그레이드가 유지된다.
         일반 API 는 CF-Connecting-IP 를 x-tazza-client-ip 로도 함께 실어 DO 의 IP 차단이
         헤더 유실에 영향받지 않게 한다. */
      if (path !== '/ws') {
        const ip = request.headers.get('CF-Connecting-IP') || '';
        if (ip) {
          try {
            const headers = new Headers(request.headers);
            headers.set('x-tazza-client-ip', ip);
            return stub.fetch(new Request(request, { headers }));
          } catch (e) { /* fall through: 원본 그대로 전달 */ }
        }
      }
      return stub.fetch(request);
    }

    /* 3) 정적 자산 (wrangler [assets] run_worker_first 로 대부분은 여기까지 오지 않는다) */
    if (env && env.ASSETS) {
      const res = await env.ASSETS.fetch(request);
      if (res.status !== 404) return withCachePolicy(res, path);
      if ((request.method === 'GET' || request.method === 'HEAD') && !hasExtension(path)) {
        const idxUrl = new URL('/index.html', url.origin).toString();
        const idxRes = await env.ASSETS.fetch(new Request(idxUrl, { method: 'GET' }));
        const headers = new Headers(idxRes.headers);
        headers.set('Cache-Control', 'no-cache');
        return new Response(idxRes.body, { status: idxRes.status, headers });
      }
    }
    return json({ ok: false, error: 'not found' }, 404);
  }
};

