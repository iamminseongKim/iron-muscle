# Iron Muscle MCP 현황 및 향후 방향 정리

> 작성 목적: 지금까지 구현한 MCP 기반 작업 현황, 데이터 저장/보안 구조, 충돌·오류 방어 설계, 그리고 결정한 운영 방식과 진행 순서를 한 문서에 정리합니다.

---

## 1. 지금까지 진행된 내용

### 1.1 구현 완료 (커밋 `0d99878`)

| 영역 | 파일 | 내용 |
| --- | --- | --- |
| 설계 문서 | [mcp-design.md](./mcp-design.md) | Phase 1(로컬 stdio) / Phase 2(원격 HTTP + 저장소) 전체 아키텍처, `Routine Inbox` 원칙, 스코프·다국어 규칙 |
| 공통 타입 / 추상화 | [types.ts](../src/mcp/types.ts) | JSON-RPC 2.0, MCP Tool/Resource/Prompt 타입, `McpStore` 인터페이스 (저장소 교체 가능) |
| MCP 코어 | [core.ts](../src/mcp/core.ts) | 의존성 없는 MCP 핸들러 (`protocolVersion: 2025-03-26`)<br>• **Tools (9개)**: `search_exercises`(8개 언어), `list_workouts`, `get_workout_detail`, `get_progress_summary`, `get_active_workout`, `get_gym_profile`, `list_routines`, `get_workout_import_guide`, `queue_workout_draft`<br>• **Resources (4개)**: `iron://workouts/recent`, `iron://profile/gym`, `iron://routines/list`, `iron://schema/workout-import`<br>• **Prompts (2개)**: `plan_today_workout`, `review_training_block` |
| 로컬 stdio 서버 | [mcp-stdio.mjs](../scripts/mcp-stdio.mjs) | DB 없이 로컬 `WorkoutBackup` JSON + `inbox.json` 파일로 동작하는 MCP 서버 |
| 원격 HTTP 어댑터 | [http.ts](../src/mcp/http.ts) | Streamable HTTP (`POST`, `OPTIONS`, `GET`은 `405`), 단건/배치 JSON-RPC, notification `202`, 상수 시간 Bearer 토큰 비교, `Origin` 검증 |
| Vercel 엔드포인트 | [mcp.mjs](../api/mcp.mjs) | `/api/mcp` 서버리스 핸들러 (현재 Supabase 어댑터 연결) |
| Supabase 어댑터/SQL | [supabaseStore.ts](../src/mcp/supabaseStore.ts)<br>[supabase-mcp-schema.sql](./supabase-mcp-schema.sql) | 의존성 없는 PostgREST 어댑터, SHA-256 토큰 해시 조회, RLS 포함 SQL 스키마 |
| 빌드 / 테스트 | [build-mcp.mjs](../scripts/build-mcp.mjs)<br>[test-mcp.mjs](../scripts/test-mcp.mjs)<br>[test-mcp-http.mjs](../scripts/test-mcp-http.mjs) | `npm run build:mcp` (`npm run build`에 포함), 프로토콜·도구·HTTP·인증·배치 테스트 |

### 1.2 검증 결과
- `npm run build:mcp`: `api/_generated/mcp-bundle.mjs` 빌드 통과 (`.gitignore` 처리)
- `npx tsc --noEmit`: 통과
- `npm test`: **33/33 테스트 스위트 통과**
- `api/mcp.mjs`: SSE를 제공하지 않으므로 `GET`은 `405`, env 미설정 시 `POST`는 `503`

### 1.3 아직 미구현된 부분
- 앱 내 동기화 API
- 앱 내 UI: `MY` 탭 연결/토큰/동기화 패널(`McpSyncPanel`), 운동 시작 화면 `Inbox` 카드 UI
- 충돌/오류 방어 로직 (`baseRevision`, 중복 방지, tombstone, 오프라인 재시도 큐 등)
- 8개 언어 팩(`src/i18n/locales/*/ui.json`) 신규 문구 추가

---

## 2. 데이터 저장 위치와 프라이버시 정리

