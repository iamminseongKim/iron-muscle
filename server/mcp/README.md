# Iron Muscle MCP 서버

초대받은 소수(기본 5명)가 AI 앱에서 자신의 운동 기록을 조회하고 운동 초안을 보낼 수 있는 자체 호스팅 서버입니다. MCP, OAuth 로그인, SQLite 저장소가 한 프로세스에서 동작합니다. 아직 운동 앱과의 동기화는 없으며 기록은 관리자 명령으로만 넣을 수 있습니다.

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

`ISSUER`를 바꾸면 모든 AI 앱을 다시 연결해야 합니다.

## 관리

서버에서는 `docker compose exec iron-mcp node src/admin.mjs <명령>`, 로컬에서는 `npm run admin -- <명령>`으로 실행합니다.

| 명령 | 설명 |
| --- | --- |
| `invite` | 72시간 유효한 일회용 가입 링크 |
| `reset <사용자>` | 일회용 비밀번호 재설정 링크. 사용하면 기존 연결도 모두 해제 |
| `users` / `clients` | 계정 / 등록된 AI 앱 목록 |
| `add-client <이름> <콜백 주소>...` | AI 앱 등록. 비밀값이 필요한 앱은 `--secret-post` 또는 `--secret-basic` 추가 |
| `remove-client <ID>` | AI 앱 등록과 그 연결 삭제 |
| `revoke <사용자>` | 사용자의 모든 AI 연결 해제 |
| `delete-user <사용자> --yes` | 계정과 서버의 기록·초안 영구 삭제 |
| `import <사용자> <백업.json>` | 서버 사본을 앱 백업 파일로 교체 |
| `backup <새 파일>` | 실행 중에도 안전한 DB 사본 생성 |

Claude의 콜백 주소는 `https://claude.ai/api/mcp/auth_callback`입니다. 등록 후 나온 ID를 커넥터의 OAuth 클라이언트 ID에 입력합니다.

DB와 그 사본에는 운동 기록, 서명 키, 클라이언트 비밀값이 들어 있으므로 비공개로 보관하세요. 비밀번호와 토큰은 해시만 저장합니다.
