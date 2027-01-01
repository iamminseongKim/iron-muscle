import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bell, BellOff, Bot, Copy } from 'lucide-react';
import { getLanguage, t } from '../../i18n';
import {
  AiConnection as Connection, checkServer, deleteServerData, deleteServerPushSubscription, disconnectAi, loadPushStatus, loadServerLink, loadStatus, saveServerPushSubscription, ServerError, ServerPushStatus, signIn, SyncProblem, SYNC_CHANGE, syncNow, unlinkServer,
} from '../../services/sync/serverSync';
import { copyText } from '../../utils/clipboard';
import { connectionGuide } from '../../utils/connectionGuide';
import { getSavedPushSubscription, isWebPushSupported, subscribeWebPush, unsubscribeWebPush } from '../../utils/webPush';
import { BottomSheet } from '../common/BottomSheet';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { showToast } from '../common/Toast';

const ERRORS: Record<string, string> = {
  invalid_address: '서버 주소를 확인하세요.',
  https_required: 'https로 시작하는 주소만 연결할 수 있습니다.',
  unreachable: '서버에 연결할 수 없습니다. 주소와 인터넷 연결을 확인하세요.',
  not_iron_muscle: 'Iron Muscle 서버가 아닙니다. 주소를 확인하세요.',
  unsupported_version: '앱과 서버 버전이 맞지 않습니다. 둘 다 최신 버전으로 업데이트하세요.',
  invalid_credentials: '사용자 이름 또는 비밀번호가 맞지 않습니다.',
  rate_limited: '시도 횟수가 너무 많습니다. 잠시 후 다시 시도하세요.',
};
const PROBLEMS: Record<SyncProblem, string> = {
  unreachable: '서버에 연결할 수 없어 마지막 사본이 유지됩니다. 연결되면 다시 올립니다.',
  signed_out: '로그인이 해제되었습니다. 다시 로그인하세요.',
  conflict: '서버에 다른 기기에서 올린 사본이 있어 동기화를 멈췄습니다.',
  failed: '기록을 올리지 못했습니다. 잠시 후 다시 시도하세요.',
};
const errorText = (error: unknown) => ERRORS[error instanceof ServerError ? error.code : ''] || '처리하지 못했습니다. 다시 시도하세요.';
const dateText = (value: string) => new Date(value).toLocaleString(getLanguage());

const primary = 'tds-pressable min-h-[46px] w-full rounded-[14px] px-4 py-3 bg-accent text-white text-sm font-bold disabled:opacity-40';
const quiet = 'tds-pressable min-h-[44px] rounded-[12px] px-3.5 py-2 bg-surface-muted text-ink-primary text-sm font-semibold disabled:opacity-40';
const field = 'mt-1.5 w-full rounded-xl border border-gray-200 dark:border-white/10 bg-transparent p-3 text-base font-normal';

