import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createLink, findUserByName, revokeAccess } from './accounts.mjs';
import { loadConfig } from './config.mjs';
import { openDatabase, saveBackup } from './db.mjs';

const USAGE = `Usage: node src/admin.mjs <command>
  invite                          Create a one-time sign-up link (72 hours)
  reset <user>                    Create a one-time password link; using it ends all connections
  users                           List accounts
  revoke <user>                   Disconnect every AI app and session of a user
  delete-user <user> --yes        Delete an account with its backup and drafts
  clients                         List registered AI apps
  add-client <name> <redirect-uri>... [--secret-post | --secret-basic]
  remove-client <id>
  import <user> <backup.json>     Replace a user's server copy with a backup file
  backup <new-file.sqlite>        Write a consistent copy of the database`;

const config = loadConfig();
const db = openDatabase(config.database);
const [command, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter(item => item.startsWith('--')));
const args = rest.filter(item => !item.startsWith('--'));

function fail(message) {
  console.error(message);
  process.exit(1);
}
function user() {
  return findUserByName(db, args[0] || '') || fail(`Unknown user: ${args[0] || '(missing)'}`);
}
const link = token => `${config.issuer}/link/${token}`;

switch (command) {
  case 'invite':
    console.log(link(createLink(db, 'invite')));
    break;
  case 'reset':
    console.log(link(createLink(db, 'reset', user().id)));
    break;
  case 'users':
    console.table(db.prepare(`select username, datetime(created_at / 1000, 'unixepoch') as created_utc,
      (select count(*) from oidc where account_id = users.id and model = 'RefreshToken' and json_extract(payload, '$.consumed') is null) as connections
      from users order by username`).all());
    break;
  case 'revoke':
    revokeAccess(db, user().id);
    console.log(`Disconnected ${args[0]}`);
    break;
  case 'delete-user': {
    const { id } = user();
    if (!flags.has('--yes')) fail(`This permanently deletes ${args[0]} and all server data. Add --yes to continue.`);
    revokeAccess(db, id);
    db.prepare('delete from users where id = ?').run(id);
    console.log(`Deleted ${args[0]}`);
    break;
  }
  case 'clients':
    for (const row of db.prepare('select metadata from clients order by created_at').all()) {
      const { client_id, client_name, redirect_uris, token_endpoint_auth_method } = JSON.parse(row.metadata);
      console.log({ client_id, client_name, redirect_uris, token_endpoint_auth_method });
    }
    break;
  case 'add-client': {
    const [name, ...redirects] = args;
    if (!name || !redirects.length) fail(USAGE);
    for (const redirect of redirects) {
      const { protocol, hostname } = new URL(redirect);
      if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) fail(`Redirect must use https: ${redirect}`);
    }
    const method = flags.has('--secret-post') ? 'client_secret_post' : flags.has('--secret-basic') ? 'client_secret_basic' : 'none';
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
    console.log(`Client ID: ${metadata.client_id}`);
    if (metadata.client_secret) console.log(`Client secret: ${metadata.client_secret}`);
    break;
  }
  case 'remove-client': {
    if (!db.prepare('delete from clients where id = ?').run(args[0] || '').changes) fail('Unknown client');
    db.prepare("delete from oidc where json_extract(payload, '$.clientId') = ?").run(args[0]);
    console.log('Removed');
    break;
  }
  case 'import':
    saveBackup(db, user().id, readFileSync(args[1] || fail(USAGE), 'utf8'));
    console.log(`Imported backup for ${args[0]}`);
    break;
  case 'backup':
    db.prepare('vacuum into ?').run(args[0] || fail(USAGE));
    console.log(`Saved ${args[0]}`);
    break;
  default:
    fail(USAGE);
}
db.close();