| 위치 | 저장 여부 | 설명 |
| --- | --- | --- |
| **연결 안 했을 때 (현재)** | 외부 저장 **0%** | 기존과 동일하게 기기 내 `localStorage`에만 보관 |
| **Vercel** | 저장 X | 웹앱과 푸시만 담당. 운동 기록은 OCI로 직접 전송 |
| **OCI 서버 (SQLite)** | **저장 O** | ① 운동 기록·커스텀 종목·루틴·기구 프로필 스냅샷<br>② AI가 보낸 오늘의 운동 초안 (`Inbox`)<br>③ 토큰의 **SHA-256 해시** (평문 미저장)<br>※ 건강 앱 체중·권한·전송 상태는 **제외** |
| **외부 AI 비서 앱 (피클·뮤즈·닷 등)** | **전달됨** | 비서가 MCP 도구로 **조회한 내용**은 해당 AI 서비스의 대화/서버로 전달됨. 보관/학습 정책은 해당 서비스 약관을 따름 |

- **폰에서도 사용 가능**: 앱(웹/PWA/Android/iOS)과 AI 앱이 OCI의 HTTPS 주소로 접속합니다.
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

## 4. 결정: OCI 자체 호스팅 + OAuth (초대제 5명)

외부 서비스를 최소로 쓰기 위해 Upstash·Supabase 대신 OCI VM 한 대에서 MCP, OAuth, 저장소를 모두 운영합니다. 구현은 [server/mcp](../server/mcp/README.md)에 있습니다.

```mermaid
flowchart LR
  AI["AI 앱"] -->|OAuth + Streamable HTTP| Nginx["OCI nginx (HTTPS)"]
  App["운동 앱"] -->|기기 토큰 · 예정| Nginx
  Nginx --> Node["Node: MCP + OAuth"]
  Node --> DB["SQLite: 계정, 백업, 초안, 토큰 해시"]
```

- **외부 의존:** DuckDNS(주소)와 Let's Encrypt(인증서)만 사용하며 운동 기록은 전달하지 않습니다. AI가 조회한 내용은 해당 AI 서비스로 전달됩니다.
- **계정:** 관리자가 만든 일회용 초대 링크로만 가입하며 기본 최대 5명입니다. 서버 관리자는 저장된 기록을 볼 수 있고, 가입 화면에서 이를 안내합니다.
- **사용자 분리:** 사용자 ID는 검증된 토큰에서만 얻고 모든 조회·저장에 적용합니다.
- **AI 앱 등록:** 관리자가 앱별 클라이언트 ID와 콜백 주소를 미리 등록합니다. 동적 등록(DCR)은 열지 않습니다. 같은 AI 앱을 쓰는 사용자는 ID를 공유하고 로그인으로 구분됩니다.

### 검토했으나 선택하지 않은 방안

| 방안 | 선택하지 않은 이유 |
| --- | --- |
| 수동 JSON 가져오기만 사용 | 외부 비서와 직접 연동할 수 없음. 기능 자체는 계속 유지 |
| PC 로컬 stdio만 사용 | 폰에서 접근할 수 없음. 앱이 `inbox.json`을 읽는 기능도 없음 |
| Upstash Redis + Bearer | 현재 쓰는 QStash와 별개로 DB가 필요함. OAuth만 지원하는 AI 앱과 연결할 수 없음 |
| Supabase + OAuth | 외부 저장소에 기록을 맡겨야 함. 기존 SQL에 `revision`과 중복 방지용 해시도 없음 |

---

## 5. 진행 순서

1. **완료 — 로컬 서버:** OAuth 로그인, 권한 승인, 초대, 사용자 분리, 초안 중복 방지를 구현하고 자동 테스트로 확인했습니다.
2. **다음 — 배포와 연결 확인:** DuckDNS 주소를 정해 OCI에 배포하고, 가짜 기록으로 실제 AI 앱을 연결합니다. 피클·뮤즈·닷의 OAuth MCP 지원 여부는 아직 확인하지 못했습니다.
3. **앱 연동:** 일회용 연결 코드로 받는 기기 토큰, `revision` 충돌 검사가 있는 백업 업로드, Inbox 확인 후 운동 시작, 사용자가 직접 하는 연결 해제·서버 데이터 삭제를 추가합니다. AI용 토큰으로는 백업을 업로드할 수 없게 분리합니다.
4. **정리:** 연결이 확인되면 Vercel의 `/api/mcp`와 Supabase 어댑터·SQL을 제거합니다.

### 앱 연동 때 함께 결정할 것
- 원격 데이터는 마지막 동기화 시점의 사본입니다. 응답에 동기화 시각을 넣고, `get_active_workout`은 오래된 운동을 진행 중으로 알리지 않게 제외하거나 제한합니다.
- AI가 초안의 수락 여부를 조회할 수 있게 합니다.
