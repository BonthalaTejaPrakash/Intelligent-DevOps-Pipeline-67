import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, RotateCcw, X } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatDuration, formatPct, formatTimestamp } from '../lib/api';

interface OverviewResponse {
  stats: {
    total_projects: number;
    total_repositories: number;
    total_pipelines: number;
    total_runs: number;
    successful_runs: number;
    failed_runs: number;
    running_runs: number;
    cancelled_runs: number;
    success_rate: number | null;
    failure_rate: number | null;
    avg_duration_s: number | null;
    p95_duration_s: number | null;
    avg_duration_trend_s: number | null;
  };
  daily: Array<{ day: string; total: number; successful: number; failed: number }>;
  breakdown: {
    by_project: Array<{ project_name: string; runs: number; avg_duration_s: number | null; failed_runs: number }>;
    by_status: Array<{ status: string; runs: number; avg_duration_s: number | null }>;
    by_stage: Array<{ stage: string; avg_duration_s: number | null; samples: number }>;
  };
  start: string;
  end: string;
}

interface RunRow {
  id: string;
  external_id: string;
  pipeline: string;
  branch: string | null;
  status: string;
  started_at: string | null;
  duration_s: number | null;
  project_name: string;
  provider: string;
}

interface ProjectOption {
  id: string;
  name: string;
  provider: string;
}

