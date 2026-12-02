const express = require('express');
const crypto = require('crypto');
const os = require('os');
const { Pool } = require('pg');
const Redis = require('ioredis');
const config = require('./config');

const app = express();
app.use(express.json());

const pool = new Pool({ connectionString: config.databaseUrl });
const redis = new Redis(config.redisUrl);

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function makeCode(length = 7) {
  const bytes = crypto.randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

function isValidUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

// Identify which API instance handled the request.
app.get('/instance', (req, res) => {
  res.json({
    service: 'api',
    instance: os.hostname(),
    pid: process.pid,
    checkedAt: new Date().toISOString()
  });
});

// Health check: load balancers and Kubernetes will call this later.
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    await redis.ping();
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('health check failed:', err.message);
    res.status(503).json({ status: 'unhealthy' });
  }
});

// Detailed, read-only infrastructure health check.
app.get('/health/details', async (req, res) => {
  const check = async (name, operation) => {
    const started = Date.now();

    try {
      await operation();

      return {
        name,
        status: 'online',
        responseTimeMs: Date.now() - started
      };
    } catch (err) {
      console.error(`${name} health check failed:`, err.message);

      return {
        name,
        status: 'offline',
        responseTimeMs: Date.now() - started
      };
    }
  };

  const services = await Promise.all([
    check('postgres', () => pool.query('SELECT 1')),
    check('redis', () => redis.ping())
  ]);

  const allOnline = services.every(service => service.status === 'online');

  res.json({
    status: allOnline ? 'ok' : 'degraded',
    services,
    checkedAt: new Date().toISOString()
  });
});


