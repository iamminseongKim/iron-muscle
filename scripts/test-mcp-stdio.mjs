import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const server = join(dirname(fileURLToPath(import.meta.url)), 'mcp-stdio.mjs');
const workdir = await mkdtemp(join(tmpdir(), 'iron-mcp-'));
const inbox = join(workdir, 'inbox.json');

const draft = (id, title) => ({
  jsonrpc: '2.0', id, method: 'tools/call',
  params: { name: 'queue_workout_draft', arguments: { raw: JSON.stringify({ title, exercises: [{ name: 'Unknown lift', sets: 3, reps: 10 }] }) } },
});

// Runs outside the repository and closes stdin immediately after the last request.
function run(lines) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [server, '--inbox', inbox], { cwd: workdir });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0
      ? resolve(stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)))
      : reject(new Error(`exit ${code}: ${stderr}`)));
    child.stdin.end(lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n'));
  });
}

try {
  // Back-to-back drafts are all kept, and every request is answered in order.
  const responses = await run([draft(1, 'A'), draft(2, 'B'), draft(3, 'C')]);
  assert.deepEqual(responses.map(item => item.id), [1, 2, 3]);
  assert.ok(responses.every(item => !item.result.isError));
  assert.deepEqual(JSON.parse(await readFile(inbox, 'utf8')).map(item => item.workout.title), ['C', 'B', 'A']);
  assert.deepEqual(await readdir(workdir), ['inbox.json'], 'no temporary files remain');

  // Malformed input does not stop the server.
  const recovered = await run(['{bad', 'null', { jsonrpc: '2.0', id: 9, method: 'ping' }]);
  assert.deepEqual(recovered.map(item => item.error?.code ?? 'ok'), [-32700, -32600, 'ok']);

  // A damaged inbox is reported and left untouched.
  await writeFile(inbox, '[{"id":', 'utf8');
  const [damaged] = await run([draft(4, 'D')]);
  assert.equal(damaged.result.isError, true);
  assert.equal(await readFile(inbox, 'utf8'), '[{"id":');
} finally {
  await rm(workdir, { recursive: true, force: true });
}

console.log('MCP stdio ordering, inbox safety, and working directory tests passed');
