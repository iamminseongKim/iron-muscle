import { createApp } from './app.mjs';
import { loadConfig } from './config.mjs';
import { openDatabase } from './db.mjs';

const config = loadConfig();
const db = openDatabase(config.database);
const { server } = createApp({ db, issuer: config.issuer, maxUsers: config.maxUsers });

server.listen(config.port, config.host, () => console.log(`Iron Muscle MCP: ${config.issuer}/mcp`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close(() => { db.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