export function AiConnection() {
  const [link, setLink] = useState(loadServerLink);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [pushStatus, setPushStatus] = useState<ServerPushStatus | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirm, setConfirm] = useState<'replace' | 'delete' | Connection | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const refresh = () => setLink(loadServerLink());
    window.addEventListener(SYNC_CHANGE, refresh);
    return () => window.removeEventListener(SYNC_CHANGE, refresh);
  }, []);

  const token = link?.token;
  useEffect(() => {
    setConnections(null);
    if (!token) return;
    let active = true;
    const load = () => {
      if (document.hidden) return;
      void loadStatus().then(status => { if (active && status) setConnections(status.connections); }).catch(() => {});
      if (isWebPushSupported()) {
        void loadPushStatus().then(status => { if (active && status) setPushStatus(status); }).catch(() => {});
      }
    };
    load();
    document.addEventListener('visibilitychange', load);
    return () => { active = false; document.removeEventListener('visibilitychange', load); };
  }, [token]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); } catch (error) { showToast(t(errorText(error)), 'error'); } finally { setBusy(false); }
  };
  const copy = async (value: string) => {
    const copied = await copyText(value);
    showToast(t(copied ? '복사했습니다.' : '복사하지 못했습니다.'), copied ? 'success' : 'error');
  };
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  const cancel = useCallback(() => setConfirm(null), []);

  const copyRow = (label: string, value: string) => (
    <div key={`${label} ${value}`} className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-ink-secondary">{label}</p>
        <p className="break-all text-sm font-medium text-ink-primary">{value}</p>
      </div>
      <button type="button" className={`${quiet} shrink-0`} aria-label={`${label} ${t('복사')}`} onClick={() => void copy(value)}><Copy size={16} aria-hidden="true" /></button>
    </div>
  );

  return (
    <section data-ai-connection className="tds-card p-5 space-y-4" aria-labelledby="ai-connection-title">
      <h3 id="ai-connection-title" className="font-bold flex items-center gap-2"><Bot size={18} aria-hidden="true" />{t('AI 연결')}</h3>
      {!link ? <>
        <p className="text-sm leading-relaxed text-ink-secondary">{t('내 서버를 연결하면 AI 앱으로 운동 기록을 읽고 운동 시작, 기록, 수정까지 할 수 있습니다. 연결하지 않으면 기록은 이 기기에만 저장됩니다.')}</p>
        <button type="button" className={primary} onClick={() => setSheetOpen(true)}>{t('내 서버 연결')}</button>
      </> : <>
        <div>
          <p className="break-all text-sm font-semibold text-ink-primary">{link.username} · {new URL(link.address).host}</p>
          <p className="mt-1 text-xs text-ink-secondary">{link.syncedAt ? `${t('마지막 동기화')} · ${dateText(link.syncedAt)}` : t('아직 동기화하지 않았습니다.')}</p>
        </div>
        {link.problem && <p role="status" className="flex gap-2 rounded-xl bg-surface-muted p-3 text-sm leading-relaxed text-ink-primary">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-status-warning" aria-hidden="true" /><span>{t(PROBLEMS[link.problem])}</span>
        </p>}
        {link.problem === 'signed_out'
          ? <button type="button" className={primary} onClick={() => setSheetOpen(true)}>{t('다시 로그인')}</button>
          : link.problem === 'conflict'
            ? <button type="button" className={primary} disabled={busy} onClick={() => setConfirm('replace')}>{t('서버 사본 바꾸기')}</button>
            : <button type="button" className={primary} disabled={busy} onClick={() => void run(async () => {
                await syncNow();
                if (!loadServerLink()?.problem) showToast(t('동기화했습니다.'), 'success');
              })}>{t(busy ? '처리 중...' : '지금 동기화')}</button>}

        {link.problem !== 'signed_out' && isWebPushSupported() && pushStatus?.configured && pushStatus.publicKey && (
          <div className="space-y-2 border-t border-line-subtle pt-4">
            <button
              type="button"
              disabled={busy}
              className={`${quiet} flex w-full items-center justify-center gap-2`}
              onClick={() => void run(async () => {
                if (pushStatus.subscribed) {
                  const saved = getSavedPushSubscription();
                  await deleteServerPushSubscription(saved?.endpoint).catch(() => {});
                  await unsubscribeWebPush();
                  setPushStatus({ ...pushStatus, subscribed: false });
                  showToast(t('AI 푸시 알림을 껐습니다.'), 'info');
                } else {
                  const sub = await subscribeWebPush(pushStatus.publicKey!);
                  if (!sub) {
                    showToast(t('알림 권한이 허용되지 않았습니다.'), 'error');
                    return;
                  }
                  await saveServerPushSubscription(sub);
                  setPushStatus({ ...pushStatus, subscribed: true });
                  showToast(t('AI 푸시 알림을 켰습니다.'), 'success');
                }
              })}
            >
              {pushStatus.subscribed ? <BellOff size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}
              {t(pushStatus.subscribed ? 'AI 푸시 알림 끄기' : 'AI 푸시 알림 켜기')}
            </button>
            <p className="text-xs leading-relaxed text-ink-secondary">{t('앱을 닫아 두어도 AI가 운동 초안을 보내거나 요청을 남기면 알림을 받습니다.')}</p>
          </div>
        )}

        {link.problem !== 'signed_out' && <div className="space-y-2 border-t border-line-subtle pt-4">
          <button type="button" className={`${quiet} flex w-full items-center justify-center gap-2`} onClick={() => void copy(connectionGuide(link))}><Copy size={16} aria-hidden="true" />{t('AI 앱 연결 방법 복사')}</button>
          <p className="text-xs leading-relaxed text-ink-secondary">{t('순서대로 따라 하거나, AI 앱 대화창에 붙여넣고 안내를 받으세요. 비밀번호는 들어 있지 않습니다.')}</p>
        </div>}
        {link.problem !== 'signed_out' && <details className="border-t border-line-subtle pt-2">
          <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-semibold">{t('AI 앱에서 연결하는 방법')}</summary>
          <div className="space-y-4 pb-2">
            <p className="text-sm leading-relaxed text-ink-secondary">{t('AI 앱의 커넥터 설정에 아래 주소를 넣고 같은 계정으로 로그인하세요.')}</p>
            {copyRow(t('MCP 서버 주소'), link.mcpUrl)}
            <p className="text-sm leading-relaxed text-ink-secondary">{t('앱이 열려 있을 때 AI 앱의 요청이 바로 실행됩니다. 닫혀 있으면 2시간 안에 앱을 열 때 실행됩니다.')}</p>
            {link.clients.length > 0 && <p className="text-sm leading-relaxed text-ink-secondary">{t('클라이언트 ID는 비워 두면 자동으로 등록됩니다. AI 앱이 요구할 때만 아래 값을 넣으세요.')}</p>}
            {link.clients.map(client => copyRow(`${client.name} ${t('클라이언트 ID')}`, client.id))}
          </div>
        </details>}

        {connections && connections.length > 0 && <div className="space-y-2 border-t border-line-subtle pt-4">
          <p className="text-sm font-semibold">{t('연결된 AI 앱')}</p>
          {connections.map(item => <div key={item.id} className="flex items-center justify-between gap-3">
            <div className="min-w-0"><p className="break-words text-sm">{item.name}</p><p className="text-xs text-ink-secondary">{dateText(item.connectedAt)}</p></div>
            <button type="button" className={`${quiet} shrink-0`} disabled={busy} aria-label={`${item.name} ${t('연결 해제')}`} onClick={() => setConfirm(item)}>{t('연결 해제')}</button>
          </div>)}
        </div>}

        <div className="flex flex-wrap gap-2 border-t border-line-subtle pt-4">
          <button type="button" className={quiet} disabled={busy} onClick={() => void run(unlinkServer)}>{t('이 기기에서 로그아웃')}</button>
          {link.problem !== 'signed_out' && <button type="button" className={`${quiet} text-status-danger`} disabled={busy} onClick={() => setConfirm('delete')}>{t('서버 데이터 삭제')}</button>}
        </div>
        <p className="text-xs leading-relaxed text-ink-secondary">{t('로그아웃해도 서버의 사본과 AI 앱 연결은 남습니다.')}</p>
      </>}

      {/* Keeps the section's vertical spacing off the full-screen overlays. */}
      <div className="!mt-0">
        <ConnectSheet open={sheetOpen} initialAddress={link?.address} initialUsername={link?.username} onClose={closeSheet} />
        <ConfirmDialog
          open={confirm === 'replace'} title={t('서버 사본을 이 기기의 기록으로 바꿀까요?')}
          description={link?.conflict && `${t('서버 사본')} · ${t('운동 횟수')} ${link.conflict.sessions} · ${dateText(link.conflict.updatedAt)}. ${t('이 기기에 없는 기록은 서버에서 사라집니다.')}`}
          confirmLabel={t('바꾸기')} cancelLabel={t('취소')} tone="danger" onCancel={cancel}
          onConfirm={() => { setConfirm(null); void run(() => syncNow({ replaceServerCopy: true })); }}
        />
        <ConfirmDialog
          open={confirm === 'delete'} title={t('서버 데이터를 삭제할까요?')}
          description={t('서버의 운동 기록 사본, AI 초안, 체성분, 컨디션, 운동 피드백을 지우고 모든 연결을 해제합니다. 체성분, 컨디션, 피드백은 서버에만 있어 복구할 수 없습니다. 이 기기의 운동 기록은 그대로 남습니다. AI 앱에 이미 전달된 내용은 지울 수 없습니다.')}
          confirmLabel={t('삭제')} cancelLabel={t('취소')} tone="danger" onCancel={cancel}
          onConfirm={() => { setConfirm(null); void run(async () => { await deleteServerData(); showToast(t('서버 데이터를 삭제했습니다.'), 'success'); }); }}
        />
        <ConfirmDialog
          open={confirm !== null && typeof confirm === 'object'} title={t('이 AI 앱의 연결을 해제할까요?')}
          description={confirm !== null && typeof confirm === 'object' ? confirm.name : undefined}
          confirmLabel={t('연결 해제')} cancelLabel={t('취소')} tone="danger" onCancel={cancel}
          onConfirm={() => { const { id } = confirm as Connection; setConfirm(null); void run(async () => setConnections((await disconnectAi(id)).connections)); }}
        />
      </div>
    </section>
  );
}

