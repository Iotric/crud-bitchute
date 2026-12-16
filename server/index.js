import app from './app.js';
import config from './config.js';
import { connectDB, disconnectDB } from './db.js';
import { closeDataxx } from './lib/dataxx.js';

await connectDB();
const server = app.listen(config.port, config.host, () => {
  console.log(`Accountly API listening on http://${config.host}:${config.port}`);
});

async function shutdown() {
  server.close(async () => {
    try {
      await closeDataxx();
    } finally {
      await disconnectDB();
      process.exit(0);
    }
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

export default app;
