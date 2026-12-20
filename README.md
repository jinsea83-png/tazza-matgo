# 타짜의 한판 (19+) — 성인 맞고 · 1인 COM 대결 + 2인 실시간 웹 대전

「타짜의 한판 (19+)」 1단계(오프라인 단일 HTML)의 규칙·UI·애니메이션·효과음·음성·화투패 48장을 그대로 계승하고,
**2단계: 1:1 실시간 웹 멀티플레이(서버 권한형)** 를 더한 GitHub + Render 배포용 패키지입니다.

- **1인 COM 대결**: 1단계 최신본과 동일하게 브라우저 안에서 로컬로 동작합니다.
  (고정 슬롯 · 폭탄 자동 발동 · 흔들기 팝업 · 생존 점 · 9월 국진 쌍피 · 아이템 3회 제한 · 되돌리기/뒷패보기 구매 · 오링 무료 충전 3회 등)
- **2인 같이하기**: 4자리 입장 코드 / 초대 링크(`?room=1234`)로 친구와 1:1 실시간 맞고.
  방 상태·덱·턴·손패·먹은 패·점수·정산은 모두 **Node.js 서버**가 관리하고, **각 플레이어에게는 자기 손패만** 전송합니다.

외부 CDN·외부 폰트·외부 요청 0건 — 화투패 48장 WebP, 효과음(Web Audio 합성), 한국어 족보 음성 14종, 아이콘까지 모두 `public/` 안에 있습니다.

---

## 1. 구성

```
gostop-multi/
├─ package.json          # express + ws, "start": "node server.js"
├─ package-lock.json
├─ render.yaml           # Render Blueprint (Web Service · healthCheckPath: /api/health)
├─ server.js             # HTTP(정적 파일·/api/health·/api/room/:code) + WebSocket(/ws) 방·대전 관리
├─ engine.js             # 서버 권한형 1:1 맞고 엔진 (셔플·턴·폭탄·흔들기·고/스톱·국진·정산·나가리…)
├─ tools/
│   ├─ smoke_engine.js   # 엔진 스모크(수십 판 무작위 진행 · 48장 보존 · 패 비공개 검사)
│   └─ edge_engine.js    # 규칙 경계(폭탄·나가리·판 소진 승리·고/스톱·국진 전환)
└─ public/
   ├─ index.html         # 로비(1인 COM / 2인 같이하기) · 대기실 · 대국 화면
   ├─ css/style.css      # 1단계 스타일 그대로
   ├─ css/multi.css      # 모드 선택·2인 로비·대기실·온라인 정산 추가분
   ├─ js/art.js          # 화투패 48장(cards/*.webp) · 카드/뒷면/캐릭터 6종 SVG
   ├─ js/audio.js        # Web Audio 효과음 + 족보 음성(voice/*.mp3)
   ├─ js/app.js          # 1단계 게임 로직·UI (+ 온라인 분기 훅)
   ├─ js/multi.js        # 웹 멀티 클라이언트(방·대기실·이벤트 재생·프롬프트·정산)
   ├─ cards/*.webp       # 화투패 48장 (176×287)
   ├─ voice/*.mp3        # 뻑·쪽·따닥·쓸·고·스톱·폭탄·고도리·홍단·청단·초단·자뻑·총통·흔들기 14종
   ├─ icon_512.png, icon.svg
   └─ HWATU_CREDITS.txt  # 화투패 아트 출처·라이선스(CC BY-SA 4.0)
```

## 2. 로컬 실행

```bash
cd gostop-multi
npm install
npm start            # http://localhost:3000  (PORT 환경변수로 변경 가능)
```

- 헬스체크: `GET /api/health` → `{"ok":true}`
- 방 정보: `GET /api/room/:code` → `{"ok":true,"exists":true,"host":{"name","char"},"ante","allowItems","status",...}`
- 같은 Wi-Fi의 다른 기기에서 접속하려면 `http://<PC IP>:3000` 으로 열면 됩니다. (초대 링크는 접속한 주소 기준으로 만들어집니다)

## 3. Render 배포 (GitHub → Render)

### 방법 A. Blueprint (`render.yaml`) 자동 설정
1. 이 폴더를 그대로 GitHub 저장소에 push
2. Render → **New → Blueprint** → 저장소 선택 → `render.yaml` 자동 인식 → **Apply**
   (`runtime: node`, `buildCommand: npm install`, `startCommand: npm start`, `healthCheckPath: /api/health`, `plan: free`)
   - `render.yaml`의 `name: tazza-gostop-multi` 가 이미 쓰이는 이름이면 다른 이름(소문자·하이픈)으로 바꿔 주세요.

### 방법 B. 수동 Web Service
1. Render → **New → Web Service** → GitHub 저장소 연결 (Root Directory: 저장소 루트)
2. Runtime: **Node** · Build Command: `npm install` · Start Command: `npm start`
3. Health Check Path: `/api/health`
4. Deploy — Render가 `PORT` 환경변수를 주입하면 서버는 `process.env.PORT || 3000` 으로 바인딩합니다.
   WebSocket은 같은 포트의 `/ws` 경로를 사용하며, HTTPS 페이지에서는 자동으로 `wss://` 로 연결됩니다.

