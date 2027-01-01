import { createBackup, type WorkoutBackup } from '../../utils/backup';
import type { ImportedWorkout } from '../../utils/aiRoutineImport';
import { WORKOUT_CANCELED, WORKOUT_FINISHED } from '../../utils/workoutEvents';
import { workoutEvent, type WorkoutEvent } from './workoutEvents';

const KEY = 'iron_server_sync_v1';
export const SYNC_CHANGE = 'iron_server_sync_change';
export const SUPPORTED_API = 1;
const TIMEOUT_MS = 30_000;
const DEBOUNCE_MS = 2_000;
const LOCAL_CHANGES = ['iron_sessions_change', 'iron_routines_change', 'iron_custom_exercises_change', 'iron_gym_equipment_change'];

export interface ServerCopy { revision: number; updatedAt: string; sessions: number }
export interface AiClient { id: string; name: string }
export interface AiConnection extends AiClient { connectedAt: string }
export interface ServerStatus { username: string; mcpUrl: string; backup: ServerCopy | null; clients: AiClient[]; connections: AiConnection[] }
export interface ServerDraft { id: string; createdAt: string; source: string; workout: ImportedWorkout }
export type SyncProblem = 'unreachable' | 'signed_out' | 'conflict' | 'failed';

/** Kept on this device only. It is not part of backups. */
export interface ServerLink {
  address: string;
  token: string;
  username: string;
  mcpUrl: string;
  clients: AiClient[];
  revision: number | null;
  uploaded?: string;
  syncedAt?: string;
  problem?: SyncProblem;
  /** The copy that would be replaced, shown when the user has to decide. */
  conflict?: ServerCopy;
  /** Draft decisions the server has not received yet. */
  resolved: { id: string; status: 'accepted' | 'dismissed'; sessionId?: string; at?: string }[];
  /** Finished and canceled workouts the server has not been told about yet. */
  events?: WorkoutEvent[];
}

export class ServerError extends Error {
  constructor(readonly code: string, readonly status = 0, readonly backup?: ServerCopy) { super(code); }
}

export function loadServerLink(): ServerLink | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || 'null');
    return value && typeof value.address === 'string' && typeof value.token === 'string' && Array.isArray(value.resolved) ? value : null;
  } catch { return null; }
}

function store(link: ServerLink | null) {
  if (link) localStorage.setItem(KEY, JSON.stringify(link)); else localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(SYNC_CHANGE));
}

/** Applies a change only while the same sign-in is active, so late responses cannot revive an old link. */
function patch(token: string, change: Partial<ServerLink>) {
  const current = loadServerLink();
  if (current?.token === token) store({ ...current, ...change });
}

export function normalizeAddress(input: string): string {
  const text = input.trim();
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { throw new ServerError('invalid_address'); }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new ServerError('https_required');
  if (url.username || url.password || !url.hostname) throw new ServerError('invalid_address');
  return url.origin;
}

