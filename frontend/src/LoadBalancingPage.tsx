import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Send } from 'lucide-react';
import './LoadBalancingPage.css';

type Mode = 'simulation' | 'live';
type Algo = 'round-robin' | 'least-connections';
type Intensity = 'low' | 'medium' | 'high';
type Tone = 'info' | 'ok' | 'bad' | 'warn';
type Slot = { label: string; status: 'healthy' | 'down' | 'unknown'; sub: string; active: number | null };
type Particle = { id: number; path: string; color: string; dur: number };
type Entry = { id: number; time: string; text: string; tone: Tone };
type Stats = { total: number; ok: number; failed: number; routed: number[]; unattributed: number; times: number[] };
type Container = { id: string; name: string; service: string; state: string; status: string; health: string | null };
type Snap = { stats: Stats; active: number[]; up: boolean[]; rps: number };

const COLORS = ['#22d3ee', '#a78bfa', '#34d399'];
const AMBER = '#f59e0b';
const RED = '#ef4444';
const RPS: Record<Intensity, number> = { low: 1.5, medium: 4, high: 9 };
// Mean processing time per replica (ms). API 3 is deliberately slower so
// Least Connections visibly behaves differently from Round Robin.
const SPEED = [160, 260, 560];

const CLIENT_NGINX = 'M150,230 L330,230';
const NGINX_CLIENT = 'M330,230 L150,230';
const NGINX_API = ['M470,230 C600,230 610,90 730,90', 'M470,230 L730,230', 'M470,230 C600,230 610,370 730,370'];
const API_NGINX = ['M730,90 C610,90 600,230 470,230', 'M730,230 L470,230', 'M730,370 C610,370 600,230 470,230'];

const newStats = (): Stats => ({ total: 0, ok: 0, failed: 0, routed: [0, 0, 0], unattributed: 0, times: [] });
type Engine = {
  nextId: number; pid: number; rr: number; active: number[]; up: boolean[];
  inflight: Map<number, { r: number; timer: number }>; timers: Set<number>;
  stats: Stats; stamps: number[]; logq: Entry[];
};
const newEngine = (): Engine => ({
  nextId: 1, pid: 1, rr: 0, active: [0, 0, 0], up: [true, true, true],
  inflight: new Map(), timers: new Set(), stats: newStats(), stamps: [], logq: [],
});
const emptySnap = (): Snap => ({ stats: newStats(), active: [0, 0, 0], up: [true, true, true], rps: 0 });
const avg = (a: number[]) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null);

class HttpError extends Error {
  status: number;
  constructor(status: number) { super(`HTTP ${status}`); this.status = status; }
}

async function getJson<T>(url: string, outer?: AbortSignal, ms = 5000): Promise<T> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  outer?.addEventListener('abort', () => c.abort());
  try {
    const r = await fetch(url, { cache: 'no-store', signal: c.signal });
    if (!r.ok) throw new HttpError(r.status);
    return (await r.json()) as T;
  } finally { clearTimeout(t); }
}

