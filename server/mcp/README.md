# Iron Muscle MCP 서버

초대받은 소수(기본 10명)가 AI 앱에서 자신의 운동 기록을 조회하고 앱을 조작할 수 있는 자체 호스팅 서버입니다. MCP, OAuth 로그인, 앱 동기화, SQLite 저장소가 한 프로세스에서 동작하며 DB는 첫 실행 때 자동으로 만들어집니다. 연결 방식은 [설계 문서](../../docs/mcp-connection-design.md)를 참고하세요.

## 로컬 실행과 테스트

Node.js 22.13 이상이 필요합니다. 레포 루트에서 `npm ci`를 먼저 실행하세요.

```sh
cd server/mcp
npm ci
npm test     # MCP 코어를 묶은 뒤 테스트
npm start    # http://localhost:8787/mcp
```

## 배포

1. 레포 루트에서 `node scripts/build-mcp-server.mjs`를 실행합니다.
2. `server/mcp`를 `node_modules`와 `data`를 빼고 서버로 복사합니다. `_generated`는 포함해야 합니다.
3. 서버의 `.env`에 `ISSUER=https://이름.duckdns.org`를 넣고 `docker compose up -d --build`를 실행합니다. `ADMIN_USER=사용자이름`을 추가하면 그 계정이 웹에서 초대 링크를 만들 수 있고, `MAX_USERS`로 인원을 바꿉니다.
4. `nginx.conf.example`로 새 사이트를 추가하고 `nginx -t`로 확인한 뒤 certbot으로 인증서를 발급합니다.
5. `docker compose logs iron-mcp`에 표시된 링크로 첫 계정을 만듭니다. 계정이 없으면 재시작할 때마다 새 링크가 나오고 이전 링크는 만료됩니다.
6. 앱의 MY → AI 연결에 주소를 입력하고 로그인합니다.

`ISSUER`를 바꾸면 모든 AI 앱을 다시 연결해야 합니다.

## 도구

조회와 초안 도구는 서버에 있는 사본을 사용합니다. 체성분·컨디션·피드백과 웹훅은 서버가 직접 저장하므로 폰이 꺼져 있어도 됩니다. 나머지 앱 조작 도구는 연결된 앱이 실행하고, 앱이 닫혀 있으면 명령은 2시간 동안 대기합니다. 읽기 도구는 `readOnlyHint: true`, 지우거나 덮어쓸 수 있는 도구는 `destructiveHint: true`로 표시합니다.

| 권한 | 도구 |
| --- | --- |
| `workouts:read` | `search_exercises`, `list_workouts`, `get_workout_detail`, `get_progress_summary`, `get_exercise_history`, `get_active_workout` |
| `profile:read` | `get_gym_profile`, `list_routines`, `get_routine`, `list_body_composition`, `get_body_composition_trend`, `get_daily_condition` |
| `routines:write` | `queue_workout_draft`, `get_draft_status` |
| 권한 불필요 | `get_workout_import_guide` |
| `app:control` 서버 저장 | `save_body_composition`, `save_daily_condition`, `save_session_feedback` |
| `app:control` 웹훅 | `register_webhook`, `list_webhooks`, `delete_webhook` |
| `app:control` 운동 | `start_workout`, `pause_workout`, `resume_workout`, `finish_workout`, `cancel_workout`, `update_workout` |
| `app:control` 세트 | `start_set`, `complete_set`, `undo_set`, `add_sets`, `reorder_sets`, `update_set`, `remove_set`, `start_rest_timer`, `stop_rest_timer` |
| `app:control` 종목 | `add_exercises`, `update_exercise`, `replace_exercise`, `remove_exercise`, `reorder_exercise`, `group_exercises`, `ungroup_exercise` |
| `app:control` 기록 | `log_workout`, `merge_workouts`, `delete_workouts`, `list_trash`, `restore_trash`, `empty_trash` |
| `app:control` 내 데이터 | `save_custom_exercise`, `delete_custom_exercise`, `save_routine`, `update_routine`, `delete_routine`, `save_gym`, `delete_gym`, `set_gym_equipment` |
| `app:control` 앱 | `get_settings`, `update_settings`, `open_screen`, `get_command_status`, `cancel_command` |

