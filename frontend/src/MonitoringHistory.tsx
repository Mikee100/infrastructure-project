
import { useEffect, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, BarChart3 } from 'lucide-react';
import './MonitoringHistory.css';

type Range = '1h' | '6h' | '24h';

type HistoryPoint = {
  bucket: string;
  service: string;
  avg_cpu_percent: number | string | null;
  avg_memory_percent: number | string | null;
};

type HistoryResponse = {
  status: string;
  points: HistoryPoint[];
};

type ChartRow = {
  timestamp: number;
  [key: string]: number | null;
};

const services = [
  { key: 'api', label: 'API', color: '#42d6a4' },
  { key: 'postgres', label: 'PostgreSQL', color: '#70b8ff' },
  { key: 'redis', label: 'Redis', color: '#f4b860' },
  { key: 'worker', label: 'Worker', color: '#b69cff' },
  {
    key: 'metrics-collector',
    label: 'Metrics collector',
    color: '#ff8e9e',
  },
];

const ranges: { value: Range; label: string }[] = [
  { value: '1h', label: 'Last hour' },
  { value: '6h', label: 'Last 6 hours' },
  { value: '24h', label: 'Last 24 hours' },
];

function formatTime(timestamp: number, range: Range) {
  const date = new Date(timestamp);

  return range === '24h'
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
}

function MonitoringHistory() {
  const [range, setRange] = useState<Range>('1h');
  const [chartData, setChartData] = useState<ChartRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;

    const loadHistory = async () => {
      try {
        const response = await fetch(
          `/api/monitoring/history?range=${range}`,
          { cache: 'no-store' }
        );

        if (!response.ok) {
          throw new Error('Historical metrics could not be loaded.');
        }

        const result: HistoryResponse = await response.json();

        if (result.status !== 'ok' || !Array.isArray(result.points)) {
          throw new Error('The historical metrics response was invalid.');
        }

        // Group by timestamp and service, not container ID.
        // This keeps a restarted container in the same chart series.
        const buckets = new Map<
          number,
          Record<string, { cpu: number[]; memory: number[] }>
        >();

        for (const point of result.points) {
          const timestamp = new Date(point.bucket).getTime();

          if (!Number.isFinite(timestamp)) continue;

          if (!buckets.has(timestamp)) {
            buckets.set(timestamp, {});
          }

          const bucket = buckets.get(timestamp)!;

          if (!bucket[point.service]) {
            bucket[point.service] = { cpu: [], memory: [] };
          }

          const cpu = Number(point.avg_cpu_percent);
          const memory = Number(point.avg_memory_percent);

          if (point.avg_cpu_percent !== null && Number.isFinite(cpu)) {
            bucket[point.service].cpu.push(cpu);
          }

          if (
            point.avg_memory_percent !== null &&
            Number.isFinite(memory)
          ) {
            bucket[point.service].memory.push(memory);
          }
        }

        const rows: ChartRow[] = Array.from(buckets.entries())
          .sort(([a], [b]) => a - b)
          .map(([timestamp, values]) => {
            const row: ChartRow = { timestamp };

            for (const service of services) {
              const metrics = values[service.key];

              row[`${service.key}Cpu`] =
                metrics?.cpu.length
                  ? metrics.cpu.reduce((sum, value) => sum + value, 0) /
                    metrics.cpu.length
                  : null;

              row[`${service.key}Memory`] =
                metrics?.memory.length
                  ? metrics.memory.reduce((sum, value) => sum + value, 0) /
                    metrics.memory.length
                  : null;
            }

            return row;
          });

        if (active) {
          setChartData(rows);
          setError('');
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not load historical metrics.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    setLoading(true);
    loadHistory();

    const interval = window.setInterval(loadHistory, 15000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [range]);

  const renderChart = (metric: 'Cpu' | 'Memory') => (
    <div className="history-chart">
      <ResponsiveContainer width="100%" height={280}>
        <LineChart
          data={chartData}
          margin={{ top: 10, right: 18, left: 0, bottom: 5 }}
        >
          <CartesianGrid stroke="#26364a" strokeDasharray="3 3" />
          <XAxis
            dataKey="timestamp"
            type="number"
            scale="time"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(value: number) => formatTime(value, range)}
            stroke="#8190a4"
            tick={{ fill: '#8190a4', fontSize: 10 }}
            minTickGap={35}
          />
          <YAxis
            domain={[0, 'auto']}
            stroke="#8190a4"
            tick={{ fill: '#8190a4', fontSize: 10 }}
            tickFormatter={(value: number) => `${value}%`}
            width={48}
          />
          <Tooltip
            contentStyle={{
              background: '#111d2d',
              border: '1px solid #30445b',
              borderRadius: 8,
              color: '#e6edf7',
              fontSize: 11,
            }}
            labelFormatter={(value) =>
              new Date(Number(value)).toLocaleString()
            }
            formatter={(value) =>
              value === null || value === undefined
                ? 'No data'
                : `${Number(value).toFixed(2)}%`
            }
          />
          <Legend
            wrapperStyle={{ fontSize: 11, color: '#a9b5c4' }}
          />
          {services.map((service) => (
            <Line
              key={service.key}
              type="monotone"
              dataKey={`${service.key}${metric}`}
              name={service.label}
              stroke={service.color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              connectNulls={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );

  return (
    <section className="monitor-section history-section">
      <div className="monitor-section-heading history-heading">
        <div>
          <h3>Historical resource usage</h3>
          <p>CPU and memory trends collected over time</p>
        </div>

        <div className="history-range-controls">
          {ranges.map((item) => (
            <button
              key={item.value}
              className={range === item.value ? 'active' : ''}
              onClick={() => setRange(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="history-message">
          <Activity size={17} />
          {error}
        </div>
      )}

      {loading && chartData.length === 0 && !error ? (
        <div className="history-message">
          Loading historical metrics...
        </div>
      ) : chartData.length === 0 ? (
        <div className="history-message">
          <BarChart3 size={19} />
          No historical data is available for this period yet.
        </div>
      ) : (
        <div className="history-grid">
          <article className="history-card">
            <div className="history-card-heading">
              <div>
                <h4>CPU utilization</h4>
                <p>Average CPU usage by service</p>
              </div>
              <span>CPU %</span>
            </div>
            {renderChart('Cpu')}
          </article>

          <article className="history-card">
            <div className="history-card-heading">
              <div>
                <h4>Memory utilization</h4>
                <p>Average memory usage by service</p>
              </div>
              <span>MEMORY %</span>
            </div>
            {renderChart('Memory')}
          </article>
        </div>
      )}

      <div className="history-footer">
        <span>Historical samples are saved every 15 seconds</span>
        <span>{chartData.length} time points</span>
      </div>
    </section>
  );
}

export default MonitoringHistory;