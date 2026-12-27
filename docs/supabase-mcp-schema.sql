-- Iron Muscle Remote MCP (Phase 2) Supabase Schema
-- Run this in Supabase SQL Editor before enabling /api/mcp with Supabase.

create table if not exists public.iron_backups (
  user_id uuid primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.iron_mcp_drafts (
  id uuid primary key,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  source text not null default 'mcp',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'dismissed')),
  workout jsonb not null
);

create index if not exists idx_iron_mcp_drafts_user_created
  on public.iron_mcp_drafts (user_id, created_at desc);

create table if not exists public.iron_mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  label text not null default 'AI Assistant',
  -- SHA-256 hex hash of the bearer token; never store plaintext tokens.
  token_hash text not null unique,
  scopes text[] not null default array['workouts:read', 'profile:read', 'routines:write'],
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index if not exists idx_iron_mcp_tokens_hash_active
  on public.iron_mcp_tokens (token_hash)
  where revoked_at is null;

alter table public.iron_backups enable row level security;
alter table public.iron_mcp_drafts enable row level security;
alter table public.iron_mcp_tokens enable row level security;

-- Authenticated users can only access their own records (when app sync uses Supabase Auth).
create policy "users_manage_own_backup"
  on public.iron_backups
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users_manage_own_mcp_drafts"
  on public.iron_mcp_drafts
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users_manage_own_mcp_tokens"
  on public.iron_mcp_tokens
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
