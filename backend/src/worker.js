const { Pool } = require('pg');
const Redis = require('ioredis');
const config = require('./config');

const pool = new Pool({ connectionString: config.databaseUrl });
const redis = new Redis(config.redisUrl);

let running = true;

async function run() {
  console.log('Worker started, waiting for clicks');
  while (running) {
    try {
      // Block for up to 5s waiting for a click event, then loop (so we can notice shutdown).
      const result = await redis.brpop('clicks', 5);
      if (!result) continue;
      const code = result[1];
      await pool.query('UPDATE links SET clicks = clicks + 1 WHERE code = $1', [code]);
    } catch (err) {
      console.error('worker error:', err.message);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  await pool.end();
  redis.disconnect();
  console.log('Worker stopped');
}

function shutdown(signal) {
  console.log(`${signal} received, stopping worker`);
  running = false;
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

run();
