# Iron Muscle MCP 설계안

외부 AI 비서 앱(피클, 뮤즈, 닷 등) 및 데스크톱 AI 클라이언트가 Iron Muscle의 운동 기록·종목 카탈로그·기구 프로필을 안전하게 조회하고, 오늘의 운동 루틴 초안을 전달할 수 있도록 하는 Model Context Protocol(MCP) 설계입니다.

> Phase 2의 저장소·인증·운영 방식은 OCI 자체 호스팅으로 변경했고, 아래의 Vercel `/api/mcp`와 Supabase 구현은 제거했습니다. 최신 결정은 [mcp-roadmap.md](./mcp-roadmap.md)를 따릅니다.

## 1. 핵심 제약과 단계적 전략

현재 Iron Muscle은 **local-first(`localStorage`)** 구조이며 사용자 DB와 인증 계층이 없습니다. (`api/`에는 푸시 알림용 Vercel 함수만 존재)

| 단계 | 범위 | 데이터 저장소 / 전송 | 상태 |
| --- | --- | --- | --- |
| **Phase 1 (공통 코어 + 로컬 stdio)** | MCP Core(Tools/Resources/Prompts), `McpStore` 추상화, 로컬 stdio 서버 | `WorkoutBackup` JSON + Draft Inbox JSON 파일, `stdio` | 본 문서와 함께 구현 |
| **Phase 2 (원격 MCP + 클라우드 동기화)** | `/api/mcp` Streamable HTTP, Supabase PostgREST 어댑터/SQL 스키마, Bearer 토큰 인증, 앱 양방향 동기화, Inbox 미리보기 UI, OAuth 2.1 | Supabase (PostgreSQL + RLS), Streamable HTTP | 서버/HTTP/어댑터 구현 완료 (앱 동기화 UI/OAuth 후속) |

Phase 1의 모든 도구·리소스·프롬프트 핸들러는 `McpStore` 인터페이스에만 의존하므로 Phase 2에서 원격 DB 어댑터로 교체해도 비즈니스 로직을 다시 작성할 필요가 없습니다.

## 2. 아키텍처

```mermaid
flowchart LR
  Assistant["AI 비서 앱 (피클 / 뮤즈 / 닷 등)"] -->|Streamable HTTP + OAuth 2.1| McpApi["api/mcp (Phase 2)"]
  Desktop["데스크톱 AI / 로컬 테스트"] -->|stdio JSON-RPC 2.0| Stdio["scripts/mcp-stdio.mjs (Phase 1)"]
  McpApi --> Core["src/mcp/core.ts"]
  Stdio --> Core
  Core --> Store["McpStore 인터페이스"]
  Core --> Utils["기존 도메인 유틸 재사용"]
  Store --> Local["WorkoutBackup + Inbox JSON (Phase 1)"]
  Store --> Cloud["Sync Store + Routine Inbox (Phase 2)"]
```

### Routine Inbox 원칙
- AI가 생성한 루틴은 기존 완료 기록이나 활성 세션에 **직접 덮어쓰지 않습니다**.
- `queue_workout_draft`는 기존 `parseImportedWorkout`으로 입력을 엄격히 검증한 뒤 **`draft` 대기 큐(Inbox)**에 적재합니다.
- 사용자는 앱을 열었을 때 미리보기에서 회차(`W4D1` 등), 종목, 목표 세트를 확인한 뒤 운동을 시작합니다.

## 3. MCP 인터페이스 규격

프로토콜 버전: `2025-03-26` (JSON-RPC 2.0)

### 3.1 Tools

| 이름 | 필요 스코프 | 설명 | 재사용 유틸 |
| --- | --- | --- | --- |
| `search_exercises` | `workouts:read` | 8개 언어 다국어 검색 (`query`, `category`, `muscle`, `equipment`, `locale`, `limit`) | `matchesExerciseSearch`, `EXERCISES_DATABASE` |
| `list_workouts` | `workouts:read` | 기간(`from`, `to`), 제목/회차(`query`), `programId`, `category` 필터 조회 | `WorkoutSession[]` |
| `get_workout_detail` | `workouts:read` | 세션 상세 + 적응형 요약 | `summarizeAdaptiveSession` |
| `get_progress_summary` | `workouts:read` | 종목별 볼륨·추정 1RM 추이 및 최근 기록 요약 | `calculate1RM`, `KG_TO_LBS` |
| `get_active_workout` | `workouts:read` | 현재 진행 중 세션 반환 (없으면 `null`) | `activeSession` |
| `get_gym_profile` | `profile:read` | 등록된 헬스장 기구 프로필 및 기본 세팅 | `GymEquipmentProfile` |
| `list_routines` | `profile:read` | 저장된 루틴 목록 조회 | `Routine[]` |
| `get_workout_import_guide` | 없음 | 초안 형식·허용값·예시 반환 (리소스를 지원하지 않는 클라이언트용) | `buildAiRoutinePrompt` |
| `queue_workout_draft` | `routines:write` | 오늘의 운동 JSON/마크다운을 검증 후 Inbox에 적재 | `parseImportedWorkout` |

