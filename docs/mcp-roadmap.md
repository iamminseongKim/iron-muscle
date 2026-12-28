# Iron Muscle MCP 현황 및 향후 방향 정리

> 기준 커밋: `main` (`0d99878`, 로컬 커밋 완료 · 원격 미푸시)  
> 작성 목적: 지금까지 구현한 MCP 기반 작업 현황, 데이터 저장/보안 구조, 충돌·오류 방어 설계, 그리고 앞으로 선택할 수 있는 4가지 방안을 한 문서에 정리합니다.

---

## 1. 지금까지 진행된 내용

### 1.1 구현 완료 (커밋 `0d99878`)

| 영역 | 파일 | 내용 |
| --- | --- | --- |
| 설계 문서 | [mcp-design.md](file:///Users/minseong/study/iron-muscle/docs/mcp-design.md) | Phase 1(로컬 stdio) / Phase 2(원격 HTTP + 저장소) 전체 아키텍처, `Routine Inbox` 원칙, 스코프·다국어 규칙 |
| 공통 타입 / 추상화 | [types.ts](file:///Users/minseong/study/iron-muscle/src/mcp/types.ts) | JSON-RPC 2.0, MCP Tool/Resource/Prompt 타입, `McpStore` 인터페이스 (저장소 교체 가능) |
| MCP 코어 | [core.ts](file:///Users/minseong/study/iron-muscle/src/mcp/core.ts) | 의존성 없는 MCP 핸들러 (`protocolVersion: 2025-03-26`)<br>• **Tools (9개)**: `search_exercises`(8개 언어), `list_workouts`, `get_workout_detail`, `get_progress_summary`, `get_active_workout`, `get_gym_profile`, `list_routines`, `get_workout_import_guide`, `queue_workout_draft`<br>• **Resources (4개)**: `iron://workouts/recent`, `iron://profile/gym`, `iron://routines/list`, `iron://schema/workout-import`<br>• **Prompts (2개)**: `plan_today_workout`, `review_training_block` |
| 로컬 stdio 서버 | [mcp-stdio.mjs](file:///Users/minseong/study/iron-muscle/scripts/mcp-stdio.mjs) | DB 없이 로컬 `WorkoutBackup` JSON + `inbox.json` 파일로 동작하는 MCP 서버 |
| 원격 HTTP 어댑터 | [http.ts](file:///Users/minseong/study/iron-muscle/src/mcp/http.ts) | Streamable HTTP (`POST`, `OPTIONS`, `GET`은 `405`), 단건/배치 JSON-RPC, notification `202`, 상수 시간 Bearer 토큰 비교, `Origin` 검증 |
| Vercel 엔드포인트 | [mcp.mjs](file:///Users/minseong/study/iron-muscle/api/mcp.mjs) | `/api/mcp` 서버리스 핸들러 (현재 Supabase 어댑터 연결) |
| Supabase 어댑터/SQL | [supabaseStore.ts](file:///Users/minseong/study/iron-muscle/src/mcp/supabaseStore.ts)<br>[supabase-mcp-schema.sql](file:///Users/minseong/study/iron-muscle/docs/supabase-mcp-schema.sql) | 의존성 없는 PostgREST 어댑터, SHA-256 토큰 해시 조회, RLS 포함 SQL 스키마 |
| 빌드 / 테스트 | [build-mcp.mjs](file:///Users/minseong/study/iron-muscle/scripts/build-mcp.mjs)<br>[test-mcp.mjs](file:///Users/minseong/study/iron-muscle/scripts/test-mcp.mjs)<br>[test-mcp-http.mjs](file:///Users/minseong/study/iron-muscle/scripts/test-mcp-http.mjs) | `npm run build:mcp` (`npm run build`에 포함), 프로토콜·도구·HTTP·인증·배치 테스트 |

### 1.2 검증 결과
- `npm run build:mcp`: `api/_generated/mcp-bundle.mjs` 빌드 통과 (`.gitignore` 처리)
- `npx tsc --noEmit`: 통과
- `npm test`: **33/33 테스트 스위트 통과**
- `api/mcp.mjs`: SSE를 제공하지 않으므로 `GET`은 `405`, env 미설정 시 `POST`는 `503`

### 1.3 아직 미구현된 부분
- 앱 내 동기화 API (`/api/mcp-sync.mjs`)
- 앱 내 UI: `MY` 탭 연결/토큰/동기화 패널(`McpSyncPanel`), 운동 시작 화면 `Inbox` 카드 UI
- 충돌/오류 방어 로직 (`baseRevision`, 중복 방지, tombstone, 오프라인 재시도 큐 등)
- Upstash Redis 어댑터 (`upstashStore.ts`, 선택 시)
- 8개 언어 팩(`src/i18n/locales/*/ui.json`) 신규 문구 추가
- 다중 사용자 공개용 OAuth 2.1 (PKCE + Dynamic Client Registration)

---

## 2. 데이터 저장 위치와 프라이버시 정리

| 위치 | 저장 여부 | 설명 |
| --- | --- | --- |
| **연결 안 했을 때 (현재)** | 외부 저장 **0%** | 기존과 동일하게 기기 내 `localStorage`에만 보관 |
| **Vercel (`/api/mcp`, `/api/mcp-sync`)** | 저장 X (중계만) | 요청 처리 중에만 메모리를 통과 |
| **원격 저장소 (Upstash 또는 Supabase)** | **저장 O** | ① 운동 기록·커스텀 종목·루틴·기구 프로필 스냅샷<br>② AI가 보낸 오늘의 운동 초안 (`Inbox`)<br>③ 토큰의 **SHA-256 해시** (평문 미저장)<br>※ 건강 앱 체중·권한·전송 상태는 **제외** |
| **외부 AI 비서 앱 (피클·뮤즈·닷 등)** | **전달됨** | 비서가 MCP 도구로 **조회한 내용**은 해당 AI 서비스의 대화/서버로 전달됨. 보관/학습 정책은 해당 서비스 약관을 따름 |

- **폰에서도 사용 가능**: 앱(웹/PWA/Android/iOS)이 저장소에 직접 붙지 않고 Vercel HTTPS 엔드포인트(`/api/mcp-sync`)를 거쳐 통신합니다. (네이티브 앱은 배포된 Vercel 절대 URL을 사용)
- **추가 가능한 프라이버시 옵션**: "최근 30일 기록만 공개", "개인 메모·체크인·통증 정보 제외" 스위치.

---

## 3. 충돌·오류 방어 설계 체크리스트 (구현 시 반영)

1. **중복 요청 / 연타 방지**
   - AI가 `queue_workout_draft`를 재시도해도 `payload_hash` 기준으로 최근 5분 내 동일 `pending` 초안이 있으면 새로 생성하지 않고 기존 `draftId` 반환 (`deduplicated: true`)
   - 앱 버튼별 `inFlight` 락 (`busyDraftIds`, `disabled`)
   - 자동 새로고침(`visibilitychange` + `focus`)은 `AbortController` 취소 + **15초 쿨다운** + **single-flight** 적용
2. **백업 업로드 충돌 (구버전 덮어쓰기 방지)**
   - 서버 스냅샷에 **`revision` (bigint)** 부여 → 앱이 `baseRevision` 전송, 불일치 시 **`409 Conflict`** 반환
   - 클라이언트 업로드는 **단일 직렬화 큐**로 처리하고 요청 직전에 최신 `createBackup()`을 다시 읽음
   - `409` 발생 시 자동 덮어쓰기 금지, 서버 상태(`sessionCount`, `updatedAt`) 확인 후 명시적 덮어쓰기만 허용
3. **초안 상태 전이 충돌**
   - 서버 `PATCH`는 `WHERE status = 'pending'` 조건부 전이만 허용 (이미 처리됐으면 `409`)
   - 로컬에 `locallyResolvedIds` tombstone(TTL 10분)을 유지해 늦은 `GET` 응답이 이미 처리한 초안을 되살리지 못하게 차단
   - **진행 중 운동(`activeSession`)이 있을 때** 다른 초안 시작 차단 (`먼저 진행 중인 운동을 완료하거나 취소하세요`)
4. **오프라인 · 타임아웃 · 부분 실패**
   - 로컬 운동 시작은 무조건 우선 성공시키고, `PATCH status=accepted` 실패분은 `pendingStatusUpdates` 재시도 큐에 저장
   - `clientUploadId`로 타임아웃 재시도 시 이미 저장된 요청이면 성공 처리
   - 오프라인 자동 갱신 실패 시 에러 토스트 남발 금지 (`오프라인 · 캐시 표시 중` 상태 문구만 표시)
5. **용량 · 스키마 오류**
   - Vercel 요청 한도(4.5MB) 대비 **3.5MB 사전 체크** 경고
   - `parseImportedWorkout` + `RoutinePreviewModal` 이중 검증, 미매칭 종목 경고 및 `ignoredFields` 표시
6. **인증 · 토큰 · 계정 전환**
   - `401` 수신 시 `syncPaused = true` 서킷 브레이커로 무한 재시도 중단
   - 토큰 변경/해제 즉시 `AbortController` 취소 + 초안 캐시·재시도 큐·`lastSyncedRevision` 전부 초기화
   - 토큰 입력 시 `trim()` 및 `Bearer ` 접두사 자동 제거
7. **UX 실수 방지**
   - `숨기기` 시 5초 `실행 취소` 토스트 제공 후 확정
   - 출처(`pickle`, `muse`, `dot`) + 수신 시각 + 회차(`W4D1`) 함께 표시

---

## 4. 앞으로 갈 방향 — 4가지 방안 비교

| 방안 | 저장소 / 인프라 | 장점 | 한계 | 적합한 상황 |
| --- | --- | --- | --- | --- |
| **방안 A: 수동 JSON/마크다운 UX 강화** | **없음** (100% 로컬) | • 외부 저장 **0%**, 비용 **0원**<br>• 구현·유지보수 최소<br>• 이미 앱에 ‘오늘 운동 가져오기’ 존재 | • 피클/뮤즈/닷 같은 외부 비서와 실시간 연동 불가<br>• 매번 내보내기/붙여넣기 필요 | 개인정보 외부 전송을 절대 원치 않고 가끔만 AI를 쓰는 경우 |
| **방안 B: PC 로컬 MCP 중심** | **없음** (로컬 JSON 파일) | • 외부 저장 **0%**, 비용 **0원**<br>• `scripts/mcp-stdio.mjs` 이미 완성<br>• 데스크톱 AI(Claude Desktop 등)와 즉시 연동 | • 폰/모바일 AI 비서 앱에서 직접 접근 불가<br>• 백업 파일을 PC로 옮기는 수고 필요 | 주로 PC AI로 루틴을 짜고 백업 파일만 공유해도 되는 경우 |
| **방안 C: Upstash Redis + Bearer 토큰 원격 MCP** *(추천 · 1인 MVP)* | **Upstash Redis** (KV) + Vercel | • 레포가 이미 Upstash QStash를 써서 **설정 가장 단순**<br>• SQL/마이그레이션 없음<br>• **모바일 AI 비서 연동 목표 달성**<br>• 연결 안 하면 외부 전송 0%<br>• `McpStore` 분리로 추후 D 전환 가능 | • 다중 사용자/OAuth 2.1 공개 서비스에는 다소 제약 | **나 혼자(또는 소수)** 빠르게 피클·뮤즈·닷과 실사용하려는 경우 |
| **방안 D: Supabase + OAuth 2.1 원격 MCP** | **Supabase (Postgres + RLS)** + Vercel | • `revision`·조건부 `PATCH` 등 DB 수준 정합성 최상<br>• 다중 사용자, 계정별 토큰, OAuth 2.1 공개 확장에 최적<br>• `supabaseStore.ts` / SQL 스키마 이미 작성됨 | • Supabase 프로젝트 생성·설정 필요<br>• 1인 MVP 대비 초기 구성 부담이 큼 | 다른 Iron Muscle 사용자에게도 **정식 기능으로 공개**할 계획인 경우 |

---

## 5. 추천 로드맵

```mermaid
flowchart LR
  Now["현재 (0d99878)<br/>MCP 코어 + stdio + HTTP + Supabase 어댑터"] --> Step1["1단계 (방안 C)<br/>Upstash Redis + /api/mcp-sync<br/>+ 충돌 방어 + MY/Inbox UI"]
  Step1 --> Step2["2단계 (방안 D 확장)<br/>필요 시 Supabase 전환<br/>+ OAuth 2.1 (다중 사용자)"]
```

- **지금 바로 실사용 목표라면 → 방안 C (Upstash Redis + Bearer 토큰)**를 권장합니다.
  - 저장하는 것은 `backup` JSON 1개(+ `revision`)와 `drafts` 큐 1개뿐이라 가장 가볍고 빠릅니다.
  - 구현 범위: `src/mcp/upstashStore.ts` + `api/mcp-sync.mjs` + `src/utils/mcpSync.ts` + `McpSyncPanel.tsx` + `AiRoutineImportPanel.tsx` Inbox UI + 8개 언어 팩 + 테스트.
- **정식 다중 사용자 배포가 목표라면 → 방안 D (Supabase + OAuth 2.1)**로 바로 진행해도 됩니다. (어댑터와 SQL 스키마는 이미 준비되어 있음)
- **외부 전송 자체를 피하고 싶다면 → 방안 A 또는 B**에서 멈추고, 현재 커밋된 로컬 MCP와 앱 내 가져오기 UX만 다듬으면 됩니다.
