
import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  HardDrive,
  RefreshCw,
  Server,
  Workflow,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import './MonitoringPage.css';
import MonitoringHistory from './MonitoringHistory';

type ContainerMetric = {
  id: string;
  name: string;
  service: string;
  image: string;
  state: string;
  status: string;
  health: string | null;
  cpuPercent: number | null;
  memoryUsageBytes: number | null;
  memoryLimitBytes: number | null;
  memoryPercent: number | null;
  metricsError: string | null;
};

type HealthService = {
  name: string;
  status: string;
  responseTimeMs: number;
};

type MonitoringData = {
  status: string;
  project: string;
  containerCount: number;
  containers: ContainerMetric[];
  checkedAt: string;
};

const serviceIcons: Record<string, typeof Server> = {
  api: Server,
  postgres: Database,
  redis: Zap,
  worker: Workflow,
};

function formatBytes(bytes: number | null) {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function MonitoringPage() {
  const [data, setData] = useState<MonitoringData | null>(null);
  const [health, setHealth] = useState<HealthService[]>([]);
  const [apiStatus, setApiStatus] = useState('checking');
  const [apiLatency, setApiLatency] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);

    try {
      const started = performance.now();

      const [containerResponse, healthResponse] = await Promise.all([
        fetch('/api/monitoring/containers', { cache: 'no-store' }),
        fetch('/api/health/details', { cache: 'no-store' }),
      ]);

      setApiLatency(Math.round(performance.now() - started));

      if (!healthResponse.ok) {
        throw new Error('Infrastructure health check failed');
      }

      const healthData = await healthResponse.json();
      setHealth(healthData.services || []);

      const apiResponse = await fetch('/api/health', {
        cache: 'no-store',
      });

      setApiStatus(apiResponse.ok ? 'online' : 'offline');

      if (!containerResponse.ok) {
        const result = await containerResponse.json();
        throw new Error(result.error || 'Container monitoring unavailable');
      }

      const monitoringData: MonitoringData = await containerResponse.json();

      setData(monitoringData);
      setError('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load monitoring data'
      );
      setApiStatus('offline');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refresh();

    const interval = window.setInterval(() => refresh(), 5000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  const getContainer = (service: string) =>
    data?.containers.find((container) => container.service === service);

  const getHealth = (service: string) =>
    health.find((item) => item.name === service);

  const services = [
    {
      key: 'api',
      label: 'URL Shortener API',
      description: 'HTTP application service',
      icon: Server,
      status: apiStatus,
      metric: apiLatency !== null ? `${apiLatency} ms` : '—',
      metricLabel: 'API CHECK',
    },
    {
      key: 'postgres',
      label: 'PostgreSQL',
      description: 'Persistent database',
      icon: Database,
      status: getHealth('postgres')?.status || 'checking',
      metric: getHealth('postgres')
        ? `${getHealth('postgres')!.responseTimeMs} ms`
        : '—',
      metricLabel: 'RESPONSE TIME',
    },
    {
      key: 'redis',
      label: 'Redis',
      description: 'Cache and click queue',
      icon: Zap,
      status: getHealth('redis')?.status || 'checking',
      metric: getHealth('redis')
        ? `${getHealth('redis')!.responseTimeMs} ms`
        : '—',
      metricLabel: 'RESPONSE TIME',
    },
    {
      key: 'worker',
      label: 'Background Worker',
      description: 'Asynchronous click processing',
      icon: Workflow,
      status: getContainer('worker')?.state === 'running' ? 'online' : 'offline',
      metric: getContainer('worker')?.state || 'unknown',
      metricLabel: 'CONTAINER STATE',
    },
  ];

  const runningCount =
    data?.containers.filter((container) => container.state === 'running').length || 0;

  return (
    <div className="monitoring-page">
      <div className="monitoring-heading">
        <div>
          <div className="monitoring-eyebrow">
            <Activity size={14} /> LIVE INFRASTRUCTURE TELEMETRY
          </div>
          <h2>Infrastructure monitoring</h2>
          <p>Live container resources and application service health.</p>
        </div>

        <button
          className="monitor-refresh"
          onClick={() => refresh(true)}
          disabled={refreshing}
        >
          <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
          {refreshing ? 'Refreshing' : 'Refresh now'}
        </button>
      </div>

      {error && (
        <div className="monitor-error">
          <AlertTriangle size={17} />
          <span>{error}</span>
        </div>
      )}

      <div className="monitor-summary-grid">
        <div className="monitor-summary-card">
          <span>CONTAINERS RUNNING</span>
          <strong>{loading ? '—' : `${runningCount}/${data?.containerCount ?? 0}`}</strong>
          <small>Compose application services</small>
        </div>
        <div className="monitor-summary-card">
          <span>API RESPONSE</span>
          <strong>{apiLatency !== null ? `${apiLatency} ms` : '—'}</strong>
          <small>Measured dashboard health requests</small>
        </div>
        <div className="monitor-summary-card">
          <span>MONITORING STATUS</span>
          <strong className="monitor-live-value">
            {error ? 'DEGRADED' : data ? 'LIVE' : 'CHECKING'}
          </strong>
          <small>Automatic refresh every 5 seconds</small>
        </div>
      </div>

      <section className="monitor-section">
        <div className="monitor-section-heading">
          <div>
            <h3>Application services</h3>
            <p>Connectivity and response-time checks</p>
          </div>
          <span>LIVE HEALTH</span>
        </div>

        <div className="monitor-service-grid">
          {services.map((service) => {
            const Icon = service.icon;
            const online = service.status === 'online';

            return (
              <div className="monitor-service-card" key={service.key}>
                <div className="monitor-service-top">
                  <div className="monitor-service-icon">
                    <Icon size={19} />
                  </div>
                  <span className={`monitor-status ${online ? 'online' : 'offline'}`}>
                    <i />
                    {service.status}
                  </span>
                </div>
                <h4>{service.label}</h4>
                <p>{service.description}</p>
                <div className="monitor-service-metric">
                  <strong>{service.metric}</strong>
                  <span>{service.metricLabel}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <MonitoringHistory />
      <section className="monitor-section">
        <div className="monitor-section-heading">
          <div>
            <h3>Docker containers</h3>
            <p>Live resource utilization for the backend Compose project</p>
          </div>
          <span>{data?.containerCount ?? 0} CONTAINERS</span>
        </div>

        <div className="container-list">
          {(data?.containers || []).map((container) => {
            const Icon = serviceIcons[container.service] || HardDrive;
            const running = container.state === 'running';

            return (
              <article className="container-row" key={container.id}>
                <div className="container-identity">
                  <div className="container-icon">
                    <Icon size={19} />
                  </div>
                  <div>
                    <strong>{container.name}</strong>
                    <span>{container.image}</span>
                  </div>
                </div>

                <div className="container-state">
                  <span className={`monitor-status ${running ? 'online' : 'offline'}`}>
                    <i />
                    {container.state}
                  </span>
                  <small>{container.health || container.status}</small>
                </div>

                <div className="container-resource">
                  <div className="resource-label">
                    <span>CPU</span>
                    <strong>
                      {container.cpuPercent !== null
                        ? `${container.cpuPercent.toFixed(2)}%`
                        : '—'}
                    </strong>
                  </div>
                  <div className="resource-track">
                    <span
                      style={{
                        width: `${Math.min(container.cpuPercent ?? 0, 100)}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="container-resource">
                  <div className="resource-label">
                    <span>MEMORY</span>
                    <strong>
                      {container.memoryPercent !== null
                        ? `${container.memoryPercent.toFixed(2)}%`
                        : '—'}
                    </strong>
                  </div>
                  <div className="resource-track memory-track">
                    <span
                      style={{
                        width: `${Math.min(container.memoryPercent ?? 0, 100)}%`,
                      }}
                    />
                  </div>
                  <small>
                    {formatBytes(container.memoryUsageBytes)} /{' '}
                    {formatBytes(container.memoryLimitBytes)}
                  </small>
                </div>
              </article>
            );
          })}

          {!data && !loading && (
            <div className="monitor-empty">
              <AlertTriangle size={20} />
              Container information is currently unavailable.
            </div>
          )}

          {loading && !data && (
            <div className="monitor-empty">Loading container metrics...</div>
          )}
        </div>
      </section>

      <div className="monitor-footer">
        <span>
          <CheckCircle2 size={14} />
          Read-only Docker monitoring
        </span>
        <span>
          Last updated:{' '}
          {data?.checkedAt
            ? new Date(data.checkedAt).toLocaleTimeString()
            : 'Waiting for data'}
        </span>
      </div>
    </div>
  );
}

export default MonitoringPage;
