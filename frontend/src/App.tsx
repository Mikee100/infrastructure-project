
import { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Box,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Cloud,
  Code2,
  Container,
  Database,
  Gauge,
  GitBranch,
  HardDrive,
  LayoutDashboard,
  Network,
  Play,
  RefreshCw,
  Scale,
  Server,
  Settings,
  ShieldCheck,
  Terminal,
  Workflow,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './App.css';
import WorkflowLab from './WorkflowLab';
import MonitoringPage from './MonitoringPage';
import LoadBalancingPage from './LoadBalancingPage';


const navigation = [
  {
    title: 'MAIN',
    items: [
      { label: 'Overview', icon: LayoutDashboard },
      { label: 'Architecture', icon: Network },
      { label: 'Containers', icon: Container },
    ],
  },
  {
    title: 'INFRASTRUCTURE',
    items: [
      { label: 'Databases', icon: Database },
      { label: 'Workers', icon: Workflow },
      { label: 'Networking', icon: GitBranch },
      { label: 'Storage', icon: HardDrive },
    ],
  },
  {
    title: 'OPERATIONS',
    items: [
      { label: 'Monitoring', icon: Activity },
      { label: 'Load Balancing', icon: Scale },
      { label: 'Logs', icon: Terminal },
      { label: 'CI / CD', icon: Play },
    ],
  },
  {
    title: 'ENGINEERING',
    items: [
      { label: 'Terraform', icon: Cloud },
      { label: 'Kubernetes', icon: Box },
      { label: 'Learning roadmap', icon: Code2 },
    ],
  },
];

const chartData = [
  { time: '09:00', cpu: 18, memory: 36 },
  { time: '10:00', cpu: 24, memory: 39 },
  { time: '11:00', cpu: 20, memory: 38 },
  { time: '12:00', cpu: 32, memory: 44 },
  { time: '13:00', cpu: 27, memory: 42 },
  { time: '14:00', cpu: 38, memory: 48 },
  { time: '15:00', cpu: 30, memory: 46 },
  { time: '16:00', cpu: 34, memory: 49 },
];

const initialNodes: Node[] = [
  {
    id: 'browser',
    position: { x: 30, y: 130 },
    data: { label: 'Browser\nClient request' },
    style: {
      background: '#17243a',
      color: '#dbeafe',
      border: '1px solid #35547b',
    },
  },
  {
    id: 'api',
    position: { x: 290, y: 130 },
    data: { label: 'URL Shortener API\nNode.js · Express' },
    style: {
      background: '#102f2b',
      color: '#a7f3d0',
      border: '1px solid #237c64',
      width: 190,
    },
  },
  {
    id: 'redis',
    position: { x: 590, y: 35 },
    data: { label: 'Redis\nCache + click queue' },
    style: {
      background: '#351d22',
      color: '#fecaca',
      border: '1px solid #94434b',
      width: 180,
    },
  },
  {
    id: 'postgres',
    position: { x: 590, y: 220 },
    data: { label: 'PostgreSQL\nPersistent storage' },
    style: {
      background: '#172b43',
      color: '#bfdbfe',
      border: '1px solid #3c6c9e',
      width: 180,
    },
  },
  {
    id: 'worker',
    position: { x: 890, y: 35 },
    data: { label: 'Background Worker\nProcesses click events' },
    style: {
      background: '#302747',
      color: '#ddd6fe',
      border: '1px solid #7256a8',
      width: 200,
    },
  },
];

const initialEdges: Edge[] = [
  {
    id: 'e1',
    source: 'browser',
    target: 'api',
    animated: true,
    label: 'HTTP',
  },
  {
    id: 'e2',
    source: 'api',
    target: 'redis',
    animated: true,
    label: 'Cache / queue',
  },
  {
    id: 'e3',
    source: 'api',
    target: 'postgres',
    label: 'Read / write',
  },
  {
    id: 'e4',
    source: 'redis',
    target: 'worker',
    animated: true,
    label: 'BRPOP events',
  },
  {
    id: 'e5',
    source: 'worker',
    target: 'postgres',
    label: 'Save clicks',
  },
];

const events = [
  {
    time: '16:21:08',
    title: 'API service started',
    detail: 'Container port 3000 · host port 3002',
    type: 'success',
  },
  {
    time: '16:18:42',
    title: 'Redis connection healthy',
    detail: 'Compose Redis service responded to PING',
    type: 'success',
  },
  {
    time: '16:12:15',
    title: 'Docker network created',
    detail: 'Compose network backend_default is available',
    type: 'info',
  },
  {
    time: '15:58:03',
    title: 'Dashboard environment prepared',
    detail: 'React + Vite development server',
    type: 'info',
  },
];

function App() {
  const [activePage, setActivePage] = useState('Overview');

  const [apiStatus, setApiStatus] = useState<
    'checking' | 'online' | 'offline'
  >('checking');

  const [postgresStatus, setPostgresStatus] = useState<
    'checking' | 'online' | 'offline'
  >('checking');

  const [redisStatus, setRedisStatus] = useState<
    'checking' | 'online' | 'offline'
  >('checking');

  const [postgresLatency, setPostgresLatency] = useState<number | null>(null);
  const [redisLatency, setRedisLatency] = useState<number | null>(null);

  useEffect(() => {
    const checkInfrastructure = async () => {
      try {
        const [apiResponse, detailsResponse] = await Promise.all([
          fetch('/api/health'),
          fetch('/api/health/details'),
        ]);

        if (!apiResponse.ok) {
          setApiStatus('offline');
        } else {
          const apiData = await apiResponse.json();
          setApiStatus(apiData.status === 'ok' ? 'online' : 'offline');
        }

        if (!detailsResponse.ok) {
          throw new Error('Infrastructure health check failed');
        }

        const details = await detailsResponse.json();

        const postgres = details.services.find(
          (service: { name: string }) => service.name === 'postgres'
        );

        const redis = details.services.find(
          (service: { name: string }) => service.name === 'redis'
        );

        setPostgresStatus(
          postgres?.status === 'online' ? 'online' : 'offline'
        );

        setRedisStatus(
          redis?.status === 'online' ? 'online' : 'offline'
        );

        setPostgresLatency(
          typeof postgres?.responseTimeMs === 'number'
            ? postgres.responseTimeMs
            : null
        );

        setRedisLatency(
          typeof redis?.responseTimeMs === 'number'
            ? redis.responseTimeMs
            : null
        );
      } catch {
        setApiStatus('offline');
        setPostgresStatus('offline');
        setRedisStatus('offline');
        setPostgresLatency(null);
        setRedisLatency(null);
      }
    };

    checkInfrastructure();

    const interval = setInterval(checkInfrastructure, 10000);

    return () => clearInterval(interval);
  }, []);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Gauge size={21} />
          </div>
          <div>
            <div className="brand-name">
              INFRA<span>CORE</span>
            </div>
            <div className="brand-caption">CONTROL CENTER</div>
          </div>
        </div>

        <div className="workspace">
          <div className="workspace-icon">
            <Server size={17} />
          </div>
          <div className="workspace-copy">
            <strong>URL Shortener</strong>
            <span>Local environment</span>
          </div>
          <ChevronDown size={15} className="muted-icon" />
        </div>

        <nav className="navigation">
          {navigation.map((group) => (
            <div className="nav-group" key={group.title}>
              <div className="nav-heading">{group.title}</div>

              {group.items.map(({ label, icon: Icon }) => (
                <button
                  key={label}
                  className={`nav-link ${
                    activePage === label ? 'active' : ''
                  }`}
                  onClick={() => setActivePage(label)}
                >
                  <Icon size={17} strokeWidth={1.8} />
                  <span>{label}</span>
                  {label === 'Monitoring' && (
                    <span className="nav-dot" />
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="learning-card">
            <div className="learning-icon">
              <Zap size={17} />
            </div>
            <strong>Infrastructure journey</strong>
            <p>
              Build, deploy and understand your own production-style system.
            </p>
            <div className="progress-track">
              <span />
            </div>
            <small>Stage 2 of 7 · Docker</small>
          </div>

          <button className="nav-link settings-link">
            <Settings size={17} /> Settings
          </button>

          <div className="profile">
            <div className="avatar">M</div>
            <div>
              <strong>Local workspace</strong>
              <span>Administrator</span>
            </div>
            <CircleHelp size={17} className="muted-icon" />
          </div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <span>/</span> Infrastructure <span>/</span>{' '}
            <strong>{activePage}</strong>
          </div>

          <div className="topbar-actions">
            <div className="demo-label">
              <span /> DEMO DATA
            </div>
            <button className="icon-button" aria-label="Notifications">
              <Bell size={18} />
              <i />
            </button>
            <div className="topbar-divider" />
            <div className="environment">
              <span className="environment-dot" /> LOCAL DEVELOPMENT{' '}
              <ChevronDown size={14} />
            </div>
          </div>
        </header>

        <div className="page-content">
          <section className="welcome-row">
            <div>
              <div className="eyebrow">
                <span className="eyebrow-line" />
                {activePage === 'Monitoring'
                  ? 'LIVE INFRASTRUCTURE TELEMETRY'
                  : 'INFRASTRUCTURE OVERVIEW'}
              </div>

              <h1>
                {activePage === 'Overview' ? 'Good afternoon.' : activePage}
              </h1>

              <p className="page-subtitle">
                {activePage === 'Monitoring'
                  ? 'Live health and resource metrics for your Docker containers.'
                  : 'Your infrastructure, visualized in one place.'}
              </p>
            </div>

            <button
              className="refresh-button"
              onClick={() => window.location.reload()}
            >
              <RefreshCw size={15} /> Refresh view
            </button>
          </section>

         {activePage === 'Monitoring' ? (
  <MonitoringPage />
) : activePage === 'Load Balancing' ? (
  <LoadBalancingPage />
) : (
            <>
              <section className="system-banner">
                <div className="system-status-icon">
                  <ShieldCheck size={22} />
                </div>

                <div className="system-status-copy">
                  <strong>Docker infrastructure connected</strong>
                  <span>
                    API, PostgreSQL and Redis health checks are connected.
                    Host metrics are still illustrative.
                  </span>
                </div>

                <div className="system-status-right">
                  <span className="status-pulse" /> LIVE HEALTH · DEMO METRICS
                </div>
              </section>

              <section className="section-heading">
                <div>
                  <h2>Service health</h2>
                  <p>
                    Core components in your URL shortener environment
                  </p>
                </div>
                <span className="updated-label">LIVE SERVICE CHECKS</span>
              </section>

              <section className="service-grid">
                <ServiceCard
                  icon={<Server />}
                  name="URL Shortener API"
                  type="APPLICATION"
                  status={
                    apiStatus === 'online'
                      ? 'Running'
                      : apiStatus === 'offline'
                        ? 'Offline'
                        : 'Checking'
                  }
                  value="3002 → 3000"
                  unit="HOST → CONTAINER"
                  tone="green"
                  detail={
                    apiStatus === 'online'
                      ? 'Compose API healthy · host 3002 → container 3000'
                      : apiStatus === 'offline'
                        ? 'API unavailable'
                        : 'Checking API connection...'
                  }
                />

                <ServiceCard
                  icon={<Workflow />}
                  name="Background Worker"
                  type="PROCESSING"
                  status="Running"
                  value="—"
                  unit="QUEUE"
                  tone="purple"
                  detail="Compose worker running · last verified check"
                />

                <ServiceCard
                  icon={<Database />}
                  name="PostgreSQL"
                  type="DATABASE"
                  status={
                    postgresStatus === 'online'
                      ? 'Running'
                      : postgresStatus === 'offline'
                        ? 'Offline'
                        : 'Checking'
                  }
                  value={
                    postgresLatency !== null
                      ? String(postgresLatency)
                      : '—'
                  }
                  unit="MS"
                  tone="blue"
                  detail={
                    postgresStatus === 'online'
                      ? 'Database responding'
                      : postgresStatus === 'offline'
                        ? 'Database unavailable'
                        : 'Checking database...'
                  }
                />

                <ServiceCard
                  icon={<Zap />}
                  name="Redis"
                  type="CACHE + QUEUE"
                  status={
                    redisStatus === 'online'
                      ? 'Running'
                      : redisStatus === 'offline'
                        ? 'Offline'
                        : 'Checking'
                  }
                  value={
                    redisLatency !== null ? String(redisLatency) : '—'
                  }
                  unit="MS"
                  tone="red"
                  detail={
                    redisStatus === 'online'
                      ? 'Cache and queue responding'
                      : redisStatus === 'offline'
                        ? 'Redis unavailable'
                        : 'Checking Redis...'
                  }
                />
              </section>

              <WorkflowLab />

              <section className="middle-grid">
                <div className="panel resource-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Resource utilization</h2>
                      <p>Illustrative host resource trends</p>
                    </div>
                    <button className="period-select">
                      Last 8 hours <ChevronDown size={14} />
                    </button>
                  </div>

                  <div className="chart-legend">
                    <span>
                      <i className="legend-cpu" /> CPU usage
                    </span>
                    <span>
                      <i className="legend-memory" /> Memory usage
                    </span>
                  </div>

                  <div className="chart-area">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={chartData}
                        margin={{
                          top: 8,
                          right: 8,
                          left: -18,
                          bottom: 0,
                        }}
                      >
                        <defs>
                          <linearGradient
                            id="cpuGradient"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor="#36c99a"
                              stopOpacity={0.24}
                            />
                            <stop
                              offset="95%"
                              stopColor="#36c99a"
                              stopOpacity={0}
                            />
                          </linearGradient>

                          <linearGradient
                            id="memoryGradient"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor="#818cf8"
                              stopOpacity={0.2}
                            />
                            <stop
                              offset="95%"
                              stopColor="#818cf8"
                              stopOpacity={0}
                            />
                          </linearGradient>
                        </defs>

                        <CartesianGrid
                          stroke="#202c3c"
                          strokeDasharray="3 5"
                          vertical={false}
                        />

                        <XAxis
                          dataKey="time"
                          tick={{ fill: '#718096', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />

                        <YAxis
                          tick={{ fill: '#718096', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          unit="%"
                        />

                        <Tooltip
                          contentStyle={{
                            background: '#111c2b',
                            border: '1px solid #2a3a4f',
                            borderRadius: 9,
                            color: '#e5edf7',
                          }}
                        />

                        <Area
                          type="monotone"
                          dataKey="cpu"
                          stroke="#36c99a"
                          strokeWidth={2}
                          fill="url(#cpuGradient)"
                        />

                        <Area
                          type="monotone"
                          dataKey="memory"
                          stroke="#818cf8"
                          strokeWidth={2}
                          fill="url(#memoryGradient)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="chart-footnote">
                    <span className="sample-dot" />
                    Sample data for layout preview — not live host metrics
                  </div>
                </div>

                <div className="panel quick-panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Environment</h2>
                      <p>Development workspace</p>
                    </div>
                    <span className="environment-badge">LOCAL</span>
                  </div>

                  <div className="environment-list">
                    <EnvironmentRow
                      icon={<Terminal />}
                      label="Operating system"
                      value="Ubuntu 24.04"
                    />
                    <EnvironmentRow
                      icon={<Box />}
                      label="Container runtime"
                      value="Docker"
                    />
                    <EnvironmentRow
                      icon={<Code2 />}
                      label="Runtime"
                      value="Node.js"
                    />
                    <EnvironmentRow
                      icon={<Database />}
                      label="Data layer"
                      value="PostgreSQL + Redis"
                    />
                  </div>

                  <div className="quick-note">
                    <CheckCircle2 size={16} />
                    <span>
                      Frontend workspace successfully initialized.
                    </span>
                  </div>
                </div>
              </section>

              <section className="panel architecture-panel">
                <div className="panel-heading">
                  <div>
                    <h2>System architecture</h2>
                    <p>
                      How requests and click events move through your
                      application
                    </p>
                  </div>

                  <button
                    className="view-link"
                    onClick={() => setActivePage('Architecture')}
                  >
                    Explore architecture <span>→</span>
                  </button>
                </div>

                <div className="architecture-canvas">
                  <ReactFlow
                    nodes={initialNodes}
                    edges={initialEdges}
                    fitView
                    fitViewOptions={{ padding: 0.18 }}
                    nodesDraggable={false}
                    nodesConnectable={false}
                    elementsSelectable
                    proOptions={{ hideAttribution: true }}
                  >
                    <Background color="#26364a" gap={22} size={1} />
                    <Controls />
                    <MiniMap
                      nodeColor="#38516e"
                      maskColor="rgba(8, 15, 25, 0.65)"
                    />
                  </ReactFlow>
                </div>

                <div className="architecture-caption">
                  <span>
                    <i className="flow-live" /> Request / event flow
                  </span>
                  <span>
                    Conceptual architecture · based on your project design
                  </span>
                </div>
              </section>

              <section className="panel events-panel">
                <div className="panel-heading">
                  <div>
                    <h2>Recent activity</h2>
                    <p>
                      Illustrative setup events · not a live event stream
                    </p>
                  </div>
                  <button className="view-link">
                    View all events <span>→</span>
                  </button>
                </div>

                <div className="event-list">
                  {events.map((event) => (
                    <div className="event-row" key={event.time}>
                      <div className={`event-icon ${event.type}`}>
                        {event.type === 'success' ? (
                          <CheckCircle2 size={16} />
                        ) : (
                          <Activity size={16} />
                        )}
                      </div>

                      <div className="event-copy">
                        <strong>{event.title}</strong>
                        <span>{event.detail}</span>
                      </div>

                      <time>{event.time}</time>
                    </div>
                  ))}
                </div>
              </section>

              <footer className="footer">
                <span>
                  INFRA<span className="footer-accent">CORE</span> · YOUR
                  INFRASTRUCTURE LEARNING LAB
                </span>
                <span>LOCAL DEVELOPMENT BUILD 0.2.0</span>
              </footer>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function ServiceCard({
  icon,
  name,
  type,
  status,
  value,
  unit,
  tone,
  detail,
}: {
  icon: React.ReactNode;
  name: string;
  type: string;
  status: string;
  value: string;
  unit: string;
  tone: string;
  detail: string;
}) {
  return (
    <div className="service-card">
      <div className="service-card-top">
        <div className={`service-icon ${tone}`}>{icon}</div>

        <span
          className={`service-status ${
            status === 'Running'
              ? 'running'
              : status === 'Offline'
                ? 'offline'
                : status === 'Checking'
                  ? 'checking'
                  : 'planned'
          }`}
        >
          <i />
          {status}
        </span>
      </div>

      <div className="service-type">{type}</div>
      <h3>{name}</h3>
      <p className="service-detail">{detail}</p>

      <div className="service-metric">
        <strong>{value}</strong>
        <span>{unit}</span>
      </div>
    </div>
  );
}

function EnvironmentRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="environment-row">
      <span className="environment-row-icon">{icon}</span>
      <span className="environment-row-label">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export default App;
