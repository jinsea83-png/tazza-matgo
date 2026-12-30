# cloudflare/ — Workers + Durable Objects 이식 (무료 티어 · 슬립 0초)

기존 Render 배포(`../server.js` · `../render.yaml`)는 그대로 두고, 같은 클라이언트(`../public`)와 같은 프로토콜(`/ws` JSON · `/api/*`)로
Cloudflare Workers + Durable Objects 에 나란히 배포할 수 있는 코드입니다.

```
wrangler.toml            Workers + DO(ROOMS) + Static Assets(../public) 설정 · 무료 티어 주석
src/worker.js            진입점: /api/health 즉시 응답 · /api/*·/ws → ROOM DO · Assets SPA 폴백
src/room-do.js           RoomDurableObject: 방 생성/입장/동기화/나가기/TTL(30분·2시간) 알람 정리
src/engine.mjs           ../engine.js 의 ESM 변환본 (scripts/sync-engine.mjs 로 생성 · 룰 코드 동일)
scripts/sync-engine.mjs  engine.js → engine.mjs 재생성
test/room_do.test.mjs    Node 목 테스트 64개 (6자리 코드·초대 토큰·IP 실패 차단 포함)
```

```bash
node cloudflare/scripts/sync-engine.mjs     # (engine.js 를 고쳤을 때만)
node cloudflare/test/room_do.test.mjs        # 64/64 PASS (wrangler 불필요)

cd cloudflare
npm install
npx wrangler login
npx wrangler deploy --dry-run                # 설정·번들 검증 (업로드 안 함)
npx wrangler deploy                          # 실제 배포 → https://tazza-matgo.<서브도메인>.workers.dev
npx wrangler tail                            # 실시간 로그
```

자세한 아키텍처·무료 한도·비용 트리거·커스텀 도메인·**카카오 디벨로퍼스 새 도메인 등록 체크리스트**는
저장소 루트의 [`CLOUDFLARE_MIGRATION_GUIDE.md`](../CLOUDFLARE_MIGRATION_GUIDE.md) 를 보세요.

> 무료 티어 핵심: Workers 요청 100,000/일 · DO 요청 100,000/일(들어오는 WS 메시지는 20:1 계산) · DO 지속 13,000 GB-s/일 ·
> SQLite rows read 5M/일 · rows written 100k/일 · 저장 5 GB. 정적 자산 요청은 무료·무제한(Worker 미호출).
> **유지(슬립 방지) 헬스체크 스케줄은 필요 없습니다** — 1초 간격 헬스체크는 Workers 요청 한도를 갉아먹습니다.