function Topology({ slots, nginx, particles }: { slots: Slot[]; nginx: Slot; particles: Particle[] }) {
  const nodeFill = (s: Slot['status'], c: string) => (s === 'down' ? RED : s === 'unknown' ? '#64748b' : c);
  return (
    <svg className="lb-svg" viewBox="0 0 900 460" role="img" aria-label="Load balancing topology: clients, Nginx, three API replicas">
      <defs>
        <filter id="lb-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <path className="lb-link flow" d={CLIENT_NGINX} stroke={AMBER} />
      {slots.map((s, i) => (
        <path key={i} className={`lb-link ${s.status === 'healthy' && nginx.status !== 'down' ? 'flow' : 'dead'}`}
          d={NGINX_API[i]} stroke={nodeFill(s.status, COLORS[i])} />
      ))}
      <g transform="translate(20,195)"><rect className="lb-node" width="130" height="70" rx="12" />
        <text x="65" y="32" textAnchor="middle" className="lb-t">CLIENTS</text>
        <text x="65" y="52" textAnchor="middle" className="lb-s">incoming requests</text></g>
      <g transform="translate(330,185)">
        <rect className="lb-node" width="140" height="90" rx="14" style={{ stroke: nodeFill(nginx.status, AMBER), filter: 'url(#lb-glow)' }} />
        <text x="70" y="34" textAnchor="middle" className="lb-t">NGINX</text>
        <text x="70" y="54" textAnchor="middle" className="lb-s">load balancer</text>
        <text x="70" y="72" textAnchor="middle" className="lb-s" fill={nodeFill(nginx.status, AMBER)}>{nginx.sub}</text></g>
      {slots.map((s, i) => {
        const c = nodeFill(s.status, COLORS[i]);
        return (
          <g key={i} transform={`translate(730,${50 + i * 140})`} className={s.status === 'down' ? 'lb-down' : ''}>
            <rect className="lb-node" width="150" height="80" rx="12" style={{ stroke: c, filter: s.status === 'healthy' ? 'url(#lb-glow)' : undefined }} />
            <circle cx="16" cy="18" r="5" fill={c} />
            <text x="30" y="23" className="lb-t">{s.label}</text>
            <text x="14" y="44" className="lb-s" fill={c}>{s.status === 'healthy' ? 'HEALTHY' : s.status === 'down' ? 'DOWN' : 'UNKNOWN'}</text>
            <text x="14" y="62" className="lb-s">{s.active === null ? s.sub : `${s.active} active connection${s.active === 1 ? '' : 's'}`}</text>
          </g>
        );
      })}
      {particles.map((p) => (
        <circle key={p.id} r="6" fill={p.color} filter="url(#lb-glow)" opacity="0">
          <animate attributeName="opacity" from="0" to="1" dur="0.05s" fill="freeze" />
          <animateMotion dur={`${p.dur}ms`} path={p.path} fill="freeze" repeatCount="1" />
        </circle>
      ))}
    </svg>
  );
}

