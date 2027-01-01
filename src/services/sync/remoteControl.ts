import { showToast } from '../../components/common/Toast';
import { t } from '../../i18n';
import { notifyAiEvent } from '../../utils/aiNotifications';
import { runCommand } from './commands';
import { loadServerLink, reportServerProblem, request, ServerError, SYNC_CHANGE, syncNow, type ServerLink } from './serverSync';

const LOG = 'iron_ai_commands_v1';
const WAIT_SECONDS = 25;
/** A phone in a pocket stops listening after this long, to save battery. */
const HIDDEN_LIMIT_MS = 10 * 60_000;
const SYNC_WAIT_MS = 5_000;

export interface RemoteCommand { id: string; action: string; args: Record<string, unknown>; source: string; ageMs: number }
interface Outcome { ok: boolean; result?: unknown; error?: string }

/** Commands already applied here. A lost answer must not make the phone repeat one. */
function applied(): { id: string; ok: boolean; error?: string }[] {
  try { const value = JSON.parse(localStorage.getItem(LOG) || '[]'); return Array.isArray(value) ? value : []; } catch { return []; }
}

export async function handleRemoteCommand(link: ServerLink, command: RemoteCommand): Promise<void> {
  const previous = applied().find(item => item.id === command.id);
  let outcome: Outcome;
  if (previous) outcome = previous.ok ? { ok: true, result: { alreadyApplied: true } } : { ok: false, error: previous.error };
  else {
    let label: string | undefined;
    try {
      const done = runCommand(command.action, command.args || {}, new Date(Date.now() - Math.max(0, command.ageMs || 0)));
      outcome = { ok: true, result: done.result };
      label = done.label;
    } catch (error) { outcome = { ok: false, error: error instanceof Error ? error.message : 'The app could not run this.' }; }
    try { localStorage.setItem(LOG, JSON.stringify([{ id: command.id, ok: outcome.ok, error: outcome.error }, ...applied()].slice(0, 50))); } catch { /* The command itself is already stored. */ }
    if (label) {
      const summary = `${command.source} · ${t(label)}`;
      showToast(summary, 'success');
      if (typeof document !== 'undefined' && document.hidden) {
        void notifyAiEvent(`cmd:${command.id}`, t('AI 에이전트 작업 완료'), summary, 'iron-ai-command');
      }
      // Upload first so that the AI app's next read already includes this change.
      await Promise.race([syncNow(), new Promise(resolve => setTimeout(resolve, SYNC_WAIT_MS))]);
    }
  }
  await request(link.address, `commands/${encodeURIComponent(command.id)}`, { method: 'POST', token: link.token, body: outcome });
}

/** Listens for commands from connected AI apps while a server is linked. */
export function startRemoteControl(): () => void {
  let stopped = false;
  let hiddenAt = document.hidden ? Date.now() : 0;
  let poll: AbortController | undefined;
  let pollToken = '';
  let wake = () => {};

  const idle = (ms?: number) => new Promise<void>(resolve => {
    const timer = ms === undefined ? undefined : setTimeout(resolve, ms);
    wake = () => { clearTimeout(timer); resolve(); };
  });
  const listening = (link: ServerLink | null): link is ServerLink =>
    Boolean(link) && link!.problem !== 'signed_out' && link!.problem !== 'conflict' && !(hiddenAt && Date.now() - hiddenAt > HIDDEN_LIMIT_MS);

  const onLink = () => {
    const link = loadServerLink();
    if (poll && link?.token === pollToken) return;
    poll?.abort();
    wake();
  };
  const onVisible = () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    // A connection kept through sleep is often dead, so start a new one.
    if (hiddenAt && Date.now() - hiddenAt > WAIT_SECONDS * 1000) poll?.abort();
    hiddenAt = 0;
    wake();
  };
  const onOnline = () => wake();

  async function loop() {
    let failures = 0;
    while (!stopped) {
      const link = loadServerLink();
      if (!listening(link)) { await idle(); continue; }
      poll = new AbortController();
      pollToken = link.token;
      try {
        const { commands } = await request<{ commands: RemoteCommand[] }>(link.address, `commands?wait=${WAIT_SECONDS}`, { token: link.token, signal: poll.signal, timeoutMs: (WAIT_SECONDS + 15) * 1000 });
        poll = undefined;
        for (const command of commands) {
          if (stopped || loadServerLink()?.token !== link.token) break;
          await handleRemoteCommand(link, command);
        }
        failures = 0;
      } catch (error) {
        const aborted = poll?.signal.aborted;
        poll = undefined;
        if (aborted) continue;
        if (error instanceof ServerError && error.status === 401) reportServerProblem(link.token, error);
        await idle(Math.min(60_000, 2_000 * 2 ** failures++));
      }
    }
  }

  window.addEventListener(SYNC_CHANGE, onLink);
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  // Only one tab runs commands. Without the lock API there is a single app window.
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  const lifetime = new AbortController();
  if (locks) void locks.request('iron-remote-control', { signal: lifetime.signal }, loop).catch(() => {});
  else void loop();

  return () => {
    stopped = true;
    lifetime.abort();
    poll?.abort();
    wake();
    window.removeEventListener(SYNC_CHANGE, onLink);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