export function OverviewPage() {
  const [rangeDays, setRangeDays] = useState('30');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [provider, setProvider] = useState('');
  const [projectId, setProjectId] = useState('');
  const [status, setStatus] = useState('');

  const [data, setData] = useState<OverviewResponse | null>(null);
  const [recentRuns, setRecentRuns] = useState<RunRow[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);

  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [dayRuns, setDayRuns] = useState<RunRow[]>([]);
  const [dayLoading, setDayLoading] = useState(false);

  const [breakdownModal, setBreakdownModal] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (startDate) {
        qs.set('start', startDate);
      } else if (rangeDays !== 'all') {
        const d = new Date(Date.now() - Number(rangeDays) * 86400 * 1000).toISOString().slice(0, 10);
        qs.set('start', d);
      }
      if (endDate) qs.set('end', endDate);
      if (provider) qs.set('provider', provider);
      if (projectId) qs.set('project', projectId);
      if (status) qs.set('status', status);

      const runQs = new URLSearchParams({ limit: '10' });
      if (provider) runQs.set('provider', provider);
      if (projectId) runQs.set('project', projectId);
      if (status) runQs.set('status', status);

      const [ov, runsRes, projRes] = await Promise.all([
        api.get<OverviewResponse>(`/api/overview?${qs.toString()}`),
        api.get<{ items: RunRow[] }>(`/api/runs?${runQs.toString()}`),
        api.get<ProjectOption[] | { items: ProjectOption[] }>('/api/projects'),
      ]);
      setData(ov);
      setRecentRuns(runsRes.items || []);
      setProjects(Array.isArray(projRes) ? projRes : projRes.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace overview');
    } finally {
      setLoading(false);
    }
  }, [rangeDays, startDate, endDate, provider, projectId, status]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const es = new EventSource('/api/stream', { withCredentials: true });
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type && msg.type !== 'connected') loadOverview();
      } catch {
        // ignore keepalive
      }
    };
    return () => es.close();
  }, [loadOverview]);

  async function inspectDay(day: string) {
    setSelectedDay(day);
    setDayLoading(true);
    try {
      const qs = new URLSearchParams({ day, limit: '25' });
      if (provider) qs.set('provider', provider);
      if (projectId) qs.set('project', projectId);
      if (status) qs.set('status', status);
      const res = await api.get<{ items: RunRow[] }>(`/api/runs?${qs.toString()}`);
      setDayRuns(res.items || []);
    } catch {
      setDayRuns([]);
    } finally {
      setDayLoading(false);
    }
  }

  async function exportOverviewJson() {
    try {
      const res = await fetch('/api/reports/export?kind=execution&format=json', { credentials: 'include' });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'overview-runs.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  }

  const providers = useMemo(() => Array.from(new Set(projects.map((p) => p.provider))).sort(), [projects]);
  const s = data?.stats;
  const cancelledPct =
    s && s.total_runs > 0 ? `${((s.cancelled_runs / s.total_runs) * 100).toFixed(1)}%` : '0.0%';

  return (
    <Layout
      eyebrow="OVERVIEW"
      title={`Total Pipelines: ${s?.total_pipelines ?? 0} — Total Pipeline Runs: ${s?.total_runs ?? 0}`}
      subtitle={`Click any metric card for breakdown by stage, project, or status. Window: ${data?.start ?? '—'} to ${data?.end ?? '—'}.`}
    >
      {error && (
        <div className="rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
          {error}
        </div>
      )}

      {/* Primary 6 KPI Cards + Highlighted Total Pipeline Runs Card matching Page 2 & 3 */}
      <div className="grid gap-[18px] sm:grid-cols-2 lg:grid-cols-3">
        <button type="button" onClick={() => setBreakdownModal('Total Pipelines')} className="kpi-card cursor-pointer">
          <div className="kpi-title">Total Pipelines</div>
          <div className="kpi-value">{loading ? '—' : s?.total_pipelines ?? 0}</div>
          <div className="mt-2 text-[12px] text-[#6B6B6B] tabular-nums">
            {s?.total_projects ?? 0} projects across {s?.total_repositories ?? 0} repositories
          </div>
        </button>

        <button type="button" onClick={() => setBreakdownModal('Runtime Breakdown')} className="kpi-card cursor-pointer">
          <div className="kpi-title">Avg Runtime</div>
          <div className="kpi-value">{loading ? '—' : formatDuration(s?.avg_duration_s ?? null)}</div>
          <div className="mt-2 text-[12px] text-[#6B6B6B] tabular-nums">
            p95: {formatDuration(s?.p95_duration_s ?? null)} — click for breakdown
          </div>
        </button>

        <button type="button" onClick={() => setBreakdownModal('Success Rate')} className="kpi-card cursor-pointer">
          <div className="kpi-title">Success Rate</div>
          <div className="kpi-value">{loading ? '—' : formatPct(s?.success_rate ?? null)}</div>
          <div className="mt-2 text-[12px] text-[#6B6B6B] tabular-nums">
            {s?.successful_runs ?? 0} successful runs — click for breakdown
          </div>
        </button>

        <button type="button" onClick={() => setBreakdownModal('Failure Rate')} className="kpi-card cursor-pointer">
          <div className="kpi-title">Failure Rate</div>
          <div className="kpi-value">{loading ? '—' : formatPct(s?.failure_rate ?? null)}</div>
          <div className="mt-2 text-[12px] text-[#6B6B6B] tabular-nums">
            {s?.failed_runs ?? 0} failed runs — click for breakdown
          </div>
        </button>

        <button type="button" onClick={() => setBreakdownModal('Canceled Runs')} className="kpi-card cursor-pointer">
          <div className="kpi-title">No. of Pipelines Canceled</div>
          <div className="kpi-value">{loading ? '—' : s?.cancelled_runs ?? 0}</div>
          <div className="mt-2 text-[12px] text-[#6B6B6B] tabular-nums">
            {cancelledPct} of runs — click for breakdown
          </div>
        </button>

        <button type="button" onClick={() => setBreakdownModal('Running Now')} className="kpi-card cursor-pointer">
          <div className="kpi-title">Running Now</div>
          <div className="kpi-value">{loading ? '—' : s?.running_runs ?? 0}</div>
          <div className="mt-2 text-[12px] text-[#6B6B6B] tabular-nums">
            Active executions in progress
          </div>
        </button>
      </div>

      {/* Highlighted Total Pipeline Runs Card matching Page 2/3 */}
      <div className="rounded-[12px] border-2 border-[#111111] bg-[#FFFFFF] p-5">
        <div className="kpi-title">Total Pipeline Runs</div>
        <div className="kpi-value text-[36px]">{loading ? '—' : s?.total_runs ?? 0}</div>
        <div className="mt-2 text-[12px] text-[#6B6B6B] tabular-nums">
          Total Pipelines: {s?.total_pipelines ?? 0} | Success {s?.successful_runs ?? 0} + Failed{' '}
          {s?.failed_runs ?? 0} + Canceled {s?.cancelled_runs ?? 0} + Running {s?.running_runs ?? 0}
        </div>
      </div>

      {/* Summary Comparison Strip matching Page 2/3 */}
      <div className="grid gap-[18px] sm:grid-cols-2 lg:grid-cols-4">
        <div className="card-panel bg-[#FAFAF8]">
          <div className="text-[12px] font-[550] text-[#111111]">Successful Runs</div>
          <div className="mt-1 text-[20px] font-[550] tabular-nums">{s?.successful_runs ?? 0}</div>
          <div className="mt-1 text-[11px] text-[#6B6B6B]">From pipeline records</div>
        </div>
        <div className="card-panel bg-[#FAFAF8]">
          <div className="text-[12px] font-[550] text-[#111111]">Failed Runs</div>
          <div className="mt-1 text-[20px] font-[550] tabular-nums">{s?.failed_runs ?? 0}</div>
          <div className="mt-1 text-[11px] text-[#6B6B6B]">From pipeline records</div>
        </div>
        <div className="rounded-[12px] border-2 border-[#111111] bg-[#FFFFFF] p-[18px]">
          <div className="text-[12px] font-[550] text-[#111111]">Total Pipeline Runs</div>
          <div className="mt-1 text-[20px] font-[550] tabular-nums">{s?.total_runs ?? 0}</div>
          <div className="mt-1 text-[11px] text-[#6B6B6B]">
            Success {s?.successful_runs ?? 0} + Failed {s?.failed_runs ?? 0} + Canceled {s?.cancelled_runs ?? 0} +
            Running {s?.running_runs ?? 0}
          </div>
        </div>
        <div className="card-panel bg-[#FAFAF8]">
          <div className="text-[12px] font-[550] text-[#111111]">Avg Duration Trend</div>
          <div className="mt-1 text-[20px] font-[550] tabular-nums">
            {formatDuration(s?.avg_duration_s ?? null)}
          </div>
          <div className="mt-1 text-[11px] text-[#6B6B6B] tabular-nums">
            Last 7d vs prior 7d:{' '}
            {s?.avg_duration_trend_s != null
              ? `${s.avg_duration_trend_s > 0 ? '+' : ''}${s.avg_duration_trend_s}s`
              : 'Insufficient 14d baseline'}
          </div>
        </div>
      </div>

      {/* Time Window + Export JSON + Filters matching Page 2/3 */}
      <div className="card-panel space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={rangeDays}
              onChange={(e) => {
                setRangeDays(e.target.value);
                setStartDate('');
              }}
              className="input-field w-auto py-2 text-[13px]"
            >
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="all">All recorded time</option>
            </select>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="input-field w-auto py-2 text-[13px]"
            />
            <button type="button" onClick={exportOverviewJson} className="btn-base btn-secondary btn-sm">
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setRangeDays('30');
              setStartDate('');
              setEndDate('');
              setProvider('');
              setProjectId('');
              setStatus('');
              setSelectedDay(null);
            }}
            className="btn-base btn-secondary btn-sm"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear filters
          </button>
        </div>

        <div className="grid gap-3 border-t border-[#E7E5E4] pt-4 sm:grid-cols-3">
          <select value={provider} onChange={(e) => setProvider(e.target.value)} className="input-field">
            <option value="">All providers</option>
            {providers.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="input-field">
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="input-field">
            <option value="">All statuses</option>
            <option value="success">success</option>
            <option value="failed">failed</option>
            <option value="running">running</option>
            <option value="cancelled">cancelled</option>
          </select>
        </div>
      </div>

      {/* Monochrome Daily Activity Chart + Day Detail */}
      <div className="card-panel">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="h2">Daily Pipeline Activity</h2>
            <p className="text-[12px] text-[#6B6B6B]">Click any bar to inspect runs on that date.</p>
          </div>
          <div className="flex items-center gap-4 text-[11px] text-[#6B6B6B]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-[#111111]" /> Successful
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-[2px] bg-[#A3A3A3]" /> Failed
            </span>
          </div>
        </div>

        {!data?.daily || data.daily.length === 0 ? (
          <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-8 text-center text-[13px] text-[#6B6B6B]">
            No runs recorded in the selected window yet. Connect a provider in Integrations or import runs in Settings.
          </div>
        ) : (
          <div className="flex h-[200px] items-end gap-1.5 overflow-x-auto rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] px-3 pt-6 pb-3">
            {(() => {
              const maxTotal = Math.max(1, ...data.daily.map((d) => d.total || d.successful + d.failed));
              return data.daily.map((d) => {
                const tot = d.total || d.successful + d.failed;
                const totalH = Math.max(6, Math.round((tot / maxTotal) * 130));
                const okH = tot > 0 ? Math.round((d.successful / tot) * totalH) : 0;
                const failH = tot > 0 ? Math.round((d.failed / tot) * totalH) : 0;
                const otherH = Math.max(0, totalH - okH - failH);
                const isSelected = selectedDay === d.day;
                return (
                  <button
                    key={d.day}
                    type="button"
                    onClick={() => inspectDay(d.day)}
                    className={`flex min-w-[26px] flex-1 flex-col items-center justify-end gap-1 rounded-[8px] px-1 py-1 ${
                      isSelected ? 'bg-[#FFFFFF] ring-1 ring-[#111111]' : 'hover:bg-[#FFFFFF]'
                    }`}
                  >
                    <span className="mono text-[10px] text-[#6B6B6B]">{tot}</span>
                    <div className="flex w-full max-w-[22px] flex-col justify-end overflow-hidden rounded-[3px]">
                      {otherH > 0 && <div style={{ height: `${otherH}px` }} className="w-full bg-[#E7E5E4]" />}
                      {failH > 0 && <div style={{ height: `${failH}px` }} className="w-full bg-[#A3A3A3]" />}
                      {okH > 0 && <div style={{ height: `${okH}px` }} className="w-full bg-[#111111]" />}
                    </div>
                    <span className="mono text-[9px] text-[#6B6B6B]">{d.day.slice(5)}</span>
                  </button>
                );
              });
            })()}
          </div>
        )}

        {selectedDay && (
          <div className="mt-4 border-t border-[#E7E5E4] pt-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="text-[13px] font-[550]">
                Runs on <span className="mono">{selectedDay}</span>
              </div>
              <button type="button" onClick={() => setSelectedDay(null)} className="btn-base btn-secondary btn-sm">
                Close
              </button>
            </div>
            {dayLoading ? (
              <p className="text-[12px] text-[#6B6B6B]">Loading...</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Pipeline</th>
                    <th>Project</th>
                    <th>Status</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {dayRuns.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link to={`/pipelines/${r.id}`} className="font-[550] text-[#111111] hover:underline">
                          {r.pipeline}
                        </Link>
                      </td>
                      <td className="text-[#6B6B6B]">{r.project_name}</td>
                      <td>
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="mono">{formatDuration(r.duration_s)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Recent Executions Table */}
      <div className="card-panel">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="h2">Recent Pipeline Runs</h2>
          <Link to="/pipelines" className="btn-base btn-secondary btn-sm no-underline">
            View all pipelines
          </Link>
        </div>
        {recentRuns.length === 0 ? (
          <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-center text-[13px] text-[#6B6B6B]">
            No runs recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>Pipeline</th>
                  <th>Project</th>
                  <th>Branch</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {recentRuns.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link to={`/pipelines/${r.id}`} className="font-[550] text-[#111111] hover:underline">
                        {r.pipeline}
                      </Link>
                    </td>
                    <td className="text-[#6B6B6B]">{r.project_name}</td>
                    <td className="mono text-[#6B6B6B]">{r.branch || '—'}</td>
                    <td>
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="mono">{formatDuration(r.duration_s)}</td>
                    <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(r.started_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Breakdown Modal */}
      {breakdownModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <div className="card-panel max-h-[85vh] w-full max-w-[720px] overflow-y-auto space-y-5">
            <div className="flex items-start justify-between border-b border-[#E7E5E4] pb-3">
              <div>
                <div className="eyebrow">KPI Breakdown</div>
                <h2 className="h2">{breakdownModal}</h2>
              </div>
              <button type="button" onClick={() => setBreakdownModal(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                  By Execution Stage
                </div>
                {!data?.breakdown.by_stage?.length ? (
                  <p className="text-[12px] text-[#6B6B6B]">No stage timing samples recorded yet.</p>
                ) : (
                  <table>
                    <thead>
                      <tr>
                        <th>Stage</th>
                        <th>Avg Duration</th>
                        <th>Samples</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.breakdown.by_stage.map((st) => (
                        <tr key={st.stage}>
                          <td className="font-[550]">{st.stage}</td>
                          <td className="mono">{formatDuration(st.avg_duration_s)}</td>
                          <td className="mono">{st.samples}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div>
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                  By Project
                </div>
                {!data?.breakdown.by_project?.length ? (
                  <p className="text-[12px] text-[#6B6B6B]">No project duration records yet.</p>
                ) : (
                  <table>
                    <thead>
                      <tr>
                        <th>Project</th>
                        <th>Runs</th>
                        <th>Failed</th>
                        <th>Avg Duration</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.breakdown.by_project.map((p) => (
                        <tr key={p.project_name}>
                          <td className="font-[550]">{p.project_name}</td>
                          <td className="mono">{p.runs}</td>
                          <td className="mono">{p.failed_runs}</td>
                          <td className="mono">{formatDuration(p.avg_duration_s)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
