
import { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  Play,
  Plus,
  RefreshCw,
} from 'lucide-react';

type LinkRecord = {
  code: string;
  short_path: string;
  url: string;
};

type LinkStats = {
  code: string;
  url: string;
  clicks: number;
  created_at: string;
};

export default function WorkflowLab() {
  const [destination, setDestination] = useState('https://example.com');
  const [link, setLink] = useState<LinkRecord | null>(null);
  const [stats, setStats] = useState<LinkStats | null>(null);
  const [cache, setCache] = useState('—');
  const [httpStatus, setHttpStatus] = useState('—');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'idle' | 'success' | 'error'>('idle');

  async function createLink() {
    setBusy(true);
    setMessage('Creating short URL...');
    setResult('idle');
    setStats(null);
    setCache('—');
    setHttpStatus('—');

    try {
      const response = await fetch('/api/shorten', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: destination.trim() }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create URL');

      setLink(data);
      setMessage('URL created and saved in PostgreSQL.');
      setResult('success');

      const statsResponse = await fetch(`/api/stats/${data.code}`);
      if (statsResponse.ok) {
        setStats(await statsResponse.json());
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Request failed');
      setResult('error');
    } finally {
      setBusy(false);
    }
  }

 async function testRedirect() {
  if (!link || busy) return;

  setBusy(true);
  setMessage('Testing redirect and waiting for the worker...');
  setResult('idle');

  try {
    // 1. Read click statistics before testing
    const beforeResponse = await fetch(`/api/stats/${link.code}`, {
      cache: 'no-store',
    });

    if (!beforeResponse.ok) {
      throw new Error('Could not read click statistics');
    }

    const before: LinkStats = await beforeResponse.json();
    setStats(before);

    // 2. Inspect redirect status and Redis cache
    const diagnosticResponse = await fetch(
      `/api/diagnostics/redirect/${link.code}`,
      { cache: 'no-store' }
    );

    if (!diagnosticResponse.ok) {
      throw new Error('Could not inspect redirect state');
    }

    const diagnostic = await diagnosticResponse.json();

    setHttpStatus(String(diagnostic.redirectStatus));
    setCache(diagnostic.cache);

    // 3. Perform the actual redirect test
    const response = await fetch(`/api/${link.code}`, {
      redirect: 'manual',
      cache: 'no-store',
    });

    if (response.status !== 302 && response.type !== 'opaqueredirect') {
      throw new Error(`Expected HTTP 302, received ${response.status}`);
    }

    // 4. Wait for the background worker to record the click
    let latest = before;
    let processed = false;

    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));

      const statsResponse = await fetch(`/api/stats/${link.code}`, {
        cache: 'no-store',
      });

      if (!statsResponse.ok) continue;

      latest = await statsResponse.json();
      setStats(latest);

      if (latest.clicks > before.clicks) {
        processed = true;
        break;
      }
    }

    // 5. Display final result
    setMessage(
      processed
        ? 'Worker processed the click. PostgreSQL recorded it.'
        : 'Redirect succeeded. Click is not yet recorded; check the worker.'
    );

    setResult(processed ? 'success' : 'idle');

  } catch (error) {
    setMessage(
      error instanceof Error ? error.message : 'Redirect test failed'
    );

    setResult('error');

  } finally {
    setBusy(false);
  }
}

  async function refreshStats() {
    if (!link || busy) return;

    setBusy(true);
    try {
      const response = await fetch(`/api/stats/${link.code}`, {
        cache: 'no-store',
      });

      if (!response.ok) throw new Error('Could not refresh statistics');

      setStats(await response.json());
      setMessage('Statistics refreshed from PostgreSQL.');
      setResult('success');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Refresh failed');
      setResult('error');
    } finally {
      setBusy(false);
    }
  }

  const shortUrl = link
    ? `http://localhost:3002${link.short_path}`
    : '';

  return (
    <section className="panel workflow-panel">
      <div className="panel-heading workflow-heading">
        <div>
          <div className="workflow-eyebrow">INTERACTIVE OPERATIONS</div>
          <h2>URL Workflow Lab</h2>
          <p>Run real requests through your Docker-based URL shortener.</p>
        </div>
        <span className="workflow-live"><i /> LIVE API</span>
      </div>

      <div className="workflow-create">
        <label htmlFor="destination-url">Destination URL</label>
        <div className="workflow-input-row">
          <input
            id="destination-url"
            type="url"
            value={destination}
            onChange={event => setDestination(event.target.value)}
            placeholder="https://example.com"
            disabled={busy}
          />
          <button
            onClick={createLink}
            disabled={busy || !destination.trim()}
          >
            {busy ? (
              <LoaderCircle className="spin" size={16} />
            ) : (
              <Plus size={16} />
            )}
            Create short URL
          </button>
        </div>
        <p className="workflow-hint">
          Creates a short URL through the API and saves it in PostgreSQL.
        </p>
      </div>

      <div className="workflow-steps">
        <div className="workflow-step">
          <CheckCircle2 size={20} />
          <strong>API</strong>
          <small>Create link</small>
        </div>
        <div className="workflow-step">
          <CheckCircle2 size={20} />
          <strong>PostgreSQL</strong>
          <small>Save URL</small>
        </div>
        <div className="workflow-step">
          <Play size={20} />
          <strong>Redis</strong>
          <small>Cache + queue</small>
        </div>
        <div className="workflow-step">
          <CheckCircle2 size={20} />
          <strong>Worker</strong>
          <small>Save click</small>
        </div>
      </div>

      {link && (
        <div className="workflow-result">
          <div className="workflow-result-top">
            <div>
              <span className="workflow-result-label">
                GENERATED SHORT URL
              </span>
              <a
                href={shortUrl}
                target="_blank"
                rel="noreferrer"
                className="workflow-short-url"
              >
                {shortUrl} <ExternalLink size={14} />
              </a>
            </div>

            <button
              className="workflow-test-button"
              onClick={testRedirect}
              disabled={busy}
            >
              {busy ? (
                <LoaderCircle className="spin" size={15} />
              ) : (
                <Play size={15} />
              )}
              Test redirect
            </button>
          </div>

          <div className="workflow-stats">
            <div>
              <span>SHORT CODE</span>
              <strong>{link.code}</strong>
            </div>
            <div>
              <span>POSTGRESQL CLICKS</span>
              <strong>{stats?.clicks ?? '—'}</strong>
            </div>
            <div>
              <span>HTTP REDIRECT</span>
              <strong>{httpStatus}</strong>
            </div>
            <div>
              <span>REDIS CACHE</span>
              <strong>{cache}</strong>
            </div>
          </div>

          <div className="workflow-destination">
            <span>DESTINATION</span>
            <strong>{link.url}</strong>
          </div>

          <button
            className="workflow-refresh"
            onClick={refreshStats}
            disabled={busy}
          >
            <RefreshCw size={14} />
            Refresh PostgreSQL statistics
          </button>
        </div>
      )}

      {message && (
        <div className={`workflow-message ${result}`}>
          {result === 'error' ? '!' : <CheckCircle2 size={16} />}
          <span>{message}</span>
        </div>
      )}
    </section>
  );
}
