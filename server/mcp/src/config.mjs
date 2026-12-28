import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

process.umask(0o077);

export function loadConfig() {
  const issuer = new URL(process.env.ISSUER || 'http://localhost:8787');
  const local = ['localhost', '127.0.0.1'].includes(issuer.hostname);
  if (issuer.protocol !== 'https:' && !local) throw new Error('ISSUER must use https');
  if (issuer.pathname !== '/' || issuer.search) throw new Error('ISSUER must be an origin without a path');
  const maxUsers = Number(process.env.MAX_USERS || 10);
  if (!Number.isInteger(maxUsers) || maxUsers < 1) throw new Error('MAX_USERS must be a positive integer');
  const adminUser = (process.env.ADMIN_USER || '').trim().toLowerCase();
  const database = process.env.DATABASE || 'data/iron-mcp.sqlite';
  mkdirSync(dirname(database), { recursive: true });
  return { issuer: issuer.origin, maxUsers, adminUser, database, port: Number(process.env.PORT || 8787), host: process.env.HOST || '127.0.0.1' };
}
