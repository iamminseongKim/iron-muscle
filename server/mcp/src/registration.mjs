const DAY_MS = 24 * 60 * 60 * 1000;
const UNUSED_MS = 7 * DAY_MS;
const MAX_CLIENTS = 500;
const AUTH_METHODS = ['none', 'client_secret_basic', 'client_secret_post'];
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Keeps only the metadata this server uses. Everything else is dropped rather than refused: clients send
 * scopes and logos, and fields such as jwks_uri would make the server fetch addresses chosen by a stranger.
 */
export function clientMetadata(input) {
  const redirects = Array.isArray(input?.redirect_uris) ? input.redirect_uris : [];
  const parsed = redirects.map(value => (typeof value === 'string' && value.length <= 2000 && URL.canParse(value) ? new URL(value) : null));
  if (!redirects.length || redirects.length > 10 || parsed.includes(null)) return { error: 'invalid_redirect_uri', error_description: 'redirect_uris must have 1 to 10 valid addresses' };
  if (parsed.some(url => url.protocol === 'http:' && !LOOPBACK.includes(url.hostname))) return { error: 'invalid_redirect_uri', error_description: 'redirect_uris must use https, or http on a loopback address' };
  const method = input.token_endpoint_auth_method ?? 'client_secret_basic';
  if (!AUTH_METHODS.includes(method)) return { error: 'invalid_client_metadata', error_description: `token_endpoint_auth_method must be one of ${AUTH_METHODS.join(', ')}` };
  const name = typeof input.client_name === 'string' ? input.client_name.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 80) : '';
  return {
    metadata: {
      client_name: name || parsed[0].hostname || 'AI',
      redirect_uris: redirects,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: method,
      // Native apps may use any loopback port and their own scheme.
      application_type: parsed.every(url => url.protocol === 'https:') ? 'web' : 'native',
    },
  };
}

/** Makes room by removing self-registered apps that nobody is connected to. False when the server is full. */
export function roomForClient(db) {
  db.prepare(`delete from clients where dynamic = 1 and created_at < ?
    and not exists (select 1 from oidc where model = 'Grant' and json_extract(payload, '$.clientId') = clients.id)`).run(Date.now() - UNUSED_MS);
  return db.prepare('select count(*) as total from clients where dynamic = 1').get().total < MAX_CLIENTS;
}
