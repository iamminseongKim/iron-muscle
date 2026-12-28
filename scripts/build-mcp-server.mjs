// Bundles the shared TypeScript MCP core for the self-hosted server in server/mcp.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

await build({
  stdin: {
    contents: [
      "export { handleMcpHttpRequest } from './src/mcp/http';",
      "export { parseBackup } from './src/utils/backup';",
      "export { t, detectLanguage } from './src/i18n';",
    ].join('\n'),
    resolveDir: root,
  },
  bundle: true,
  outfile: resolve(root, 'server/mcp/_generated/core.mjs'),
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'warning',
});

console.log('Built server/mcp/_generated/core.mjs');