권한이 추가되기 전에 연결한 AI 앱은 다시 연결해야 앱을 조작할 수 있습니다.

### 사용 예시

도구에 넘기는 인자입니다. 날짜는 `YYYY-MM-DD`, 체성분은 kg 단위입니다.

| 도구 | 예시 |
| --- | --- |
| `save_body_composition` | `{"date":"2026-12-28","weightKg":78.1,"skeletalMuscleKg":36.4,"bodyFatKg":14.2,"bodyFatPercent":18.2,"bmi":24.6,"basalMetabolicRateKcal":1750,"visceralFatLevel":6,"segmentalMuscleKg":{"leftArm":3.4,"rightArm":3.5,"trunk":28.1,"leftLeg":9.6,"rightLeg":9.7}}` |
| `list_body_composition` | `{"from":"2026-10-01","limit":10}` |
| `get_body_composition_trend` | `{"count":5}` |
| `save_daily_condition` | `{"date":"2026-12-28","sleepHours":6.5,"sleepQuality":3,"fatigue":6,"soreness":[{"area":"가슴","level":4}],"jointPain":[{"area":"왼쪽 무릎","intensity":3}],"headache":false}` |
| `get_daily_condition` | `{"days":7}` 또는 `{"date":"2026-12-28"}` |
| `save_session_feedback` | `{"sessionId":"…","note":"전체적으로 좋았음","exercises":[{"exerciseItemId":"…","stimulus":4,"failureTypes":["STRENGTH"]}]}` |
| `get_exercise_history` | `{"exerciseId":"lat-pulldown","machineBrand":"뉴텍","limit":10}` 또는 `{"exerciseId":"lat-pulldown","machineConfigId":"gym-1:…"}`. 둘 다 빼면 전체 기록 |
| `get_active_workout` | `{"summary":true}`. 종목별 세트 수와 진행 상황만 받고, 세트 상세는 현재 종목만 포함 |
| `add_sets` | `{"exerciseItemId":"…","afterSetId":"…","sets":[{"reps":8,"targetRpe":8,"tempo":{"eccentric":3,"pause":1,"concentric":1}}],"changedOnly":true}` |
| `get_routine` | `{"routineId":"…"}` |
| `update_routine` | `{"routineId":"…","name":"상체 A"}`. 종목을 바꿀 때는 `get_routine` 결과의 `exercises`를 고쳐 전체를 보냄 |
| `get_draft_status` | `{"draftId":"…"}`. 결과의 `status`는 `pending`, `applied`, `rejected`, `expired`. 수락했다면 `appliedAt`과 시작한 운동의 `sessionId`가 있음 |
| `register_webhook` | `{"url":"https://example.com/iron","events":["workout.finished"]}` |
| `list_webhooks` / `delete_webhook` | `{}` / `{"webhookId":"…"}` |

- 같은 날짜의 체성분은 `"overwrite": true`를 보내야 바뀝니다. 컨디션과 피드백은 보낸 항목만 합치며 `"mode": "replace"`를 보내면 새로 씁니다.
- 사진에서 잘못 읽은 숫자를 찾을 수 있도록 체중·체지방량·체지방률이 서로 맞지 않으면 `warnings`로 알립니다.
- `tempo`는 완료하지 않은 세트에서는 목표 템포, 완료한 세트에서는 실제 템포로 저장합니다. 완료한 세트의 목표는 `plannedTempo`로 바꿉니다.
- `"changedOnly": true`를 보내면 전체 운동 대신 바뀐 종목만 `changedExercises`로 받습니다. `start_set`, `complete_set`, `undo_set`, `add_sets`, `reorder_sets`, `update_set`, `remove_set`, `add_exercises`, `update_exercise`에서 쓸 수 있습니다.
- `summary`와 `changedOnly`는 앱 3.61.0부터 적용되며, 이전 앱은 전체 운동을 돌려줍니다.
- `failureTypes`는 `NONE`, `STRENGTH`, `TECHNIQUE`, `BREATHING`, `PAIN`, `OTHER`입니다.

