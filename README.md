# 타짜의 한판 (19+) — 2인 전용 · 어르신 초간단 실시간 맞고

「타짜의 한판 (19+)」 2단계(1:1 실시간 웹 멀티플레이)의 인게임 본체·규칙·연출·48장 화투패·음성 14종을 그대로 유지하면서,
**2인 실시간 맞고 전용**으로 군더더기를 모두 덜어낸 **어르신 친화 초간단 버전**입니다.

- **2인 실시간 대전 전용**: `1인 COM 대결 / 2인 같이하기` 모드 선택 없음. 로비부터 곧바로 2인 맞고.
- **캐릭터·아바타 없음**: 캐릭터 6종 선택·아바타·중복 캐릭터 잠금 모두 제거. 이름·점수·판돈·손패 장수를 더 크게 표시.
- **이름 1칸**: 이름은 크게 1개만. `localStorage`에 자동 저장되어 다음 접속부터 자동으로 채워집니다.
  비워 두고 진행해도 방장은 `방장`, 입장자는 `손님`으로 자동 적용됩니다.
- **링크만 누르면 바로 입장**: 초대 링크(`?room=XXXX`)를 누르면 로비를 거치지 않고 저장된 이름(없으면 `손님`)으로 즉시 대기실 입장.
- **손님 자동 준비**: 손님은 대기실에 들어오는 순간 준비 완료. 방장은 큰 **[▶ 게임 시작]** 버튼 하나만 누르면 바로 시작.
- **패 비공개 100% 유지**: 서버 권한형 엔진(`engine.js`, `redact()`)이 각 플레이어에게 자기 손패만 전송합니다.

외부 CDN·외부 폰트·외부 요청 0건 — 화투패 48장 WebP, 효과음(Web Audio 합성), 한국어 족보 음성 14종, 아이콘까지 모두 `public/` 안에 있습니다.

---

## 1. 구성

```
gostop-multi-simple/
├─ package.json          # express + ws, "start": "node server.js", "test": 엔진 스모크·경계
├─ package-lock.json
├─ render.yaml           # Render Blueprint (name: tazza-matgo · healthCheckPath: /api/health)
├─ server.js             # HTTP(정적 파일·/api/health·/api/room/:code) + WebSocket(/ws) 방·대전 관리
├─ engine.js             # 서버 권한형 2인 맞고 엔진 (셔플·턴·폭탄·흔들기·고/스톱·국진·정산·나가리…)
├─ tools/
│   ├─ smoke_engine.js   # 엔진 스모크(수십 판 무작위 진행 · 48장 보존 · 패 비공개 검사)
│   ├─ edge_engine.js    # 규칙 경계(폭탄·나가리·판 소진 승리·고/스톱·국진 전환)
│   └─ e2e_simple.py     # 2브라우저 실플레이 E2E(412×915 중심 + 1280×800)
└─ public/
   ├─ index.html         # 초간단 로비 · 대기실 · 대국 화면
   ├─ css/style.css      # 인게임 본체 스타일 (기존 2단계 그대로)
   ├─ css/multi.css      # 초간단 로비·대기실·아바타 제거·이름/점수 확대
   ├─ js/art.js          # 화투패 48장(cards/*.webp) · 카드/뒷면 SVG (캐릭터 없음)
   ├─ js/audio.js        # Web Audio 효과음 + 족보 음성(voice/*.mp3)
   ├─ js/app.js          # 인게임 렌더·연출·규칙 계산 (+ 온라인 분기 훅)
   ├─ js/multi.js        # 웹 멀티 클라이언트(초간단 로비·대기실·자동 입장·이벤트 재생·정산)
   ├─ cards/*.webp       # 화투패 48장 (176×287)
   ├─ voice/*.mp3        # 뻑·쪽·따닥·쓸·고·스톱·폭탄·고도리·홍단·청단·초단·자뻑·총통·흔들기 14종
   ├─ icon_512.png, icon.svg
   └─ HWATU_CREDITS.txt  # 화투패 아트 출처·라이선스(CC BY-SA 4.0)
```

## 2. 로컬 실행

```bash
cd gostop-multi-simple
npm install
npm start            # http://localhost:3000  (PORT 환경변수로 변경 가능)
```

- 헬스체크: `GET /api/health` → `{"ok":true}`
- 방 정보: `GET /api/room/:code` → `{"ok":true,"exists":true,"host":{"name"},"ante","allowItems","status",...}`
- 같은 Wi-Fi의 다른 기기에서 접속하려면 `http://<PC IP>:3000` 으로 열면 됩니다. (초대 링크는 접속한 주소 기준으로 만들어집니다)

## 3. Render 배포 (GitHub → Render)

### 방법 A. Blueprint (`render.yaml`) 자동 설정
1. 이 폴더를 그대로 GitHub 저장소에 push
2. Render → **New → Blueprint** → 저장소 선택 → `render.yaml` 자동 인식 → **Apply**
   (`name: tazza-matgo`, `runtime: node`, `buildCommand: npm install`, `startCommand: npm start`, `healthCheckPath: /api/health`, `plan: free`)

