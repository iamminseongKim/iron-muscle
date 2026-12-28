import Provider, { errors } from 'oidc-provider';
import { findUser } from './accounts.mjs';
import { loadSecrets, sha256 } from './db.mjs';
import { errorPage } from './pages.mjs';

export const MCP_SCOPES = ['workouts:read', 'profile:read', 'routines:write', 'app:control'];

// The id of these models is the bearer value itself, so only its hash may reach the disk.
const SECRET_ID_MODELS = new Set(['AccessToken', 'AuthorizationCode', 'RefreshToken', 'Session']);
const DAY = 24 * 60 * 60;

function createAdapter(db) {
  return class SqliteAdapter {
    constructor(model) {
      this.model = model;
      this.secret = SECRET_ID_MODELS.has(model);
    }

    key(id) {
      return this.secret ? sha256(id) : id;
    }

    async upsert(id, payload, expiresIn) {
      if (this.model === 'Client') {
        db.prepare('insert into clients (id, metadata, created_at, dynamic) values (?, ?, ?, 1)').run(id, JSON.stringify(payload), Date.now());
        return;
      }
      const { jti, ...rest } = payload;
      db.prepare(`insert into oidc (model, id, payload, account_id, grant_id, uid, expires_at) values (?, ?, ?, ?, ?, ?, ?)
        on conflict (model, id) do update set payload = excluded.payload, account_id = excluded.account_id,
          grant_id = excluded.grant_id, uid = excluded.uid, expires_at = excluded.expires_at`)
        .run(
          this.model, this.key(id), JSON.stringify(this.secret ? rest : payload),
          payload.accountId ?? payload.session?.accountId ?? null, payload.grantId ?? null, payload.uid ?? null,
          expiresIn ? Date.now() + expiresIn * 1000 : null
        );
      db.prepare('delete from oidc where expires_at < ?').run(Date.now());
    }

    async find(id) {
      if (this.model === 'Client') {
        const client = db.prepare('select metadata from clients where id = ?').get(id);
        return client && JSON.parse(client.metadata);
      }
      const row = db.prepare('select payload from oidc where model = ? and id = ? and (expires_at is null or expires_at >= ?)')
        .get(this.model, this.key(id), Date.now());
      if (!row) return undefined;
      return this.secret ? { ...JSON.parse(row.payload), jti: id } : JSON.parse(row.payload);
    }

    async findByUid(uid) {
      const row = db.prepare('select payload from oidc where model = ? and uid = ? and (expires_at is null or expires_at >= ?)')
        .get(this.model, uid, Date.now());
      return row && JSON.parse(row.payload);
    }

    async findByUserCode() {
      return undefined;
    }

    async consume(id) {
      db.prepare("update oidc set payload = json_set(payload, '$.consumed', ?) where model = ? and id = ?")
        .run(Math.floor(Date.now() / 1000), this.model, this.key(id));
    }

    async destroy(id) {
      db.prepare('delete from oidc where model = ? and id = ?').run(this.model, this.key(id));
    }

    async revokeByGrantId(grantId) {
      db.prepare('delete from oidc where grant_id = ?').run(grantId);
    }
  };
}

export function createProvider({ db, issuer, mcpUrl }) {
  const secrets = loadSecrets(db);

  const provider = new Provider(issuer, {
    adapter: createAdapter(db),
    jwks: { keys: [secrets.jwk] },
    cookies: { keys: [secrets.cookieKey] },
    scopes: ['openid', 'offline_access'],
    pkce: { required: () => true },
    clientAuthMethods: ['none', 'client_secret_basic', 'client_secret_post'],
    async findAccount(ctx, id) {
      return findUser(db, id) && { accountId: id, claims: async () => ({ sub: id }) };
    },
    interactions: { url: (ctx, interaction) => `/interaction/${interaction.uid}` },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      revocation: { enabled: true },
      // Open to anyone, like the login page. A registered app still sees nothing until a user signs in and allows it.
      registration: { enabled: true, issueRegistrationAccessToken: false },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => mcpUrl,
        useGrantedResource: () => true,
        getResourceServerInfo(ctx, resource) {
          if (resource !== mcpUrl) throw new errors.InvalidTarget();
          return { scope: MCP_SCOPES.join(' '), audience: mcpUrl, accessTokenFormat: 'opaque' };
        },
      },
    },
    // AI apps stay connected after the browser session ends; admins and users can revoke them.
    issueRefreshToken: async (ctx, client) => client.grantTypeAllowed('refresh_token'),
    expiresWithSession: async () => false,
    rotateRefreshToken: true,
    ttl: {
      AccessToken: 60 * 60,
      AuthorizationCode: 60,
      IdToken: 60 * 60,
      Interaction: 15 * 60,
      Session: DAY,
      RefreshToken: 60 * DAY,
      Grant: 365 * DAY,
    },
    renderError(ctx, out) {
      ctx.type = 'html';
      ctx.body = errorPage(ctx.get('accept-language'), out.error);
    },
  });

  // TLS ends at nginx, which sets X-Forwarded-Proto. The app listens on loopback only.
  provider.proxy = true;
  return provider;
}
