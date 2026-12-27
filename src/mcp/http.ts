import { handleMcpRequest } from './core';
import { MCP_PROTOCOL_VERSION, type JsonRpcRequest, type JsonRpcResponse, type McpContext } from './types';

export interface McpHttpRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

export interface McpHttpResponse {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
}

export interface McpHttpOptions {
  /** Optional static bearer token for quick single-user deployments. */
  bearerToken?: string;
  /** Optional custom authenticator returning an McpContext (or null if unauthorized). */
  authenticate?: (token: string | null, req: McpHttpRequest) => Promise<McpContext | null>;
  /** Optional fallback context creator when no authenticate callback is supplied. */
  getContext?: () => Promise<McpContext>;
  /** Optional comma-separated or array allowlist of Origin values. */
  allowedOrigins?: string[];
  serverName?: string;
  serverVersion?: string;
}

const CORS_BASE_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version, Accept',
  'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
  'Cache-Control': 'no-store',
};

function readHeader(headers: McpHttpRequest['headers'], name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers || {})) {
    if (key.toLowerCase() === lower) {
      if (Array.isArray(value)) return value[0];
      return value;
    }
  }
  return undefined;
}

function extractBearerToken(headers: McpHttpRequest['headers']): string | null {
  const auth = readHeader(headers, 'authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

/** Constant-time string comparison to avoid timing side channels on bearer tokens. */
export function safeTokenEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function buildCorsHeaders(origin: string | undefined, allowedOrigins?: string[]): Record<string, string> {
  const headers = { ...CORS_BASE_HEADERS };
  if (!origin) return headers;
  if (!allowedOrigins || !allowedOrigins.length) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  } else if (allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function isOriginAllowed(origin: string | undefined, allowedOrigins?: string[]): boolean {
  if (!origin || !allowedOrigins || !allowedOrigins.length) return true;
  if (allowedOrigins.includes('*')) return true;
  return allowedOrigins.includes(origin);
}

function parseBody(body: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof body === 'string') {
    if (!body.trim()) return { ok: false };
    try {
      return { ok: true, value: JSON.parse(body) };
    } catch {
      return { ok: false };
    }
  }
  if (body && typeof body === 'object') {
    return { ok: true, value: body };
  }
  return { ok: false };
}

export async function handleMcpHttpRequest(
  req: McpHttpRequest,
  options: McpHttpOptions
): Promise<McpHttpResponse> {
  const origin = readHeader(req.headers, 'origin');
  const headers = buildCorsHeaders(origin, options.allowedOrigins);
  const method = (req.method || '').toUpperCase();

  if (!isOriginAllowed(origin, options.allowedOrigins)) {
    return {
      status: 403,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Forbidden origin' } },
    };
  }

  if (method === 'OPTIONS') {
    return { status: 204, headers };
  }

  if (method === 'GET') {
    return {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: {
        name: options.serverName || 'iron-muscle-mcp',
        version: options.serverVersion || '0.1.0',
        protocolVersion: MCP_PROTOCOL_VERSION,
        transport: 'streamable-http',
        authRequired: Boolean(options.bearerToken || options.authenticate),
      },
    };
  }

  if (method !== 'POST') {
    return {
      status: 405,
      headers: { ...headers, Allow: 'GET, POST, OPTIONS', 'Content-Type': 'application/json' },
      body: { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed' } },
    };
  }

  const token = extractBearerToken(req.headers);
  let context: McpContext | null = null;

  if (options.authenticate) {
    context = await options.authenticate(token, req);
  } else if (options.bearerToken) {
    if (token && safeTokenEqual(token, options.bearerToken) && options.getContext) {
      context = await options.getContext();
    }
  } else if (options.getContext) {
    context = await options.getContext();
  }

  if (!context) {
    return {
      status: 401,
      headers: {
        ...headers,
        'WWW-Authenticate': 'Bearer realm="iron-muscle-mcp"',
        'Content-Type': 'application/json',
      },
      body: { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } },
    };
  }

  const parsed = parseBody(req.body);
  if (!parsed.ok) {
    return {
      status: 400,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
    };
  }

  if (Array.isArray(parsed.value)) {
    if (!parsed.value.length) {
      return {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid empty batch request' } },
      };
    }
    const responses: JsonRpcResponse[] = [];
    for (const item of parsed.value) {
      const response = await handleMcpRequest(item as JsonRpcRequest, context);
      if (response !== null) responses.push(response);
    }
    if (!responses.length) {
      return { status: 202, headers };
    }
    return {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: responses,
    };
  }

  const response = await handleMcpRequest(parsed.value as JsonRpcRequest, context);
  if (response === null) {
    return { status: 202, headers };
  }

  return {
    status: 200,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: response,
  };
}
