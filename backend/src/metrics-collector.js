const { Pool } = require('pg');

const DATABASE_URL = process.env.DATABASE_URL;
const MONITORING_API_URL =
  process.env.MONITORING_API_URL ||
  'http://api:3000/monitoring/containers';

const COLLECTION_INTERVAL_MS = parseInt(
  process.env.COLLECTION_INTERVAL_MS || '15000',
  10
);

const RETENTION_DAYS = parseInt(
  process.env.METRICS_RETENTION_DAYS || '7',
  10
);

if (!DATABASE_URL) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: DATABASE_URL,
});

let running = true;
let lastCleanup = 0;

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function collectMetrics() {
  const response = await fetch(MONITORING_API_URL, {
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(
      `Monitoring API returned HTTP ${response.status}`
    );
  }

  const data = await response.json();

  if (data.status !== 'ok' || !Array.isArray(data.containers)) {
    throw new Error('Invalid monitoring API response.');
  }

  const containers = data.containers.filter(
    (container) => container.state === 'running'
  );

  if (containers.length === 0) {
    console.log('No running containers to collect.');
    return;
  }

  const values = [];
  const placeholders = [];

  for (let i = 0; i < containers.length; i++) {
    const container = containers[i];
    const offset = i * 10;

    placeholders.push(
      `($${offset + 1}, $${offset + 2}, $${offset + 3},
        $${offset + 4}, $${offset + 5}, $${offset + 6},
        $${offset + 7}, $${offset + 8}, $${offset + 9},
        $${offset + 10})`
    );

    values.push(
      container.id,
      container.name,
      container.service,
      container.state,
      container.status || null,
      container.cpuPercent,
      container.memoryUsageBytes,
      container.memoryLimitBytes,
      container.memoryPercent,
      data.checkedAt || new Date().toISOString()
    );
  }

  const query = `
    INSERT INTO container_metrics (
      container_id,
      container_name,
      service,
      state,
      status,
      cpu_percent,
      memory_usage_bytes,
      memory_limit_bytes,
      memory_percent,
      collected_at
    )
    VALUES ${placeholders.join(', ')}
  `;

  await pool.query(query, values);

  console.log(
    `[${new Date().toISOString()}] Saved metrics for ${containers.length} containers.`
  );
}

async function cleanupOldMetrics() {
  const now = Date.now();

  // Run retention cleanup at most once every hour.
  if (now - lastCleanup < 60 * 60 * 1000) {
    return;
  }

  const result = await pool.query(
    `DELETE FROM container_metrics
     WHERE collected_at < NOW() - ($1 * INTERVAL '1 day')`,
    [RETENTION_DAYS]
  );

  lastCleanup = now;

  if (result.rowCount > 0) {
    console.log(
      `Removed ${result.rowCount} expired metric records.`
    );
  }
}

async function startCollector() {
  console.log('Infrastructure metrics collector started.');
  console.log(`Monitoring API: ${MONITORING_API_URL}`);
  console.log(`Collection interval: ${COLLECTION_INTERVAL_MS}ms`);
  console.log(`Retention: ${RETENTION_DAYS} days`);

  while (running) {
    try {
      await collectMetrics();
      await cleanupOldMetrics();
    } catch (error) {
      console.error(
        `[${new Date().toISOString()}] Collection failed:`,
        error.message
      );
    }

    if (running) {
      await sleep(COLLECTION_INTERVAL_MS);
    }
  }

  await pool.end();
  console.log('Metrics collector stopped.');
}

function shutdown(signal) {
  console.log(`${signal} received. Stopping collector...`);
  running = false;
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

startCollector().catch(async (error) => {
  console.error('Collector failed:', error);
  await pool.end();
  process.exit(1);
});