후순위 후보 (Phase 2 확장):
- `save_routine` (`routines:write`): 반복 사용 루틴 저장
- `update_checkin` (`workouts:write`): 수면·피로·통증 등 사전 체크인 기록
- `create_custom_exercise` (`profile:write`): 신규 커스텀 종목 제안/저장
- `log_workout_set` (`workouts:write`): 진행 중 세션에 세트 실시간 기록

### 3.2 Resources

| URI | MIME Type | 설명 |
| --- | --- | --- |
| `iron://workouts/recent` | `text/markdown` | 최근 운동 기록의 적응형 마크다운 요약 (`adaptiveExport`) |
| `iron://profile/gym` | `application/json` | 헬스장 기구 프로필 |
| `iron://routines/list` | `application/json` | 저장된 루틴 목록 |
| `iron://schema/workout-import` | `text/markdown` | AI 루틴 JSON 생성 프롬프트 및 예시 (`buildAiRoutinePrompt`) |

### 3.3 Prompts

| 이름 | 인자 | 설명 |
| --- | --- | --- |
| `plan_today_workout` | `goal?`, `focus?`, `availableMinutes?`, `locale?` | 최근 기록·기구 프로필·가져오기 규격을 참고해 오늘의 운동을 설계하고 `queue_workout_draft`로 전달 |
| `review_training_block` | `days?`, `locale?` | 최근 운동 볼륨·RPE·반복수·회차 구성을 분석 |

## 4. 안전·데이터 무결성·다국어 규칙

1. **기존 기록 및 운동 ID 보호**: 모든 쓰기는 `draft` Inbox에 추가만 하며 기존 `sessions` 및 운동 ID를 수정하거나 삭제하지 않습니다.
2. **브랜드 자동 지정 금지**: 머신 종목의 `machineBrand`를 AI나 MCP가 자동으로 채우지 않습니다. 사용자가 명시적으로 보낸 값 외에는 `undefined`를 유지합니다. 보낸 브랜드는 `weightUnit`, `loadType`과 함께 사용 중인 헬스장의 기구와 맞춰 봅니다.
3. **입력 검증 일원화**: `queue_workout_draft`는 기존 `parseImportedWorkout`을 통과한 데이터만 저장합니다. (RPE 6~10, 0.5 단위, 템포 0~30초, 최대 50종목/50세트, 근육 ID 검증 포함)
4. **다국어 지원**:
   - `search_exercises`는 `matchesExerciseSearch`를 그대로 사용해 8개 언어(`ko`, `en`, `ja`, `zh-CN`, `zh-TW`, `es`, `fr`, `de`) 번역명·별칭·초성 검색을 지원합니다.
   - 출력 종목명은 `locale`에 맞춰 `displayExercise`로 반환하며 번역이 없을 때 `nameEn` 또는 기본 명칭으로 폴백합니다.

## 5. Phase 2 원격 전환 시 필요한 작업

1. **클라우드 동기화 계층**: `iron-muscle-backup` v1 스키마 + `inbox_drafts` 테이블 (`user_id`, `id`, `created_at`, `status: 'pending' | 'accepted' | 'dismissed'`, `payload`).
2. **인증 및 스코프**:
   - 1인/초기 테스트: MY 화면에서 발급/폐기하는 해시 저장 Bearer Token
   - 다중 사용자/AI 비서 앱 공개 연동: OAuth 2.1 (PKCE + Dynamic Client Registration)
   - 스코프는 도구·리소스의 목록과 호출에 모두 적용하며, 없으면 `-32003`으로 거부합니다. 로컬 stdio와 1인용 고정 토큰은 소유자로 보고 제한하지 않습니다.
   - 스코프: `workouts:read`, `profile:read`, `routines:write`, `workouts:write`
3. **전송 계층**: `api/mcp.mjs`에서 Streamable HTTP (`POST /api/mcp`, SSE 미제공이므로 `GET`은 `405`, `Origin` 검증, JSON-RPC 2.0 응답)로 `handleMcpRequest`를 그대로 호출합니다.
4. **앱 UI 연동**: 시작 화면의 ‘오늘 운동 가져오기’ 영역에 pending Inbox 초안 배지 및 미리보기 → 확인 후 시작 흐름을 연결하고, 관련 문구를 8개 언어 팩에 추가합니다.

## 6. 검증 범위

- Phase 1은 로컬 백업 JSON과 Inbox JSON 파일 기반의 단위/프로토콜 테스트(`scripts/test-mcp.mjs`)로 검증합니다.
- 실제 외부 AI 비서 앱(피클/뮤즈/닷) 연결과 모바일 앱 동기화 UX는 Phase 2 원격 서버 배포 후 실기기에서 검증합니다.