> 무료 플랜은 일정 시간 접속이 없으면 잠들고, 재시작 시 메모리에 있던 방은 사라집니다(방 코드를 다시 만들어 입장).
> 방은 메모리(Map)에만 보관하며 약 2시간 이상 아무도 연결되지 않은 방은 자동 정리합니다.

## 4. 게임 흐름

1. **로비**에서 `1인 COM 대결` 또는 `2인 같이하기` 선택
2. `2인 같이하기`
   - **방 만들기**: 닉네임 · 캐릭터(6종) · 시작 판돈(`1,000`/`5,000`/`10,000`/`50,000냥`) · `아이템 사용: 켜기/끄기` → **[방 만들기]**
   - **방 입장**: 4자리 입장 코드 입력 → 방 조회(방장 캐릭터 잠금) → **[이 방에 입장]**
3. **대기실**: 4자리 입장 코드 · **초대 링크(`?room=1234`) 원터치 복사**
   - 초대 링크로 접속한 상대는 2인 모드로 열리고 코드가 자동 입력되며, **방장이 고른 캐릭터는 잠금**(서버도 중복 선택을 거부)
   - 게스트 **[준비]** → 방장 **[▶ 게임 시작]**
4. **대국**: 1단계와 같은 규칙·연출. 정산 후 양쪽 **[재대결]** (또는 오링 시 **무료 충전** 하루 3회) → 다음 판, **[방 나가기]** → 로비
5. 새로고침·일시 끊김: `localStorage`에 저장된 `roomCode + token`으로 **자리·손패·판 상태 자동 복구**

### 2인 대전 아이템 규칙
- `allowItems`가 **켜진 방**에서만 아이템 사용 가능(꺼진 방은 정통 맞고 — 버튼 숨김, 서버도 거부)
- **뒷패보기**: 판마다 3회, 아이템이 켜진 방에서만. 결과(더미 맨 위 1장)는 **사용한 본인에게만** 전송
- `되돌리기`·`아이템 구매`는 1인 COM 전용(온라인에서는 상대 턴을 되돌릴 수 없으므로 비활성 안내)

## 5. 서버 권한형 엔진 & 패 비공개 설계

- `engine.js`가 덱 셔플·손패·바닥·먹은 패·턴·폭탄(3장 동시 내기→4장 먹기→×2→상대 피 1장→뒤집기 전용 폭탄패 2장)·
  흔들기(확인→3장 공개→×2)·쪽/따닥/뻑/자뻑/쓸·고/스톱·9월 국진(열끗↔쌍피)·총통·나가리(×2 누적)·점수 정산을 모두 소유합니다.
- 진행은 제너레이터(`emit` 이벤트 + 스냅샷 / `wait` 입력 대기)로 표현되고, **이벤트마다 스냅샷**이 붙어 클라이언트가 1단계와 같은 타이밍으로 애니메이션을 재생합니다.
- **패 비공개(절대 원칙)**
  - 각 플레이어에게 가는 모든 스냅샷은 `redact(snap, seat)`를 거칩니다: `hands` 삭제, `myHand`(내 손패)만, 상대는 `oppHandCount`(장수)만
  - 더미 순서·뒷패는 어느 메시지에도 포함되지 않음(`deckCount`만). 뒷패보기는 `peek` 응답으로 **본인에게만** 카드 1장
  - 입력 대기(`pending`)도 상대에게는 `{type, seat}`만 (흔들기 월·카드, 2장 선택 후보, 점수 등 비노출)
  - 화투패가 공개되는 순간(내기·뒤집기·먹기·흔들기 3장 공개)에만 해당 카드 키가 브로드캐스트됨
  - 플레이어 `token`(재접속용)은 본인 소켓에만 전송
- `tools/smoke_engine.js`가 수십 판 무작위 진행 동안 "상대 손패 키가 페이로드에 없음"을 단언합니다.

## 6. 테스트

```bash
npm test                      # node tools/smoke_engine.js && node tools/edge_engine.js
node tools/edge_engine.js     # 폭탄·나가리·판 소진 승리·고/스톱·국진 전환 경계
```

실브라우저 2인 E2E(Playwright, 플레이어 A·B 동시 접속)는 작업 폴더의 `tools/e2e_test.py` 로 수행했습니다:
1인 COM 회귀, 방 만들기·초대 링크 복사·초대 URL 자동 입장·캐릭터 중복 잠금, WS 프레임 패 비공개 단언,
실제 턴 진행(내기·먹기·선택·국진·흔들기·폭탄·쪽/뻑·고/스톱·정산·재대결·방 나가기·새로고침 재접속),
`412×915`·`1280×800` overflow 0·콘솔 에러 0 을 검증합니다.

## 7. 크레딧 / 라이선스

- 화투패 앞면 그림 48장: Wikimedia Commons *Category:PNG Hwatu* — Marcus Richert / Louie Mantia, Jr. / Spenĉjo, **CC BY-SA 4.0** (176×287 WebP로 축소·내장, 설정 화면 하단 출처 표기)
- 카드 프레임·뒷면·캐릭터 6종·UI·효과음·족보 음성: 자체 제작