### 묶음과 기구가 있는 초안

`queue_workout_draft`의 `raw`에 넣는 JSON입니다. `start_workout`과 `save_routine`의 `plan`, `add_exercises`에도 같은 형식을 씁니다.

```json
{
  "title": "등과 이두",
  "groups": [{ "id": "biceps-compound", "type": "compound", "restSeconds": 120 }],
  "exercises": [
    { "name": "Lat Pulldown", "exerciseId": "lat-pulldown", "machineBrand": "NewTech (뉴텍)", "weightUnit": "kg", "loadType": "pin-loaded", "sets": 3, "reps": 10, "weight": 50 },
    { "name": "Barbell Curl", "groupId": "biceps-compound", "sets": 3, "reps": 10, "weight": 25 },
    { "name": "Hammer Curl", "groupId": "biceps-compound", "sets": 3, "reps": 12, "weight": 10 }
  ]
}
```

- **묶음:** `type`은 `superset`, `compound`, `giant`입니다. 묶인 종목은 나란히 옮겨지고, 모든 종목을 한 번씩 마친 라운드 뒤에만 쉽니다. `groups` 없이 보낸 `groupId`는 이전처럼 `ignoredFields`로 알립니다.
- **기구:** 사용 중인 헬스장에서 `machineBrand`, `weightUnit`, `loadType`이 맞는 기구를 찾습니다. `NewTech (뉴텍)`, `NewTech`, `뉴텍`은 같은 브랜드로 봅니다. `weightUnit`을 생략하면 kg입니다.
- **맞는 기구가 없을 때:** 초안은 저장하고 브랜드 이름만 남깁니다. `unresolvedDetails`에 `reason`(`no_machine_registered`, `brand_not_registered`, `unit_mismatch`, `load_type_mismatch`, `ambiguous_machine`)과 등록된 기구 목록을 알려 줍니다. `unresolvedExercises`에도 `종목: 사유` 형식으로 추가합니다.
- **브랜드를 보내지 않으면** 기구를 자동으로 지정하지 않습니다.
- **만료:** 14일 동안 처리하지 않은 초안은 `expired`가 되고 앱에서 사라집니다.
- **이전 상태값:** 0.2.0의 `queued`, `delivered`, `accepted`, `dismissed`는 `get_draft_status`의 `delivery`에 있습니다.
- **`routineId`:** 초안은 운동을 시작할 뿐 루틴으로 저장되지 않으므로 항상 `null`입니다.

모든 도구에 `outputSchema`가 있고 결과를 `structuredContent`와 기존 텍스트로 함께 보냅니다. MCP `2025-06-18`을 요청한 앱은 그 버전으로, 이전 앱은 `2025-03-26`으로 연결됩니다.

### 웹훅

운동을 완료하거나 취소하면 앱이 서버에 알리고 서버가 등록된 주소로 `POST`를 보냅니다. 앱이 오프라인이면 다시 연결된 뒤에 보냅니다.

```json
{
  "id": "이벤트 ID",
  "type": "workout.finished",
  "timestamp": "2026-12-28T10:00:00.000Z",
  "data": { "sessionId": "…", "title": "상체 A", "date": "2026-12-28", "durationSeconds": 3600, "completedSets": 18, "totalVolumeKg": 6240, "averageRpe": 8.1 }
}
```