export default function LoadBalancingPage() {
  const [mode, setMode] = useState<Mode>('simulation');
  const [algo, setAlgo] = useState<Algo>('round-robin');
  const [intensity, setIntensity] = useState<Intensity>('medium');
  const [running, setRunning] = useState(false);
  const [snap, setSnap] = useState<Snap>(emptySnap);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [log, setLog] = useState<Entry[]>([]);
  const [containers, setContainers] = useState<Container[] | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [instanceMissing, setInstanceMissing] = useState(false);
  const [liveStats, setLiveStats] = useState<Stats>(newStats);
  const [busy, setBusy] = useState(false);
  const [requestCount, setRequestCount] = useState('250');
  const [liveActive, setLiveActive] = useState(0);
  const [liveRps, setLiveRps] = useState(0);

  const liveStamps = useRef<number[]>([]);
  const liveActiveRef = useRef(0);

  const eng = useRef<Engine>(newEngine());
  const algoRef = useRef(algo);
  const apisRef = useRef<Container[]>([]);
  useEffect(() => { algoRef.current = algo; }, [algo]);

  useEffect(() => {
    const iv = window.setInterval(() => {
      const cutoff = performance.now() - 5000;
      liveStamps.current = liveStamps.current.filter((t) => t >= cutoff);
      setLiveRps(liveStamps.current.length / 5);
    }, 500);
    return () => window.clearInterval(iv);
  }, []);

  const after = useCallback((fn: () => void, ms: number) => {
    const e = eng.current;
    const t = window.setTimeout(() => { e.timers.delete(t); fn(); }, ms);
    e.timers.add(t);
    return t;
  }, []);
  const note = useCallback((text: string, tone: Tone) => {
    const e = eng.current;
    e.logq.push({ id: e.pid++, time: new Date().toLocaleTimeString([], { hour12: false }), text, tone });
  }, []);
  const fire = useCallback((path: string, color: string, dur: number) => {
    const id = eng.current.pid++;
    setParticles((p) => [...p, { id, path, color, dur }]);
    after(() => setParticles((p) => p.filter((x) => x.id !== id)), dur + 80);
  }, [after]);

  /* ---------- simulation engine ---------- */
  const spawn = useCallback(() => {
    const e = eng.current;
    const id = e.nextId++;
    const born = performance.now();
    e.stats.total++;
    note(`[SIM] Request #${id} received from client`, 'info');
    fire(CLIENT_NGINX, AMBER, 450);
    after(() => {
      const healthy = e.up.map((u, i) => (u ? i : -1)).filter((i) => i >= 0);
      if (!healthy.length) {
        e.stats.failed++;
        note(`[SIM] Request #${id} failed: no healthy replicas (503)`, 'bad');
        return;
      }
      let r: number;
      if (algoRef.current === 'round-robin') {
        r = healthy.find((i) => i >= e.rr) ?? healthy[0];
      } else {
        const order = [0, 1, 2].map((i) => (e.rr + i) % 3).filter((i) => e.up[i]);
        r = order.reduce((b, i) => (e.active[i] < e.active[b] ? i : b), order[0]);
      }
      e.rr = (r + 1) % 3;
      e.active[r]++;
      e.stats.routed[r]++;
      note(`[SIM] Request #${id} routed to API ${r + 1} (${e.active[r]} active)`, 'info');
      fire(NGINX_API[r], COLORS[r], 500);
      const proc = SPEED[r] * (0.6 + Math.random() * 0.8) * (1 + 0.12 * (e.active[r] - 1));
      const timer = after(() => {
        e.inflight.delete(id);
        e.active[r] = Math.max(0, e.active[r] - 1);
        fire(API_NGINX[r], COLORS[r], 400);
        after(() => fire(NGINX_CLIENT, COLORS[r], 400), 400);
        after(() => {
          const ms = performance.now() - born;
          e.stats.ok++;
          e.stats.times.push(ms);
          if (e.stats.times.length > 60) e.stats.times.shift();
          e.stamps.push(performance.now());
          note(`[SIM] Request #${id} completed by API ${r + 1} in ${Math.round(ms)} ms`, 'ok');
        }, 800);
      }, 500 + proc);
      e.inflight.set(id, { r, timer });
    }, 500);
  }, [after, fire, note]);

  const toggleReplica = (i: number) => {
    const e = eng.current;
    e.up[i] = !e.up[i];
    if (!e.up[i]) {
      note(`[SIM] API ${i + 1} simulated as DOWN`, 'bad');
      e.inflight.forEach((f, id) => {
        if (f.r !== i) return;
        clearTimeout(f.timer);
        e.timers.delete(f.timer);
        e.inflight.delete(id);
        e.stats.failed++;
        note(`[SIM] Request #${id} failed: connection to API ${i + 1} lost (502)`, 'bad');
      });
      e.active[i] = 0;
    } else {
      note(`[SIM] API ${i + 1} restored, receiving traffic again`, 'ok');
    }
  };

  const reset = () => {
    eng.current.timers.forEach((t) => clearTimeout(t));
    eng.current = newEngine();
    setRunning(false); setParticles([]); setLog([]); setSnap(emptySnap());
  };

  const switchMode = (m: Mode) => {
    if (m === mode) return;
    setRunning(false); setParticles([]); setLog([]); setMode(m);
  };

  useEffect(() => {
    const e = eng.current;
    return () => { e.timers.forEach((t) => clearTimeout(t)); e.timers.clear(); };
  }, []);

  useEffect(() => {
    const iv = setInterval(() => {
      const e = eng.current;
      const now = performance.now();
      e.stamps = e.stamps.filter((t) => now - t < 5000);
      setSnap({ stats: { ...e.stats, routed: [...e.stats.routed], times: [...e.stats.times] }, active: [...e.active], up: [...e.up], rps: e.stamps.length / 5 });
      if (e.logq.length) {
        const q = e.logq.splice(0);
        setLog((l) => [...q.reverse(), ...l].slice(0, 40));
      }
    }, 250);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    if (mode !== 'simulation' || !running) return;
    const iv = setInterval(spawn, 1000 / RPS[intensity]);
    return () => clearInterval(iv);
  }, [mode, running, intensity, spawn]);

  /* ---------- live mode ---------- */
  useEffect(() => {
    if (mode !== 'live') return;
    const ctrl = new AbortController();
    const load = async () => {
      try {
        const d = await getJson<{ containers?: Container[] }>('/api/monitoring/containers', ctrl.signal);
        if (ctrl.signal.aborted) return;
        setContainers(d.containers ?? []); setLiveError(null);
      } catch (err) {
        if (!ctrl.signal.aborted) setLiveError(err instanceof Error ? err.message : 'unavailable');
      }
    };
    void load();
    const iv = setInterval(() => void load(), 5000);
    return () => { ctrl.abort(); clearInterval(iv); };
  }, [mode]);

  const apis = (containers ?? []).filter((c) => /^api/i.test(c.service)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 3);
  const nginxC = (containers ?? []).find((c) => /nginx|balancer|gateway|^lb$/i.test(c.service));
  useEffect(() => { apisRef.current = apis; });

  const healthOf = (c: Container): Slot['status'] =>
    c.state === 'running' && c.health !== 'unhealthy' ? 'healthy' : 'down';

  const sendLive = async (count: number) => {
    if (busy || count < 1) return;

    setBusy(true);

    let cursor = 0;
    let stopped = false;
    let attempted = 0;

    const worker = async () => {
      while (!stopped) {
        const n = cursor++;
        if (n >= count) return;

        attempted++;

        const t0 = performance.now();
        liveActiveRef.current++;
        setLiveActive(liveActiveRef.current);

        fire(CLIENT_NGINX, AMBER, 450);

        try {
          const d = await getJson<Record<string, unknown>>('/api/instance');
          const ms = performance.now() - t0;

          const vals = Object.values(d)
            .filter((v) => typeof v === 'string' || typeof v === 'number')
            .map(String);

          const idx = apisRef.current.findIndex((c) =>
            vals.some((v) =>
              v === c.name ||
              v === c.id ||
              (v.length >= 12 && c.id.startsWith(v.slice(0, 12)))
            )
          );

          setLiveStats((s) => {
            const r = [...s.routed];
            let un = s.unattributed;

            if (idx >= 0) r[idx]++;
            else un++;

            return {
              ...s,
              total: s.total + 1,
              ok: s.ok + 1,
              routed: r,
              unattributed: un,
              times: [...s.times, ms].slice(-60),
            };
          });

          if (idx >= 0) {
            fire(NGINX_API[idx], COLORS[idx], 500);
            after(() => fire(API_NGINX[idx], COLORS[idx], 400), 500);
            after(() => fire(NGINX_CLIENT, COLORS[idx], 400), 900);

            note(
              `[LIVE] Real response from API ${idx + 1} (${apisRef.current[idx].name}) in ${Math.round(ms)} ms`,
              'ok'
            );
          } else {
            note(
              `[LIVE] Response in ${Math.round(ms)} ms, but the replica could not be matched to a container`,
              'warn'
            );
          }
        } catch (err) {
          if (err instanceof HttpError && err.status === 404) {
            stopped = true;
            setInstanceMissing(true);
            note(
              '[LIVE] GET /instance returned 404: this backend has no /instance endpoint',
              'warn'
            );
          } else {
            setLiveStats((s) => ({
              ...s,
              total: s.total + 1,
              failed: s.failed + 1,
            }));

            note(
              `[LIVE] Test request failed: ${err instanceof Error ? err.message : 'error'}`,
              'bad'
            );
          }
        } finally {
          liveActiveRef.current = Math.max(0, liveActiveRef.current - 1);
          setLiveActive(liveActiveRef.current);
          liveStamps.current.push(performance.now());
        }
      }
    };

    try {
      const workers = Math.min(10, count);
      await Promise.all(
        Array.from({ length: workers }, () => worker())
      );

      note(
        `[LIVE] Traffic batch finished: ${attempted} requests attempted`,
        'info'
      );
    } finally {
      setBusy(false);
    }
  };

  /* ---------- derive what to show ---------- */
  const live = mode === 'live';
  const st = live ? liveStats : snap.stats;
  const slots: Slot[] = live
    ? [0, 1, 2].map((i) => apis[i]
      ? { label: `API ${i + 1}`, status: healthOf(apis[i]), sub: apis[i].name, active: null }
      : { label: `API ${i + 1}`, status: 'unknown', sub: 'not detected', active: null })
    : [0, 1, 2].map((i) => ({ label: `API ${i + 1}`, status: snap.up[i] ? 'healthy' : 'down', sub: '', active: snap.active[i] }));
  const nginxSlot: Slot = live
    ? { label: 'Nginx', status: nginxC ? healthOf(nginxC) : 'unknown', sub: nginxC ? nginxC.state : 'not detected', active: null }
    : { label: 'Nginx', status: 'healthy', sub: algo === 'round-robin' ? 'round robin' : 'least conn.', active: null };
  const healthyCount = slots.filter((s) => s.status === 'healthy').length;
  const routedTotal = st.routed.reduce((a, b) => a + b, 0);
  const avgMs = avg(st.times);
  const badge = live ? 'REAL' : 'SIMULATED';
  const activeConns = live ? String(liveActive) : String(snap.active.reduce((a, b) => a + b, 0));
  const cards: [string, string][] = [
    ['Total requests', String(st.total)], ['Successful', String(st.ok)], ['Failed', String(st.failed)],
    ['Requests / sec', live ? liveRps.toFixed(1) : snap.rps.toFixed(1)],
    [live ? 'In-flight requests' : 'Active connections', activeConns],
    ['Avg response', avgMs === null ? '–' : `${avgMs} ms`], ['Healthy replicas', `${healthyCount} / 3`],
  ];
  const noContainers = live && containers === null;

  return (
    <div className="lb-page">
      <div className="lb-toolbar">
        <div className="lb-seg" role="tablist" aria-label="Mode">
          <button className={!live ? 'on' : ''} onClick={() => switchMode('simulation')}>Simulation mode</button>
          <button className={live ? 'on' : ''} onClick={() => switchMode('live')}>Live infrastructure mode</button>
        </div>
        <span className={`lb-badge ${live ? 'real' : 'sim'}`}>{live ? 'REAL DATA' : 'SIMULATED DATA'}</span>
      </div>
      <p className="lb-note">
        {live
          ? 'Reads real container state and sends real HTTP requests through Nginx. Particles show the request journey; the replica leg appears only after the real response arrives.'
          : 'Frontend-only traffic. Stopping a replica here is simulated and never touches your Docker containers.'}
      </p>

      <div className="lb-main">
        <section className="lb-card lb-topology">
          <Topology slots={slots} nginx={nginxSlot} particles={particles} />
          {noContainers && !liveError && <div className="lb-overlay">Loading container status…</div>}
          {live && liveError && <div className="lb-overlay err">Docker monitoring unavailable ({liveError}). Nothing is shown rather than invented.</div>}
        </section>

        <aside className="lb-card lb-controls">
          <h3>Controls</h3>
          {!live ? (
            <>
              <div className="lb-row">
                <button className="lb-btn pri" onClick={() => setRunning(true)} disabled={running}><Play size={14} /> Start</button>
                <button className="lb-btn" onClick={() => setRunning(false)} disabled={!running}><Pause size={14} /> Pause</button>
                <button className="lb-btn" onClick={reset}><RotateCcw size={14} /> Reset</button>
              </div>
              <label className="lb-label">Traffic intensity</label>
              <div className="lb-chips">
                {(['low', 'medium', 'high'] as Intensity[]).map((i) => (
                  <button key={i} className={intensity === i ? 'on' : ''} onClick={() => setIntensity(i)}>{i}</button>
                ))}
              </div>
              <label className="lb-label">Algorithm</label>
              <div className="lb-chips">
                <button className={algo === 'round-robin' ? 'on' : ''} onClick={() => setAlgo('round-robin')}>Round Robin</button>
                <button className={algo === 'least-connections' ? 'on' : ''} onClick={() => setAlgo('least-connections')}>Least Connections</button>
              </div>
              <label className="lb-label">Simulated failures</label>
              <div className="lb-col">
                {[0, 1, 2].map((i) => (
                  <button key={i} className={`lb-btn ${snap.up[i] ? '' : 'off'}`} onClick={() => toggleReplica(i)}>
                    {snap.up[i] ? `Stop API ${i + 1} (simulated)` : `Restore API ${i + 1}`}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <label className="lb-label" htmlFor="lb-request-count">
                Traffic test request count
              </label>
              <input
                id="lb-request-count"
                type="number"
                min="1"
                                step="1"
                value={requestCount}
                onChange={(e) => setRequestCount(e.target.value)}
                disabled={busy}
                style={{
                  width: '110px',
                  padding: '9px 10px',
                  marginBottom: '12px',
                  borderRadius: '8px',
                  border: '1px solid var(--lb-border, #334155)',
                  background: 'var(--lb-panel, #111827)',
                  color: 'inherit',
                }}
              />
              <div className="lb-row">
                <button className="lb-btn pri" onClick={() => void sendLive(1)} disabled={busy || instanceMissing || !!liveError}>
                  <Send size={14} /> Send test request
                </button>
                <button
                  className="lb-btn"
                  onClick={() => void sendLive(Math.max(1, Math.floor(Number(requestCount) || 1)))}
                  disabled={busy || instanceMissing || !!liveError}
                >
                  {busy ? 'Sending…' : `Send ${Math.max(1, Math.floor(Number(requestCount) || 1))} requests`}
                </button>
                <button
                  className="lb-btn"
                  onClick={() => {
                    setLiveStats(newStats());
                    liveStamps.current = [];
                    setLiveRps(0);
                  }}
                  disabled={busy}
                >
                  <RotateCcw size={14} /> Clear
                </button>
              </div>
              {instanceMissing && (
                <p className="lb-warn">The backend you are running has no <code>/instance</code> endpoint, so responses cannot be attributed to replicas. Add it to the API (return the container hostname) and send requests again.</p>
              )}
              <p className="lb-hint">Replicas are discovered from <code>/monitoring/containers</code> (services whose name starts with “api”). Nothing here can stop or start containers.</p>
            </>
          )}
        </aside>
      </div>

      <div className="lb-stats-head"><h3>Statistics</h3><span className={`lb-badge ${live ? 'real' : 'sim'}`}>{badge}</span></div>
      <div className="lb-cards">
        {cards.map(([k, v]) => (<div className="lb-stat" key={k}><span>{k}</span><b>{v}</b></div>))}
      </div>

      <div className="lb-bottom">
        <section className="lb-card">
          <h3>Traffic distribution</h3>
          {slots.map((s, i) => {
            const n = st.routed[i];
            const pct = routedTotal ? Math.round((100 * n) / routedTotal) : 0;
            return (
              <div className="lb-bar" key={i}>
                <div className="lb-bar-top"><span style={{ color: COLORS[i] }}>{s.label}</span><span>{n} requests · {pct}%</span></div>
                <div className="lb-track"><div style={{ width: `${pct}%`, background: s.status === 'down' ? RED : COLORS[i] }} /></div>
              </div>
            );
          })}
          {live && st.unattributed > 0 && <p className="lb-hint">{st.unattributed} response(s) could not be matched to a replica.</p>}
          {!routedTotal && <p className="lb-hint">No traffic yet.</p>}
        </section>
        <section className="lb-card">
          <h3>Event log</h3>
          <div className="lb-log" aria-live="polite">
            {log.length === 0 && <div className="lb-hint">No events yet.</div>}
            {log.map((l) => (<div key={l.id} className={l.tone}><time>{l.time}</time> {l.text}</div>))}
          </div>
        </section>
      </div>
    </div>
  );
}