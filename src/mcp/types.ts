import type { Exercise, WorkoutSession } from '../types/workout';
import type { WorkoutBackup } from '../utils/backup';
import type { ImportedWorkout } from '../utils/aiRoutineImport';
import type { Language } from '../i18n';

export const MCP_PROTOCOL_VERSION = '2025-03-26';
/** Adds structured tool output. Clients that ask for it, or for anything newer, get this version. */
export const MCP_STRUCTURED_VERSION = '2025-06-18';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcSuccessResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcErrorResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpPromptDefinition {
  name: string;
  description: string;
  arguments?: {
    name: string;
    description: string;
    required?: boolean;
  }[];
}

export interface WorkoutDraftRecord {
  id: string;
  createdAt: string;
  source: string;
  status: 'pending' | 'accepted' | 'dismissed';
  workout: ImportedWorkout;
}

export interface McpStore {
  loadBackup(): Promise<WorkoutBackup>;
  queueDraft(draft: WorkoutDraftRecord): Promise<WorkoutDraftRecord>;
  listDrafts?(): Promise<WorkoutDraftRecord[]>;
  /** One draft, or the latest ones. Absent when the store cannot tell whether the app has them. */
  draftStatus?(id?: string): Promise<DraftStatus[]>;
  /** Data that AI apps write and only the server keeps. Lists are newest first. */
  records?: {
    get(kind: RecordKind, key: string): Promise<Record<string, any> | null>;
    put(kind: RecordKind, key: string, value: Record<string, unknown>): Promise<void>;
    list(kind: RecordKind, filter: { from?: string; to?: string; limit: number }): Promise<Record<string, any>[]>;
  };
  webhooks?: {
    register(url: string, events: string[]): Promise<object>;
    list(): Promise<object[]>;
    remove(id: string): Promise<boolean>;
  };
  /** Relays a command to the user's app. Absent when no app can be reached; the control tools are then hidden. */
  runCommand?(action: string, args: Record<string, unknown>): Promise<AppCommand>;
  getCommand?(id: string): Promise<AppCommand | null>;
  cancelCommand?(id: string): Promise<AppCommand | null>;
}

/** body and condition are keyed by date, feedback by workout id. */
export type RecordKind = 'body' | 'condition' | 'feedback';

export interface DraftStatus {
  draftId: string;
  title: string;
  source: string;
  createdAt: string;
  status: 'pending' | 'applied' | 'rejected' | 'expired';
  /** The values `status` had before 0.3.0. queued: the app has not fetched it. delivered: in the app's inbox. */
  delivery: 'queued' | 'delivered' | 'accepted' | 'dismissed' | 'expired';
  deliveredAt: string | null;
  resolvedAt: string | null;
  appliedAt: string | null;
  /** Only while pending. */
  expiresAt: string | null;
  sessionId: string | null;
  routineId: string | null;
}

export interface AppCommand {
  commandId: string;
  action: string;
  status: 'pending' | 'done' | 'failed' | 'canceled' | 'expired';
  /** Whether the app was listening when this was answered. */
  appOnline: boolean;
  result?: unknown;
  error?: string;
}

export type McpScope = 'workouts:read' | 'profile:read' | 'routines:write' | 'app:control';

export interface McpContext {
  store: McpStore;
  /** Scopes granted to the caller. Omit only for trusted owner access (local stdio, single-user token). */
  scopes?: readonly string[];
  defaultLocale?: Language;
  serverName?: string;
  serverVersion?: string;
}
