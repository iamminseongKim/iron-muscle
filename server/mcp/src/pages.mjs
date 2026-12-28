import { createHash } from 'node:crypto';
import { detectLanguage, t } from '../_generated/core.mjs';
import { MIN_PASSWORD_LENGTH } from './accounts.mjs';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, char => ESCAPES[char]);

const STYLE = `
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f2f4f6;color:#191f28;font:16px/1.5 system-ui,sans-serif}
main{box-sizing:border-box;width:min(100% - 32px,400px);margin:24px 0;padding:28px 24px;background:#fff;border-radius:20px}
h1{margin:0 0 16px;font-size:22px;line-height:1.35;overflow-wrap:anywhere}
p,ul{margin:0 0 16px}ul{padding-left:20px}
label{display:block;margin-bottom:16px;font-weight:600}
input{box-sizing:border-box;width:100%;margin-top:6px;padding:12px;border:1px solid #8b95a1;border-radius:12px;background:transparent;color:inherit;font:inherit}
button{width:100%;margin-top:8px;padding:14px;border:0;border-radius:14px;background:#1b64da;color:#fff;font:inherit;font-weight:700;cursor:pointer}
button.quiet{background:transparent;color:inherit}
:focus-visible{outline:3px solid #64a8ff;outline-offset:2px}
.note{color:#4e5968;font-size:14px;overflow-wrap:anywhere}.error{color:#c9252d;font-weight:600}
@media(prefers-color-scheme:dark){body{background:#101013;color:#f2f4f6}main{background:#1e1e22}.note{color:#b0b8c1}.error{color:#ff8a8f}}
`;

const SCOPE_LABELS = {
  'workouts:read': '운동 기록 읽기',
  'profile:read': '기구 정보, 저장한 루틴, 체성분, 컨디션 읽기',
  'routines:write': '운동 초안 보내기',
  'app:control': '운동 시작·기록·중단, 기록 수정·삭제, 체성분·컨디션·피드백 저장, 운동 종료를 외부 주소로 알리기, 앱 설정 변경',
};

export const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  // Not no-referrer: browsers would then send "Origin: null" with our own forms.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
};

const COPY_SCRIPT = `
const button = document.querySelector('[data-copy]'), field = document.querySelector('#link'), status = document.querySelector('[role=status]');
button.hidden = false;
button.onclick = async () => {
  field.select();
  let copied = true;
  try { await navigator.clipboard.writeText(field.value); }
  catch { field.select(); copied = document.execCommand('copy'); }
  status.textContent = copied ? button.dataset.copied : button.dataset.failed;
};`;

/** The only page with a script: it copies the new link. */
export const INVITE_HEADERS = {
  ...PAGE_HEADERS,
  'Content-Security-Policy': `${PAGE_HEADERS['Content-Security-Policy']}; script-src 'sha256-${createHash('sha256').update(COPY_SCRIPT).digest('base64')}'`,
};

function page(acceptLanguage, title, render) {
  const locale = detectLanguage((acceptLanguage || 'ko').split(/[,;]/)[0].trim());
  const text = (key, values = {}) =>
    escape(Object.entries(values).reduce((result, [name, value]) => result.replace(`{${name}}`, () => value), t(key, locale)));
  const heading = Array.isArray(title) ? text(...title) : text(title);
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading}</title><style>${STYLE}</style></head><body><main><h1>${heading}</h1>${render(text)}</main></body></html>`;
}

const alert = (text, error) => (error ? `<p class="error" role="alert">${text(error)}</p>` : '');

export const loginPage = (language, { uid, app, username = '', error }) =>
  page(language, ['{app} 연결', { app }], text => `${alert(text, error)}