export async function request<T>(address: string, path: string, options: { method?: string; token?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, options.timeoutMs ?? TIMEOUT_MS);
  options.signal?.addEventListener('abort', abort);
  if (options.signal?.aborted) abort();
  try {
    let response: Response;
    let data: any;
    try {
      response = await fetch(`${address}/api/${path}`, {
        method: options.method || 'GET',
        headers: {
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
      data = await response.json().catch(() => null);
    } catch { throw new ServerError('unreachable'); }
    if (!response.ok) throw new ServerError(data?.error || 'failed', response.status, data?.backup);
    if (!data) throw new ServerError('not_iron_muscle', response.status);
    return data as T;
  } finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
}

export async function checkServer(input: string): Promise<string> {
  const address = normalizeAddress(input);
  let info: { name?: string; api?: number };
  try { info = await request(address, 'info'); } catch (error) {
    throw error instanceof ServerError && error.code === 'unreachable' ? error : new ServerError('not_iron_muscle');
  }
  if (info.name !== 'iron-muscle-mcp') throw new ServerError('not_iron_muscle');
  if (info.api !== SUPPORTED_API) throw new ServerError('unsupported_version');
  return address;
}

export async function signIn(address: string, username: string, password: string) {
  const result = await request<ServerStatus & { token: string }>(address, 'login', { method: 'POST', body: { username, password } });
  // Decisions already made on this device stay valid when the same account signs in again.
  const previous = loadServerLink();
  const same = previous?.address === address && previous.username === result.username ? previous : null;
  store({
    address, token: result.token, username: result.username, mcpUrl: result.mcpUrl, clients: result.clients,
    revision: same?.revision ?? null, resolved: same?.resolved ?? [], events: same?.events, syncedAt: same?.syncedAt,
  });
  if (previous) void request(previous.address, 'logout', { method: 'POST', token: previous.token }).catch(() => {});
  void syncNow();
}

/** Copy sent to the server. Body weight can come from the health app, so it never leaves the device. */
export function serverBackup(): WorkoutBackup {
  const backup = createBackup();
  return {
    ...backup,
    activeSession: null,
    sessions: backup.sessions.map(session => { const { bodyWeight, ...rest } = session; return rest; }),
  };
}

/** Change detection only, not security. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return `${text.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

async function sendResolved(link: ServerLink) {
  for (const item of link.resolved) {
    await request(link.address, `drafts/${encodeURIComponent(item.id)}`, { method: 'POST', token: link.token, body: { status: item.status, sessionId: item.sessionId, at: item.at } });
    const current = loadServerLink();
    if (current?.token === link.token) patch(link.token, { resolved: current.resolved.filter(entry => entry.id !== item.id) });
  }
}

/** Sent after the upload, so whoever is notified can already read the workout. */
async function sendEvents() {
  const link = loadServerLink();
  if (!link?.events?.length || link.problem === 'signed_out') return;
  try {
    for (const event of link.events) {
      try { await request(link.address, 'events', { method: 'POST', token: link.token, body: event }); } catch (error) {
        // An older server has no webhooks, and an event it refuses will not be accepted later either.
        if (!(error instanceof ServerError) || ![400, 404].includes(error.status)) throw error;
      }
      const current = loadServerLink();
      if (current?.token === link.token) patch(link.token, { events: current.events?.filter(item => item.id !== event.id) });
    }
  } catch (error) { if (error instanceof ServerError && error.status === 401) reportServerProblem(link.token, error); }
}

async function upload(replaceServerCopy: boolean) {
  const link = loadServerLink();
  if (!link || link.problem === 'signed_out' || (link.problem === 'conflict' && !replaceServerCopy)) return;
  try {
    await sendResolved(link);
    const backup = serverBackup();
    const uploaded = fingerprint(JSON.stringify({ ...backup, exportedAt: '' }));
    if (uploaded === link.uploaded && !replaceServerCopy) {
      if (link.problem) patch(link.token, { problem: undefined });
      return;
    }
    const baseRevision = replaceServerCopy && link.conflict ? link.conflict.revision : link.revision;
    const saved = await request<ServerCopy>(link.address, 'backup', { method: 'PUT', token: link.token, body: { baseRevision, backup } });
    patch(link.token, { revision: saved.revision, uploaded, syncedAt: saved.updatedAt, problem: undefined, conflict: undefined });
  } catch (error) { reportServerProblem(link.token, error); }
}

export function reportServerProblem(token: string, error: unknown) {
  const { code, status, backup } = error instanceof ServerError ? error : new ServerError('failed');
  if (status === 401) patch(token, { problem: 'signed_out' });
  else if (code === 'conflict') patch(token, { problem: 'conflict', conflict: backup });
  else patch(token, { problem: code === 'unreachable' ? 'unreachable' : 'failed' });
}

let running: Promise<void> | null = null;
let again = false;
/** One upload at a time. A change made during an upload is sent right after it. */
export function syncNow(options: { replaceServerCopy?: boolean } = {}): Promise<void> {
  if (running) {
    if (options.replaceServerCopy) return running.then(() => syncNow(options));
    again = true;
    return running;
  }
  running = (async () => {
    await upload(Boolean(options.replaceServerCopy));
    while (again) { again = false; await upload(false); }
    await sendEvents();
    while (again) { again = false; await upload(false); await sendEvents(); }
  })().finally(() => { running = null; });
  return running;
}

export async function loadStatus(): Promise<ServerStatus | null> {
  const link = loadServerLink();
  if (!link || link.problem === 'signed_out') return null;
  try {
    const status = await request<ServerStatus>(link.address, 'status', { token: link.token });
    patch(link.token, { mcpUrl: status.mcpUrl, clients: status.clients });
    return status;
  } catch (error) {
    if (error instanceof ServerError && error.status === 401) reportServerProblem(link.token, error);
    throw error;
  }
}

export async function disconnectAi(id: string): Promise<ServerStatus> {
  const link = loadServerLink();
  if (!link) throw new ServerError('unauthorized', 401);
  return request(link.address, `connections/${encodeURIComponent(id)}`, { method: 'DELETE', token: link.token });
}

/** Signs out here even when the server cannot be reached. The server copy stays. */
export async function unlinkServer() {
  const link = loadServerLink();
  store(null);
  if (link) await request(link.address, 'logout', { method: 'POST', token: link.token }).catch(() => {});
}

/** Deletes the server copy first, and stays linked if that fails. */
export async function deleteServerData() {
  const link = loadServerLink();
  if (!link) return;
  await running;
  await request(link.address, 'data', { method: 'DELETE', token: link.token });
  store(null);
}

function validDraft(draft: ServerDraft): boolean {
  return typeof draft?.id === 'string' && typeof draft.workout?.title === 'string' && Array.isArray(draft.workout.exercises)
    && draft.workout.exercises.length > 0 && draft.workout.exercises.every(item => typeof item?.sourceName === 'string' && Array.isArray(item.sets) && item.sets.length > 0);
}

export interface ServerPushStatus { configured: boolean; publicKey: string | null; subscribed: boolean }

export async function loadPushStatus(): Promise<ServerPushStatus | null> {
  const link = loadServerLink();
  if (!link || link.problem === 'signed_out') return null;
  return request<ServerPushStatus>(link.address, 'push', { token: link.token });
}

export async function saveServerPushSubscription(subscription: PushSubscriptionJSON): Promise<void> {
  const link = loadServerLink();
  if (!link || link.problem === 'signed_out') return;
  await request(link.address, 'push', { method: 'PUT', token: link.token, body: { subscription } });
}

export async function deleteServerPushSubscription(endpoint?: string): Promise<void> {
  const link = loadServerLink();
  if (!link || link.problem === 'signed_out') return;
  await request(link.address, 'push', { method: 'DELETE', token: link.token, body: endpoint ? { endpoint } : {} });
}

export async function loadDrafts(): Promise<ServerDraft[]> {
  const link = loadServerLink();
  if (!link || link.problem === 'signed_out') return [];
  const { drafts } = await request<{ drafts: ServerDraft[] }>(link.address, 'drafts', { token: link.token });
  const resolved = loadServerLink()?.resolved ?? [];
  return drafts.filter(draft => validDraft(draft) && !resolved.some(item => item.id === draft.id));
}

/** Records the decision locally first, so it survives being offline. */
export function resolveDraft(id: string, status: 'accepted' | 'dismissed', sessionId?: string) {
  const link = loadServerLink();
  if (!link) return;
  patch(link.token, { resolved: [...link.resolved.filter(item => item.id !== id), { id, status, sessionId, at: new Date().toISOString() }] });
  void syncNow();
}

export function startServerSync(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (!loadServerLink()) return;
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), DEBOUNCE_MS);
  };
  const visible = () => { if (!document.hidden) schedule(); };
  const ended = (event: Event) => {
    const link = loadServerLink();
    if (!link) return;
    const { detail } = event as CustomEvent;
    const next = event.type === WORKOUT_FINISHED ? workoutEvent('workout.finished', detail.session) : workoutEvent('workout.canceled', detail);
    patch(link.token, { events: [...(link.events || []), next].slice(-20) });
    void syncNow();
  };
  window.addEventListener(WORKOUT_FINISHED, ended);
  window.addEventListener(WORKOUT_CANCELED, ended);
  LOCAL_CHANGES.forEach(name => window.addEventListener(name, schedule));
  window.addEventListener('online', schedule);
  document.addEventListener('visibilitychange', visible);
  schedule();
  return () => {
    clearTimeout(timer);
    LOCAL_CHANGES.forEach(name => window.removeEventListener(name, schedule));
    window.removeEventListener('online', schedule);
    window.removeEventListener(WORKOUT_FINISHED, ended);
    window.removeEventListener(WORKOUT_CANCELED, ended);
    document.removeEventListener('visibilitychange', visible);
  };
}
