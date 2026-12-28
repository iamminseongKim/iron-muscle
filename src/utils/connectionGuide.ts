import { t } from '../i18n';

/** Setup steps to follow by hand or paste into an AI chat. Contains no password or token. */
export function connectionGuide({ mcpUrl, clients }: { mcpUrl: string; clients: { id: string; name: string }[] }): string {
  return [
    t('Iron Muscle을 AI 앱에 연결하는 방법'),
    '',
    `1. ${t('AI 앱 설정에서 커넥터 또는 MCP 서버를 추가합니다.')}`,
    `2. ${t('아래 값을 입력합니다. 앱에 없는 항목은 건너뜁니다.')}`,
    `- ${t('이름')}: Iron Muscle`,
    `- ${t('MCP 서버 주소')}: ${mcpUrl}`,
    `- ${t('인증 방식')}: OAuth`,
    ...clients.map(client => `- ${t('클라이언트 ID')} (${client.name}): ${client.id}`),
    `- ${t('클라이언트 비밀값: 서버 관리자에게 따로 받지 않았다면 비워 둡니다.')}`,
    `3. ${t('Iron Muscle 서버에 로그인할 때 쓰는 계정으로 로그인하고 권한을 허용합니다.')}`,
    `4. ${t('Iron Muscle을 열어 둔 채 AI에게 “Iron Muscle에서 빈 운동 시작해줘”라고 말해 확인합니다.')}`,
    '',
    t('위 클라이언트 ID에 이름이 없는 AI 앱은 먼저 서버에 등록해야 합니다. AI 앱의 커넥터 설정에 나오는 콜백(리디렉션) 주소를 서버 관리자에게 보내고 클라이언트 ID를 받으세요.'),
    `${t('서버 관리자용 등록 명령')}: docker compose exec iron-mcp node src/admin.mjs add-client "AI_APP_NAME" "CALLBACK_URL"`,
    '',
    t('막히면 이 글을 AI 앱 대화창에 붙여넣고, 쓰는 앱에 맞게 한 단계씩 안내해 달라고 하세요.'),
  ].join('\n');
}
