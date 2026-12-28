import { randomBytes, randomUUID } from 'node:crypto';
import { createLink } from './accounts.mjs';

export function addClient(db, { name, redirects, method = 'none' }) {
  const metadata = {
    client_id: randomUUID(),
    client_name: name,
    redirect_uris: redirects,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: method,
    ...(method === 'none' ? {} : { client_secret: randomBytes(32).toString('base64url') }),
  };
  db.prepare('insert into clients (id, metadata, created_at) values (?, ?, ?)').run(metadata.client_id, JSON.stringify(metadata), Date.now());
  return metadata;
}

/** Prepares an empty database. Returns a sign-up link while nobody has an account yet. */
export function firstRun(db, issuer) {
  if (!db.prepare("select 1 from settings where key = 'initialized'").get()) {
    addClient(db, { name: 'Claude', redirects: ['https://claude.ai/api/mcp/auth_callback'] });
    db.prepare("insert into settings (key, value) values ('initialized', '1')").run();
  }
  if (db.prepare('select 1 from users limit 1').get()) return null;
  // Only hashes are stored, so an unused link cannot be shown again. Replace it instead.
  db.prepare("delete from links where kind = 'invite'").run();
  return `${issuer}/link/${createLink(db, 'invite')}`;
}
