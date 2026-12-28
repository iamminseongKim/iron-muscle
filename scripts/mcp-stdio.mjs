#!/usr/bin/env node
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

globalThis.crypto ??= webcrypto;

// MCP clients may launch this script from any working directory.
const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const options = {
    backup: process.env.IRON_MUSCLE_BACKUP || '',
    inbox: process.env.IRON_MUSCLE_INBOX || '',
    locale: process.env.IRON_MUSCLE_LOCALE || 'ko',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--backup' && argv[i + 1]) {
      options.backup = argv[++i];
    } else if (arg === '--inbox' && argv[i + 1]) {
      options.inbox = argv[++i];
    } else if (arg === '--locale' && argv[i + 1]) {
      options.locale = argv[++i];
    } else if (arg === '--help' || arg === '-h') {
      process.stderr.write(
        'Usage: node scripts/mcp-stdio.mjs [--backup <backup.json>] [--inbox <inbox.json>] [--locale <ko|en|ja|zh-CN|zh-TW|es|fr|de>]\n'
      );
      process.exit(0);
    }
  }
  if (!options.inbox) {
    options.inbox = options.backup
      ? `${options.backup}.inbox.json`
      : resolve(process.cwd(), 'iron-muscle-inbox.json');
  }
  return options;
}

async function loadMcpRuntime() {
  const built = await build({
    stdin: {
      contents: [
        "export { handleMcpRequest } from './src/mcp/core';",
        "export { parseBackup } from './src/utils/backup';",
      ].join('\n'),
      resolveDir: PROJECT_ROOT,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent',
  });
  const encoded = Buffer.from(built.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${encoded}`);
}

function emptyBackup() {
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { handleMcpRequest, parseBackup } = await loadMcpRuntime();

  const store = {
    async loadBackup() {
      if (!options.backup || !existsSync(options.backup)) {
        return emptyBackup();
      }
      const raw = await readFile(options.backup, 'utf8');
      return parseBackup(raw);
    },
    async listDrafts() {
      if (!existsSync(options.inbox)) return [];
      // Fail instead of treating a damaged inbox as empty, which would overwrite its drafts.
      let parsed;
      try {
        parsed = JSON.parse(await readFile(options.inbox, 'utf8'));
      } catch (error) {
        throw new Error(`Cannot read draft inbox: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!Array.isArray(parsed)) throw new Error('Cannot read draft inbox: expected a JSON array');
      return parsed;
    },
    async queueDraft(draft) {
      const existing = await this.listDrafts();
      const next = [draft, ...existing];
      const dir = dirname(options.inbox);
      if (!existsSync(dir)) {
        await mkdir(dir, { recursive: true });
      }
      const temporary = `${options.inbox}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(next, null, 2), 'utf8');
      await rename(temporary, options.inbox);
      return draft;
    },
  };

  const context = {
    store,
    defaultLocale: options.locale,
    serverName: 'iron-muscle-mcp',
    serverVersion: '0.1.0',
  };

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

  async function handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let request;
    try {
      request = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`
      );
      return;
    }

    const response = await handleMcpRequest(request, context);
    if (response !== null) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  }

  // One request at a time: queueDraft is a read-modify-write on the inbox file.
  // Reading ends when stdin closes, after every received request has been answered.
  for await (const line of rl) {
    await handleLine(line);
  }
}

main().catch(error => {
  process.stderr.write(`[iron-muscle-mcp] fatal: ${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exit(1);
});
