import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';

const outfile = resolve(process.cwd(), 'api/_generated/mcp-bundle.mjs');
await mkdir(dirname(outfile), { recursive: true });

await build({
  stdin: {
    contents: [
      "export { handleMcpHttpRequest, safeTokenEqual } from './src/mcp/http';",
      "export { createSupabaseMcpStore, lookupSupabaseToken } from './src/mcp/supabaseStore';",
      "export { MCP_PROTOCOL_VERSION } from './src/mcp/types';",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true,
  outfile,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  logLevel: 'warning',
});

console.log('Built api/_generated/mcp-bundle.mjs');
