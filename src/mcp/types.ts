import type { Exercise, WorkoutSession } from '../types/workout';
import type { WorkoutBackup } from '../utils/backup';
import type { ImportedWorkout } from '../utils/aiRoutineImport';
import type { Language } from '../i18n';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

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
  /** Relays a command to the user's app. Absent when no app can be reached; the control tools are then hidden. */
  runCommand?(action: string, args: Record<string, unknown>): Promise<AppCommand>;
  getCommand?(id: string): Promise<AppCommand | null>;
  cancelCommand?(id: string): Promise<AppCommand | null>;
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
