import { parseBackup, type WorkoutBackup } from '../utils/backup';
import type { McpStore, WorkoutDraftRecord } from './types';

export interface SupabaseConfig {
  url: string;
  serviceRoleKey: string;
  userId: string;
}

export interface TokenLookupResult {
  userId: string;
  scopes: string[];
}

function emptyBackup(): WorkoutBackup {
  return {
    format: 'iron-muscle-backup',
    version: 1,
    exportedAt: new Date(0).toISOString(),
    sessions: [],
    customExercises: [],
    activeSession: null,
    gymProfile: null,
    routines: [],
  };
}

function supabaseHeaders(serviceRoleKey: string): Record<string, string> {
  return {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    'Content-Type': 'application/json',
  };
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Look up an active MCP bearer token hash in Supabase (`iron_mcp_tokens`).
 * Never stores or compares plaintext tokens in the database.
 */
export async function lookupSupabaseToken(
  url: string,
  serviceRoleKey: string,
  rawToken: string
): Promise<TokenLookupResult | null> {
  const baseUrl = url.replace(/\/+$/, '');
  const tokenHash = await sha256Hex(rawToken);
  const endpoint = `${baseUrl}/rest/v1/iron_mcp_tokens?token_hash=eq.${encodeURIComponent(tokenHash)}&revoked_at=is.null&select=user_id,scopes&limit=1`;

  const response = await fetch(endpoint, { headers: supabaseHeaders(serviceRoleKey) });
  if (!response.ok) return null;
  const rows = (await response.json()) as Array<{ user_id?: string; scopes?: string[] }>;
  const row = rows[0];
  if (!row?.user_id) return null;
  return {
    userId: row.user_id,
    scopes: Array.isArray(row.scopes) ? row.scopes : ['workouts:read', 'profile:read', 'routines:write'],
  };
}

/**
 * Zero-dependency PostgREST adapter implementing McpStore for Supabase.
 * Schema definition: docs/supabase-mcp-schema.sql
 */
export function createSupabaseMcpStore(config: SupabaseConfig): McpStore {
  const baseUrl = config.url.replace(/\/+$/, '');
  const headers = supabaseHeaders(config.serviceRoleKey);

  return {
    async loadBackup(): Promise<WorkoutBackup> {
      const endpoint = `${baseUrl}/rest/v1/iron_backups?user_id=eq.${encodeURIComponent(config.userId)}&select=payload&limit=1`;
      const response = await fetch(endpoint, { headers });
      if (!response.ok) {
        throw new Error(`Failed to load backup from Supabase (${response.status})`);
      }
      const rows = (await response.json()) as Array<{ payload?: unknown }>;
      const payload = rows[0]?.payload;
      if (!payload) return emptyBackup();
      return parseBackup(typeof payload === 'string' ? payload : JSON.stringify(payload));
    },

    async queueDraft(draft: WorkoutDraftRecord): Promise<WorkoutDraftRecord> {
      const endpoint = `${baseUrl}/rest/v1/iron_mcp_drafts`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          id: draft.id,
          user_id: config.userId,
          created_at: draft.createdAt,
          source: draft.source,
          status: draft.status,
          workout: draft.workout,
        }),
      });
      if (!response.ok) {
        throw new Error(`Failed to queue draft in Supabase (${response.status})`);
      }
      return draft;
    },

    async listDrafts(): Promise<WorkoutDraftRecord[]> {
      const endpoint = `${baseUrl}/rest/v1/iron_mcp_drafts?user_id=eq.${encodeURIComponent(config.userId)}&order=created_at.desc&limit=50`;
      const response = await fetch(endpoint, { headers });
      if (!response.ok) {
        throw new Error(`Failed to list drafts from Supabase (${response.status})`);
      }
      const rows = (await response.json()) as Array<{
        id: string;
        created_at: string;
        source: string;
        status: WorkoutDraftRecord['status'];
        workout: WorkoutDraftRecord['workout'];
      }>;
      return rows.map(row => ({
        id: row.id,
        createdAt: row.created_at,
        source: row.source,
        status: row.status,
        workout: row.workout,
      }));
    },
  };
}