<form method="post" action="/interaction/${escape(uid)}/login">
<label>${text('사용자 이름')}<input name="username" value="${escape(username)}" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></label>
<label>${text('비밀번호')}<input name="password" type="password" autocomplete="current-password" required></label>
<button>${text('로그인')}</button></form>
<form method="post" action="/interaction/${escape(uid)}/cancel"><button class="quiet">${text('취소')}</button></form>`);

export const adminLoginPage = (language, { username = '', error }) =>
  page(language, '친구 초대', text => `${alert(text, error)}
<form method="post" action="/invite/login">
<label>${text('사용자 이름')}<input name="username" value="${escape(username)}" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></label>
<label>${text('비밀번호')}<input name="password" type="password" autocomplete="current-password" required></label>
<button>${text('로그인')}</button></form>`);

export const invitePage = (language, { username, users, maxUsers, link }) =>
  page(language, '친구 초대', text => `<p>${text('가입한 계정: {count}/{max}', { count: users, max: maxUsers })}</p>
${link ? `<label>${text('초대 링크')}<input id="link" value="${escape(link)}" readonly></label>
<button type="button" data-copy data-copied="${text('복사했습니다.')}" data-failed="${text('복사하지 못했습니다.')}" hidden>${text('복사')}</button>
<p class="note" role="status"></p>
<p class="note">${text('한 명만 가입할 수 있고 72시간 뒤 만료됩니다. 이 링크는 다시 볼 수 없으니 지금 복사하세요.')}</p>` : ''}
${users >= maxUsers ? `<p class="error" role="alert">${text('계정이 가득 차서 초대할 수 없습니다.')}</p>`
    : `<form method="post" action="/invite"><button${link ? ' class="quiet"' : ''}>${text(link ? '링크 하나 더 만들기' : '초대 링크 만들기')}</button></form>`}
<form method="post" action="/invite/logout"><button class="quiet">${text('로그아웃')}</button></form>
<p class="note">${text('로그인한 계정: {user}', { user: username })}</p>${link ? `<script>${COPY_SCRIPT}</script>` : ''}`);

export const consentPage = (language, { uid, app, username, host, scopes }) =>
  page(language, ['{app}에 연결할까요?', { app }], text => `<p>${text('이 앱이 할 수 있는 일')}</p>
<ul>${scopes.filter(scope => SCOPE_LABELS[scope]).map(scope => `<li>${text(SCOPE_LABELS[scope])}</li>`).join('')}</ul>
<p>${text('조회한 내용은 이 AI 서비스로 전달됩니다.')}</p>
<p class="note">${text('로그인한 계정: {user}', { user: username })}<br>${text('이동할 주소: {host}', { host })}</p>
<form method="post" action="/interaction/${escape(uid)}/confirm"><button>${text('허용')}</button></form>
<form method="post" action="/interaction/${escape(uid)}/cancel"><button class="quiet">${text('취소')}</button></form>`);

export const linkPage = (language, { kind, username = '', error }) =>
  page(language, kind === 'invite' ? '계정 만들기' : '새 비밀번호 설정', text => `${alert(text, error)}
<form method="post">
${kind === 'invite' ? `<label>${text('사용자 이름')}<input name="username" value="${escape(username)}" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></label>
<p class="note">${text('운동 기록은 이 서버에 저장되며 서버 관리자가 볼 수 있습니다.')}</p>` : ''}
<label>${text('비밀번호 (12자 이상)')}<input name="password" type="password" minlength="${MIN_PASSWORD_LENGTH}" autocomplete="new-password" required></label>
<button>${text('저장')}</button></form>`);

export const donePage = language =>
  page(language, '저장했습니다', text => `<p>${text('이 창을 닫고 AI 앱에서 연결하세요.')}</p>`);

export const errorPage = (language, code) =>
  page(language, '연결할 수 없습니다', text => `<p>${text('AI 앱에서 다시 연결해 주세요.')}</p><p class="note">${escape(code)}</p>`);

export const expiredLinkPage = language =>
  page(language, '링크를 사용할 수 없습니다', text => `<p>${text('링크가 만료되었거나 이미 사용되었습니다.')}</p>`);