### 방법 B. 수동 Web Service
1. Render → **New → Web Service** → GitHub 저장소 연결 (Root Directory: 저장소 루트)
2. Runtime: **Node** · Build Command: `npm install` · Start Command: `npm start`
3. Health Check Path: `/api/health`
4. Deploy — Render가 `PORT` 환경변수를 주입하면 서버는 `process.env.PORT || 3000` 으로 바인딩합니다.
   WebSocket은 같은 포트의 `/ws` 경로를 사용하며, HTTPS 페이지에서는 자동으로 `wss://` 로 연결됩니다.

> 무료 플랜은 일정 시간 접속이 없으면 잠들고, 재시작 시 메모리에 있던 방은 사라집니다(방 코드를 다시 만들어 입장).
> 방은 메모리(Map)에만 보관하며 약 2시간 이상 아무도 연결되지 않은 방은 자동 정리합니다.

## 4. 어르신 초간단 게임 흐름

1. **로비(첫 화면)**
   - 이름 1칸(크게) — 한 번 쓰면 다음부터 자동 채움 · 비워 두면 방장은 `방장`, 손님은 `손님`
   - 큰 **[🏠 새 방 만들기]** 중심: 시작 판돈 4단(`1,000`/`5,000`/`10,000`/`50,000냥`) · 큰 `아이템 사용 켜기/끄기`
   - 하단: 4자리 코드 입력칸 + 큰 **[입장하기]**
2. **방 생성 직후 대기실**: 큰 4자리 입장 코드 · 아주 큰 **[🔗 초대 링크 복사하기]** 버튼
3. **초대 링크(`?room=XXXX`) 접속**: 로비를 거치지 않고 저장된 이름(없으면 `손님`)으로 **즉시 자동 입장** → 대기실
4. **시작**: 손님은 입장 즉시 준비 완료. 2명이 모이면 방장 화면의 큰 **[▶ 게임 시작]** 버튼 하나만 누르면 바로 대국
   (손님 화면에는 “방장이 [▶ 게임 시작]을 누르면 바로 시작돼요” 큰 안내)
5. **대국**: 기존 2단계와 같은 규칙·연출. 정산 후 양쪽 **[재대결]** (오링 시 **무료 충전** 하루 3회) → 다음 판, **[방 나가기]** → 로비
6. 새로고침·일시 끊김: `localStorage`의 `roomCode + token`으로 자리·손패·판 상태 자동 복구

### 2인 대전 아이템 규칙
- `allowItems`가 **켜진 방**에서만 아이템 사용 가능(꺼진 방은 정통 맞고 — 버튼 숨김, 서버도 거부)
- **뒷패보기**: 판마다 3회, 결과(더미 맨 위 1장)는 **사용한 본인에게만** 전송

## 5. 서버 권한형 엔진 & 패 비공개 설계

- `engine.js`가 덱 셔플·손패·바닥·먹은 패·턴·폭탄(3장 동시 내기→4장 먹기→×2→상대 피 1장→뒤집기 전용 폭탄패 2장)·흔들기(확인→3장 공개→×2)·쪽/따닥/뻑/자뻑/쓸·고/스톱·9월 국진(열끗↔쌍피)·총통·나가리(×2 누적)·점수 정산을 모두 소유합니다.
- **패 비공개(절대 원칙)**
  - 각 플레이어에게 가는 모든 스냅샷은 `redact(snap, seat)`를 거칩니다: `hands` 삭제, `myHand`(내 손패)만, 상대는 `oppHandCount`(장수)만
  - 더미 순서·뒷패는 어느 메시지에도 포함되지 않음(`deckCount`만). 뒷패보기는 `peek` 응답으로 **본인에게만** 카드 1장
  - 입력 대기(`pending`)도 상대에게는 `{type, seat}`만
  - 플레이어 `token`(재접속용)은 본인 소켓에만 전송
- `tools/smoke_engine.js`가 수십 판 무작위 진행 동안 “상대 손패 키가 페이로드에 없음”을 단언합니다.

## 6. 테스트

```bash
npm test                      # node tools/smoke_engine.js && node tools/edge_engine.js
node tools/edge_engine.js     # 폭탄·나가리·판 소진 승리·고/스톱·국진 전환 경계
```

실브라우저 2인 E2E(Playwright, 플레이어 A·B 동시 접속)는 `tools/e2e_simple.py`:
초간단 로비(모드 선택·캐릭터 카드 없음) → 이름 저장·기본값 → 방 만들기 → 대기실 큰 초대 링크 복사 →
`?room=XXXX` 초대 링크 자동 입장 → 손님 자동 준비 → 큰 [▶ 게임 시작] → 대국(뒷패보기/흔들기/폭탄/국진/고·스톱/정산) →
재대결 → 방 나가기, WS 프레임 상대 손패 비공개, `412×915`·`1280×800` overflow 0·콘솔 에러 0을 검증합니다.

## 7. 크레딧 / 라이선스

- 화투패 앞면 그림 48장: Wikimedia Commons *Category:PNG Hwatu* — Marcus Richert / Louie Mantia, Jr. / Spenĉjo, **CC BY-SA 4.0** (176×287 WebP로 축소·내장, 설정 화면 하단 출처 표기)
- 카드 프레임·뒷면·UI·효과음·족보 음성: 자체 제작