- **서명:** [Standard Webhooks](https://www.standardwebhooks.com/) 형식입니다. 등록할 때 한 번만 보여주는 `whsec_…`의 뒷부분을 base64로 풀어 키로 쓰고, `webhook-id.webhook-timestamp.본문`의 HMAC-SHA256을 base64로 만든 값이 `webhook-signature`의 `v1,` 뒤와 같은지 확인합니다. 오래된 `webhook-timestamp`는 거부하세요.
- **재시도:** 10초 안에 2xx로 응답하지 않으면 1분, 5분, 30분, 2시간, 6시간 뒤에 같은 `webhook-id`로 다시 보냅니다.
- **제한:** 사용자당 5개, 기본 포트의 공개 HTTPS 주소만 등록할 수 있습니다. 내부망과 클라우드 메타데이터 주소는 연결할 때도 막습니다.
- **해제:** 등록한 AI 앱의 연결을 해제하면 웹훅도 삭제됩니다.

웹훅은 요청을 받을 수 있는 서버나 자동화 서비스로만 보낼 수 있습니다. 일반 AI 채팅 앱은 웹훅을 직접 받지 못합니다.

### AI 앱 자동 등록

OAuth 메타데이터의 `registration_endpoint`(`/reg`)로 AI 앱이 스스로 등록합니다(RFC 7591). 등록만으로는 아무 기록도 볼 수 없고, 사용자가 로그인해 허용해야 연결됩니다. 앱 이름은 앱이 직접 정하므로 허용 화면의 ‘이동할 주소’를 확인하세요. 주소당 1시간에 20번으로 제한하고, 7일 동안 아무도 연결하지 않은 앱은 정리합니다.

## 친구 초대

`ADMIN_USER`로 지정한 계정으로 `https://이름.duckdns.org/invite`에 로그인해 초대 링크를 만듭니다. 링크 하나로 한 명만 가입할 수 있고 72시간 뒤 만료됩니다. 로그인은 30분 동안 유지되며 비밀번호를 재설정하거나 `revoke`를 실행하면 바로 끝납니다. `ADMIN_USER`가 없으면 이 페이지는 열리지 않습니다.

## 관리

서버에서는 `docker compose exec iron-mcp node src/admin.mjs <명령>`, 로컬에서는 `npm run admin -- <명령>`으로 실행합니다.

| 명령 | 설명 |
| --- | --- |
| `invite` | 72시간 유효한 일회용 가입 링크 |
| `reset <사용자>` | 일회용 비밀번호 재설정 링크. 사용하면 기존 연결도 모두 해제 |
| `users` / `clients` | 계정 / 등록된 AI 앱 목록 |
| `add-client <이름> <콜백 주소>...` | 자동 등록을 지원하지 않는 AI 앱을 직접 등록. 비밀값이 필요한 앱은 `--secret-post` 또는 `--secret-basic` 추가 |
| `remove-client <ID>` | AI 앱 등록과 그 연결 삭제 |
| `revoke <사용자>` | 사용자의 모든 AI 앱과 기기 연결 해제 |
| `delete-user <사용자> --yes` | 계정과 서버의 기록·체성분·컨디션·피드백·초안 영구 삭제 |
| `import <사용자> <백업.json>` | 서버 사본을 앱 백업 파일로 교체 |
| `backup <새 파일>` | 실행 중에도 안전한 DB 사본 생성 |

Claude는 첫 실행 때 콜백 주소 `https://claude.ai/api/mcp/auth_callback`으로 등록됩니다. 자동 등록이 되는 앱은 클라이언트 ID를 비워 두면 됩니다. 필요하면 앱의 AI 연결 화면이나 `clients` 명령에서 ID를 확인해 커넥터의 OAuth 클라이언트 ID에 입력합니다.

DB와 그 사본에는 운동 기록, 체성분·컨디션·피드백, 서명 키, 클라이언트와 웹훅 비밀값이 들어 있으므로 비공개로 보관하세요. 비밀번호와 토큰은 해시만 저장합니다.
