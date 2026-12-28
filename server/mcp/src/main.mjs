import { createApp } from './app.mjs';
import { loadConfig } from './config.mjs';
import { openDatabase } from './db.mjs';
import { firstRun } from './setup.mjs';

const config = loadConfig();
const db = openDatabase(config.database);
const { server, webhooks } = createApp({ db, issuer: config.issuer, maxUsers: config.maxUsers, adminUser: config.adminUser });

server.listen(config.port, config.host, () => {
  console.log(`Iron Muscle server: ${config.issuer}`);
  const link = firstRun(db, config.issuer);
  if (link) console.log(`Create the first account within 72 hours: ${link}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(async () => { await webhooks.close(); db.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