// Read-only Docker container monitoring endpoint.
app.get('/monitoring/containers', async (req, res) => {
  const dockerApiUrl = process.env.DOCKER_API_URL;

  if (!dockerApiUrl) {
    return res.status(503).json({
      status: 'unavailable',
      error: 'Docker monitoring is not configured'
    });
  }

  try {
    const response = await fetch(
      `${dockerApiUrl}/containers/json?all=1`,
      { signal: AbortSignal.timeout(5000) }
    );

    if (!response.ok) {
      throw new Error(`Docker API returned HTTP ${response.status}`);
    }

    const allContainers = await response.json();

    // Only monitor containers belonging to this Compose project.
    const containers = allContainers.filter(
  container =>
    container.Labels?.['com.docker.compose.project'] === 'backend' &&
    container.Labels?.['com.docker.compose.service'] !== 'docker-proxy'
);
    const monitoredContainers = await Promise.all(
      containers.map(async container => {
        const service =
          container.Labels?.['com.docker.compose.service'] || 'unknown';

        const result = {
          id: container.Id.slice(0, 12),
          name: (container.Names?.[0] || '').replace(/^\//, ''),
          service,
          image: container.Image,
          state: container.State,
          status: container.Status,
          health: container.Health?.Status || null,
          cpuPercent: null,
          memoryUsageBytes: null,
          memoryLimitBytes: null,
          memoryPercent: null,
          metricsError: null
        };

        // Exited containers have no live resource statistics.
        if (container.State !== 'running') {
          return result;
        }

        try {
          const statsResponse = await fetch(
            `${dockerApiUrl}/containers/${container.Id}/stats?stream=false`,
            { signal: AbortSignal.timeout(5000) }
          );

          if (!statsResponse.ok) {
            throw new Error(`Stats API returned HTTP ${statsResponse.status}`);
          }

          const stats = await statsResponse.json();

          // Calculate CPU percentage from Docker's cumulative counters.
          const cpuUsage = stats.cpu_stats?.cpu_usage?.total_usage;
          const previousCpuUsage =
            stats.precpu_stats?.cpu_usage?.total_usage;

          const systemUsage = stats.cpu_stats?.system_cpu_usage;
          const previousSystemUsage =
            stats.precpu_stats?.system_cpu_usage;

          const cpuDelta = cpuUsage - previousCpuUsage;
          const systemDelta = systemUsage - previousSystemUsage;

          const cpuCount =
            stats.cpu_stats?.online_cpus ||
            stats.cpu_stats?.cpu_usage?.percpu_usage?.length ||
            1;

          if (
            Number.isFinite(cpuDelta) &&
            Number.isFinite(systemDelta) &&
            cpuDelta >= 0 &&
            systemDelta > 0
          ) {
            result.cpuPercent = Number(
              ((cpuDelta / systemDelta) * cpuCount * 100).toFixed(2)
            );
          }

          // Exclude inactive file cache where Docker reports it.
          const memory = stats.memory_stats || {};
          const cache =
            memory.stats?.inactive_file ??
            memory.stats?.cache ??
            0;

          if (
            Number.isFinite(memory.usage) &&
            Number.isFinite(memory.limit)
          ) {
            result.memoryUsageBytes = Math.max(0, memory.usage - cache);
            result.memoryLimitBytes = memory.limit;

            if (memory.limit > 0) {
              result.memoryPercent = Number(
                ((result.memoryUsageBytes / memory.limit) * 100).toFixed(2)
              );
            }
          }
        } catch (statsError) {
          result.metricsError = 'Resource statistics unavailable';
          console.error(
            `Container stats failed for ${result.name}:`,
            statsError.message
          );
        }

        return result;
      })
    );

    res.set('Cache-Control', 'no-store');

    res.json({
      status: 'ok',
      project: 'backend',
      containerCount: monitoredContainers.length,
      containers: monitoredContainers,
      checkedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error('Docker monitoring failed:', err.message);

    res.status(503).json({
      status: 'unavailable',
      error: 'Could not retrieve Docker monitoring information',
      checkedAt: new Date().toISOString()
    });
  }
});

// Historical infrastructure metrics endpoint.
app.get('/monitoring/history', async (req, res) => {
  const ranges = {
    '1h': {
      interval: '1 hour',
      bucket: '1 minute',
      bucketMinutes: 1
    },
    '6h': {
      interval: '6 hours',
      bucket: '5 minutes',
      bucketMinutes: 5
    },
    '24h': {
      interval: '24 hours',
      bucket: '15 minutes',
      bucketMinutes: 15
    }
  };

  const range = req.query.range || '1h';
  const service = req.query.service || null;

  if (!ranges[range]) {
    return res.status(400).json({
      status: 'error',
      error: 'Invalid range. Use 1h, 6h, or 24h.'
    });
  }

  if (service && (typeof service !== 'string' || service.length > 64)) {
    return res.status(400).json({
      status: 'error',
      error: 'Invalid service filter.'
    });
  }

  const selectedRange = ranges[range];

  try {
    const { rows } = await pool.query(
      `
      SELECT
        date_bin(
          $1::interval,
          collected_at,
          TIMESTAMPTZ '2000-01-01 00:00:00+00'
        ) AS bucket,
        container_id,
        container_name,
        service,
        ROUND(AVG(cpu_percent)::numeric, 2) AS avg_cpu_percent,
        ROUND(AVG(memory_percent)::numeric, 2) AS avg_memory_percent,
        AVG(memory_usage_bytes)::bigint AS avg_memory_usage_bytes,
        AVG(memory_limit_bytes)::bigint AS avg_memory_limit_bytes,
        COUNT(*)::integer AS sample_count
      FROM container_metrics
      WHERE collected_at >= NOW() - $2::interval
        AND ($3::text IS NULL OR service = $3)
      GROUP BY
        bucket,
        container_id,
        container_name,
        service
      ORDER BY bucket ASC, service ASC, container_name ASC
      `,
      [
        selectedRange.bucket,
        selectedRange.interval,
        service
      ]
    );

    res.set('Cache-Control', 'no-store');

    res.json({
      status: 'ok',
      range,
      bucketMinutes: selectedRange.bucketMinutes,
      service,
      pointCount: rows.length,
      points: rows,
      checkedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error('Historical metrics query failed:', err.message);

    res.status(500).json({
      status: 'error',
      error: 'Could not retrieve historical metrics.'
    });
  }
});

app.post('/shorten', async (req, res) => {
  const { url } = req.body || {};
  if (!url || !isValidUrl(url)) {
    return res.status(400).json({ error: 'A valid http(s) url is required' });
  }

  // Retry in the unlikely event of a code collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = makeCode();
    try {
      await pool.query('INSERT INTO links (code, url) VALUES ($1, $2)', [code, url]);
      return res.status(201).json({ code, short_path: `/${code}`, url });
    } catch (err) {
      if (err.code !== '23505') {
        console.error('insert failed:', err.message);
        return res.status(500).json({ error: 'Internal error' });
      }
    }
  }
  res.status(500).json({ error: 'Could not generate a unique code' });
});

app.get('/stats/:code', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT code, url, clicks, created_at FROM links WHERE code = $1',
    [req.params.code]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
  res.json(rows[0]);
});


// Read-only redirect diagnostic. Does not queue a click or modify the cache.
app.get('/diagnostics/redirect/:code', async (req, res) => {
  const { code } = req.params;

  try {
    const cachedUrl = await redis.get(`link:${code}`);
    const cacheHit = Boolean(cachedUrl);

    let url = cachedUrl;

    if (!url) {
      const { rows } = await pool.query(
        'SELECT url FROM links WHERE code = $1',
        [code]
      );

      if (rows.length === 0) {
        return res.status(404).json({ error: 'Not found' });
      }

      url = rows[0].url;
    }

    res.json({
      code,
      redirectStatus: 302,
      cache: cacheHit ? 'HIT' : 'MISS',
      destination: url
    });
  } catch (err) {
    console.error('redirect diagnostic failed:', err.message);
    res.status(500).json({ error: 'Diagnostic failed' });
  }
});


app.get('/:code', async (req, res) => {
  const { code } = req.params;
  try {
    // 1. Try the cache first.
    let url = await redis.get(`link:${code}`);
    let cacheHit = Boolean(url);

    // 2. Fall back to the database, then populate the cache.
    if (!url) {
      const { rows } = await pool.query('SELECT url FROM links WHERE code = $1', [code]);
      if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
      url = rows[0].url;
      await redis.set(`link:${code}`, url, 'EX', config.cacheTtlSeconds);
    }

    // 3. Record the click asynchronously; the worker will pick it up.
    await redis.lpush('clicks', code);

    res.set('X-Cache', cacheHit ? 'HIT' : 'MISS');
    res.redirect(302, url);
  } catch (err) {
    console.error('redirect failed:', err.message);
    res.status(500).json({ error: 'Internal error' });
  }
});

const server = app.listen(config.port, config.host, () => {
  console.log(`API listening on port ${config.port}`);
});

// Graceful shutdown: finish in-flight requests when the process is told to stop.
// Orchestrators (systemd, Docker, Kubernetes) all send SIGTERM first.
function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  server.close(async () => {
    await pool.end();
    redis.disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
