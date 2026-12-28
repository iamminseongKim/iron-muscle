# Iron Muscle MCP 서버

초대받은 소수(기본 5명)가 AI 앱에서 자신의 운동 기록을 조회하고 앱을 조작할 수 있는 자체 호스팅 서버입니다. MCP, OAuth 로그인, 앱 동기화, SQLite 저장소가 한 프로세스에서 동작하며 DB는 첫 실행 때 자동으로 만들어집니다. 연결 방식은 [설계 문서](../../docs/mcp-connection-design.md)를 참고하세요.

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
3. 서버의 `.env`에 `ISSUER=https://이름.duckdns.org`를 넣고 `docker compose up -d --build`를 실행합니다.
4. `nginx.conf.example`로 새 사이트를 추가하고 `nginx -t`로 확인한 뒤 certbot으로 인증서를 발급합니다.
5. `docker compose logs iron-mcp`에 표시된 링크로 첫 계정을 만듭니다. 계정이 없으면 재시작할 때마다 새 링크가 나오고 이전 링크는 만료됩니다.
6. 앱의 MY → AI 연결에 주소를 입력하고 로그인합니다.

`ISSUER`를 바꾸면 모든 AI 앱을 다시 연결해야 합니다.

## 도구

조회와 초안 도구는 서버에 있는 사본을 사용하고, 앱 조작 도구는 연결된 앱이 실행합니다. 앱이 닫혀 있으면 명령은 2시간 동안 대기합니다.

| 권한 | 도구 |
| --- | --- |
| `workouts:read`, `profile:read` | `search_exercises`, `list_workouts`, `get_workout_detail`, `get_progress_summary`, `get_active_workout`, `get_gym_profile`, `list_routines`, `get_workout_import_guide` |
| `routines:write` | `queue_workout_draft` |
| `app:control` 운동 | `start_workout`, `pause_workout`, `resume_workout`, `finish_workout`, `cancel_workout`, `update_workout` |
| `app:control` 세트 | `start_set`, `complete_set`, `undo_set`, `add_sets`, `update_set`, `remove_set`, `start_rest_timer`, `stop_rest_timer` |
| `app:control` 종목 | `add_exercises`, `update_exercise`, `replace_exercise`, `remove_exercise`, `reorder_exercise`, `group_exercises`, `ungroup_exercise` |
| `app:control` 기록 | `log_workout`, `merge_workouts`, `delete_workouts`, `list_trash`, `restore_trash`, `empty_trash` |
| `app:control` 내 데이터 | `save_custom_exercise`, `delete_custom_exercise`, `save_routine`, `delete_routine`, `save_gym`, `delete_gym`, `set_gym_equipment` |
| `app:control` 앱 | `get_settings`, `update_settings`, `open_screen`, `get_command_status`, `cancel_command` |

권한이 추가되기 전에 연결한 AI 앱은 다시 연결해야 앱을 조작할 수 있습니다.

## 관리

서버에서는 `docker compose exec iron-mcp node src/admin.mjs <명령>`, 로컬에서는 `npm run admin -- <명령>`으로 실행합니다.

| 명령 | 설명 |
| --- | --- |
| `invite` | 72시간 유효한 일회용 가입 링크 |
| `reset <사용자>` | 일회용 비밀번호 재설정 링크. 사용하면 기존 연결도 모두 해제 |
| `users` / `clients` | 계정 / 등록된 AI 앱 목록 |
| `add-client <이름> <콜백 주소>...` | AI 앱 등록. 비밀값이 필요한 앱은 `--secret-post` 또는 `--secret-basic` 추가 |
| `remove-client <ID>` | AI 앱 등록과 그 연결 삭제 |
| `revoke <사용자>` | 사용자의 모든 AI 앱과 기기 연결 해제 |
| `delete-user <사용자> --yes` | 계정과 서버의 기록·초안 영구 삭제 |
| `import <사용자> <백업.json>` | 서버 사본을 앱 백업 파일로 교체 |
| `backup <새 파일>` | 실행 중에도 안전한 DB 사본 생성 |

Claude는 첫 실행 때 콜백 주소 `https://claude.ai/api/mcp/auth_callback`으로 등록됩니다. 앱의 AI 연결 화면이나 `clients` 명령에서 ID를 확인해 커넥터의 OAuth 클라이언트 ID에 입력합니다.

DB와 그 사본에는 운동 기록, 서명 키, 클라이언트 비밀값이 들어 있으므로 비공개로 보관하세요. 비밀번호와 토큰은 해시만 저장합니다.
