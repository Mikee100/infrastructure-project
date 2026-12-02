const express = require('express');
const crypto = require('crypto');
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
