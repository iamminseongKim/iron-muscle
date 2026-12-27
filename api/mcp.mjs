import {
  createSupabaseMcpStore,
  handleMcpHttpRequest,
  lookupSupabaseToken,
  safeTokenEqual,
} from './_generated/mcp-bundle.mjs';

function parseAllowedOrigins(raw) {
  if (!raw) return undefined;
  const list = String(raw)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
  return list.length ? list : undefined;
}

export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const staticBearerToken = process.env.IRON_MCP_BEARER_TOKEN || '';
  const staticUserId = process.env.IRON_MCP_USER_ID || '';
  const defaultLocale = process.env.IRON_MCP_LOCALE || 'ko';
  const allowedOrigins = parseAllowedOrigins(process.env.IRON_MCP_ALLOWED_ORIGINS);
  const configured = Boolean(supabaseUrl && serviceRoleKey);

  if (req.method === 'GET') {
    const result = await handleMcpHttpRequest(
      { method: req.method, headers: req.headers || {}, body: req.body },
      { allowedOrigins, bearerToken: staticBearerToken || (configured ? 'supabase' : undefined) }
    );
    Object.entries(result.headers).forEach(([key, value]) => res.setHeader(key, value));
    return res.status(result.status).json({ ...result.body, configured });
  }

  if (req.method === 'POST' && !configured) {
    return res.status(503).json({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32000,
        message: 'Remote MCP is not configured on this server. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
      },
    });
  }

  const result = await handleMcpHttpRequest(
    {
      method: req.method || 'GET',
      headers: req.headers || {},
      body: req.body,
    },
    {
      allowedOrigins,
      async authenticate(token) {
        if (!token) return null;

        // Optional single-user quick-start token bound to IRON_MCP_USER_ID.
        if (staticBearerToken && staticUserId && safeTokenEqual(token, staticBearerToken)) {
          return {
            store: createSupabaseMcpStore({
              url: supabaseUrl,
              serviceRoleKey,
              userId: staticUserId,
            }),
            defaultLocale,
            serverName: 'iron-muscle-mcp',
            serverVersion: '0.2.0',
          };
        }

        const lookedUp = await lookupSupabaseToken(supabaseUrl, serviceRoleKey, token);
        if (!lookedUp) return null;

        return {
          store: createSupabaseMcpStore({
            url: supabaseUrl,
            serviceRoleKey,
            userId: lookedUp.userId,
          }),
          defaultLocale,
          serverName: 'iron-muscle-mcp',
          serverVersion: '0.2.0',
        };
      },
    }
  );

  Object.entries(result.headers).forEach(([key, value]) => res.setHeader(key, value));
  if (result.body === undefined) {
    return res.status(result.status).end();
  }
  return res.status(result.status).json(result.body);
}