function ConnectSheet({ open, initialAddress = '', initialUsername = '', onClose }: { open: boolean; initialAddress?: string; initialUsername?: string; onClose: () => void }) {
  const [address, setAddress] = useState('');
  const [checked, setChecked] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAddress(initialAddress); setChecked(initialAddress); setUsername(initialUsername); setPassword(''); setError('');
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      if (!checked) setChecked(await checkServer(address));
      else { await signIn(checked, username, password); setPassword(''); onClose(); }
    } catch (reason) { setError(errorText(reason)); } finally { setBusy(false); }
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={t('내 서버 연결')} closeLabel={t('닫기')}>
      <form onSubmit={event => void submit(event)} className="space-y-4">
        {!checked ? <>
          <p className="text-sm leading-relaxed text-ink-secondary">{t('직접 설치했거나 초대받은 Iron Muscle 서버의 주소를 입력하세요.')}</p>
          <label className="block text-sm font-semibold">{t('서버 주소')}
            <input key="address" autoFocus required value={address} onChange={event => setAddress(event.target.value)} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://my-server.example" className={field} />
          </label>
        </> : <>
          <div className="space-y-2 rounded-2xl bg-surface-muted p-4 text-sm leading-relaxed">
            <p className="break-all font-bold">{t('운동 기록 사본이 이 서버에 저장됩니다')}<br />{new URL(checked).host}</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>{t('저장: 운동 기록과 메모, 내 운동, 루틴, 기구 정보')}</li>
              <li>{t('앱은 체중과 건강 앱 정보를 올리지 않습니다.')}</li>
              <li>{t('AI 앱에 알려 준 체성분, 컨디션, 운동 피드백은 이 서버에만 저장됩니다.')}</li>
              <li>{t('운동을 완료하거나 앱을 열 때 자동으로 올립니다.')}</li>
              <li>{t('서버 관리자와 내가 허용한 AI 앱이 볼 수 있습니다.')}</li>
              <li>{t('앱 조작을 허용한 AI 앱은 운동 종료 알림을 받을 외부 주소를 등록할 수 있습니다. 연결을 해제하면 알림도 멈춥니다.')}</li>
              <li>{t('앱 조작을 허용한 AI 앱은 확인을 다시 묻지 않고 운동을 시작·중단하고 기록을 수정·삭제할 수 있습니다. 이때 진행 중인 운동 내용도 서버를 거쳐 전달됩니다.')}</li>
            </ul>
          </div>
          <label className="block text-sm font-semibold">{t('사용자 이름')}
            <input key="username" autoFocus required value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={field} />
          </label>
          <label className="block text-sm font-semibold">{t('비밀번호')}
            <input required type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" className={field} />
          </label>
        </>}
        {error && <p role="alert" className="text-sm font-semibold text-status-danger">{t(error)}</p>}
        <button disabled={busy} className={primary}>{t(busy ? '확인 중...' : checked ? '동의하고 연결' : '다음')}</button>
        {checked && <button type="button" disabled={busy} className={`${quiet} w-full`} onClick={() => { setChecked(''); setError(''); }}>{t('서버 주소 바꾸기')}</button>}
      </form>
    </BottomSheet>
  );
}
