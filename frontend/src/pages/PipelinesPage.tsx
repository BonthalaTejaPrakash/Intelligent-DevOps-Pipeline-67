import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Copy, Download, ExternalLink, Search, SlidersHorizontal } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatDuration, formatTimestamp } from '../lib/api';

interface RunRow {
  id: string;
  project_id: string;
  external_id: string;
  run_number: number | null;
  pipeline: string;
  branch: string | null;
  commit_sha: string | null;
  commit_message: string | null;
  status: string;
  started_at: string | null;
  duration_s: number | null;
  actor: string | null;
  trigger_type: string | null;
  environment: string | null;
  stages?: Record<string, unknown>;
  project_name: string;
  repository_name?: string;
  provider: string;
}

interface ProjectOption {
  id: string;
  name: string;
}

export function PipelinesListPage({ mode }: { mode: 'pipelines' | 'activity' }) {
  const [params] = useSearchParams();
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);

  const [search, setSearch] = useState(params.get('search') || '');
  const [projectId, setProjectId] = useState('');
  const [provider, setProvider] = useState('');
  const [status, setStatus] = useState('');
  const [triggerFilter, setTriggerFilter] = useState('');
  const [day, setDay] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '50', sort: 'started_desc' });
      if (search.trim()) qs.set('search', search.trim());
      if (projectId) qs.set('project', projectId);
      if (provider) qs.set('provider', provider);
      if (status) qs.set('status', status);
      if (day) qs.set('day', day);

      const [runRes, projRes] = await Promise.all([
        api.get<{ items: RunRow[]; total: number }>(`/api/runs?${qs.toString()}`),
        api.get<ProjectOption[] | { items: ProjectOption[] }>('/api/projects'),
      ]);
      setRuns(runRes.items || []);
      setTotal(runRes.total || 0);
      setProjects(Array.isArray(projRes) ? projRes : projRes.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pipeline runs');
    } finally {
      setLoading(false);
    }
  }, [page, search, projectId, provider, status, day]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredRuns = useMemo(() => {
    if (!triggerFilter) return runs;
    return runs.filter((r) => (r.trigger_type || '').toLowerCase() === triggerFilter);
  }, [runs, triggerFilter]);

  function clearFilters() {
    setSearch('');
    setProjectId('');
    setProvider('');
    setStatus('');
    setTriggerFilter('');
    setDay('');
    setPage(0);
  }

  async function runBulk(action: 'rerun' | 'cancel') {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ accepted: number; failed: number }>('/api/execute/bulk-action', {
        action,
        workflow_ids: ids,
        confirm: true,
      });
      setNotice(`Bulk ${action}: ${res.accepted} accepted, ${res.failed} declined.`);
      setSelectedIds(new Set());
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk action failed');
    }
  }

  return (
    <Layout
      eyebrow={mode === 'activity' ? 'PIPELINE HISTORY' : 'PIPELINES'}
      title={mode === 'activity' ? 'Pipeline History' : 'Pipelines'}
      subtitle={
        mode === 'activity'
          ? 'Searchable run history from real workspace records. Click View logs on any run to inspect its trace.'
          : 'Inspect recorded pipeline runs, expand inline stage timings, jump to raw provider logs, or customize monitoring.'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#6B6B6B]">
        <div className="tabular-nums">
          Total Runs: <strong className="text-[#111111]">{total}</strong> · Showing {filteredRuns.length} rows on this
          page
        </div>
        <Link to="/customize" className="btn-base btn-secondary btn-sm no-underline">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Customize Capacity (50–3000)
        </Link>
      </div>

      {/* Filters Row matching Page 4 & Page 5 */}
      <div className="card-panel space-y-3">
        {mode === 'activity' ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6B6B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Search runs..."
                className="input-field pl-9"
              />
            </div>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
              className="input-field w-auto"
            >
              <option value="">All</option>
              <option value="success">success</option>
              <option value="failed">failed</option>
              <option value="running">running</option>
              <option value="cancelled">cancelled</option>
            </select>
            <input
              type="date"
              value={day}
              onChange={(e) => {
                setDay(e.target.value);
                setPage(0);
              }}
              className="input-field w-auto"
            />
            <button type="button" onClick={clearFilters} className="btn-base btn-secondary btn-sm">
              Clear filters
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setPage(0);
              }}
              className="input-field w-auto min-w-[140px]"
            >
              <option value="">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value);
                setPage(0);
              }}
              className="input-field w-auto"
            >
              <option value="">All Providers</option>
              <option value="github">github</option>
              <option value="gitlab">gitlab</option>
              <option value="jenkins">jenkins</option>
              <option value="circleci">circleci</option>
              <option value="bitbucket">bitbucket</option>
            </select>
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
              className="input-field w-auto"
            >
              <option value="">All Statuses</option>
              <option value="success">success</option>
              <option value="failed">failed</option>
              <option value="running">running</option>
              <option value="cancelled">cancelled</option>
            </select>
            <select
              value={triggerFilter}
              onChange={(e) => setTriggerFilter(e.target.value)}
              className="input-field w-auto"
            >
              <option value="">All Triggers</option>
              <option value="push">push</option>
              <option value="pull_request">pull_request</option>
              <option value="schedule">schedule</option>
              <option value="workflow_dispatch">workflow_dispatch</option>
            </select>
            <input
              type="date"
              value={day}
              onChange={(e) => {
                setDay(e.target.value);
                setPage(0);
              }}
              className="input-field w-auto"
            />
            <button type="button" onClick={clearFilters} className="btn-base btn-secondary btn-sm">
              Clear filters
            </button>
          </div>
        )}

        {selectedIds.size > 0 && mode === 'pipelines' && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[#E7E5E4] pt-3">
            <span className="status-badge tabular-nums">{selectedIds.size} selected</span>
            <button type="button" onClick={() => runBulk('rerun')} className="btn-base btn-primary btn-sm">
              Re-run selected
            </button>
            <button type="button" onClick={() => runBulk('cancel')} className="btn-base btn-secondary btn-sm">
              Cancel selected
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-3 text-[12px] text-[#111111]">
          {notice}
        </div>
      )}

      {/* Table matching Page 4 & Page 5 */}
      <div className="card-panel">
        {loading ? (
          <div className="py-10 text-center text-[13px] text-[#6B6B6B]">Loading executions...</div>
        ) : filteredRuns.length === 0 ? (
          <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-8 text-center text-[13px] text-[#6B6B6B]">
            No runs found for the active filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table>
              <thead>
                <tr>
                  {mode === 'pipelines' && (
                    <th className="w-8">
                      <input
                        type="checkbox"
                        checked={selectedIds.size > 0 && selectedIds.size === filteredRuns.length}
                        onChange={() => {
                          if (selectedIds.size === filteredRuns.length) setSelectedIds(new Set());
                          else setSelectedIds(new Set(filteredRuns.map((r) => r.id)));
                        }}
                      />
                    </th>
                  )}
                  {mode === 'activity' && <th>Run</th>}
                  <th>Pipeline</th>
                  <th>{mode === 'pipelines' ? 'Project / Repo' : 'Project'}</th>
                  <th>{mode === 'pipelines' ? 'Branch' : 'Branch / Commit'}</th>
                  {mode === 'pipelines' && <th>Commit / Run ID</th>}
                  <th>Status</th>
                  {mode === 'activity' ? <th>Time</th> : <th>Trigger</th>}
                  <th>Duration</th>
                  <th>{mode === 'activity' ? 'Logs' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {filteredRuns.map((r) => {
                  const isExpanded = expandedId === r.id;
                  const stageEntries = r.stages && typeof r.stages === 'object' ? Object.entries(r.stages) : [];
                  return (
                    <React.Fragment key={r.id}>
                      <tr>
                        {mode === 'pipelines' && (
                          <td>
                            <input
                              type="checkbox"
                              checked={selectedIds.has(r.id)}
                              onChange={() => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(r.id)) next.delete(r.id);
                                  else next.add(r.id);
                                  return next;
                                });
                              }}
                            />
                          </td>
                        )}
                        {mode === 'activity' && <td className="mono font-[550]">{r.external_id}</td>}
                        <td>
                          <Link to={`/pipelines/${r.id}`} className="font-[550] text-[#111111] hover:underline">
                            {r.pipeline}
                          </Link>
                          <div className="text-[11px] text-[#6B6B6B]">
                            {r.environment || r.provider} {r.actor ? `: ${r.actor}` : ''}
                          </div>
                        </td>
                        <td>
                          <div className="text-[#111111]">{r.project_name}</div>
                          {mode === 'pipelines' && (
                            <div className="mono text-[11px] text-[#6B6B6B]">{r.repository_name || r.provider}</div>
                          )}
                        </td>
                        <td>
                          <div className="mono text-[12px]">{r.branch || '—'}</div>
                          {mode === 'activity' && (
                            <div className="mono text-[11px] text-[#6B6B6B]">
                              {r.commit_sha ? r.commit_sha.slice(0, 7) : '—'}
                            </div>
                          )}
                        </td>
                        {mode === 'pipelines' && (
                          <td>
                            <div className="mono text-[12px]">{r.commit_sha ? r.commit_sha.slice(0, 7) : '—'}</div>
                            <div className="mono text-[11px] text-[#6B6B6B]">{r.external_id}</div>
                          </td>
                        )}
                        <td>
                          <StatusBadge status={r.status} />
                        </td>
                        {mode === 'activity' ? (
                          <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(r.started_at)}</td>
                        ) : (
                          <td className="text-[12px] text-[#6B6B6B]">{r.trigger_type || 'webhook'}</td>
                        )}
                        <td className="mono">{formatDuration(r.duration_s)}</td>
                        <td>
                          <div className="flex gap-2">
                            {mode === 'pipelines' && (
                              <button
                                type="button"
                                onClick={() => setExpandedId(isExpanded ? null : r.id)}
                                className="btn-base btn-secondary btn-sm"
                              >
                                {isExpanded ? 'Hide' : 'Expand'}
                              </button>
                            )}
                            <Link to={`/pipelines/${r.id}`} className="btn-base btn-primary btn-sm no-underline">
                              View logs
                            </Link>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && mode === 'pipelines' && (
                        <tr>
                          <td colSpan={9} className="bg-[#FAFAF8] p-4">
                            <div className="flex flex-wrap items-center justify-between gap-4 text-[12px]">
                              <div>
                                <span className="font-semibold text-[#111111]">Commit message:</span>{' '}
                                <span className="text-[#6B6B6B]">{r.commit_message || 'No commit message recorded'}</span>
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {stageEntries.length === 0 ? (
                                  <span className="text-[#6B6B6B]">No inline stage map — open View logs for full detail.</span>
                                ) : (
                                  stageEntries.map(([k, v]) => (
                                    <span key={k} className="status-badge tabular-nums">
                                      {k}: {String(v)}s
                                    </span>
                                  ))
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > 50 && (
          <div className="mt-4 flex items-center justify-between border-t border-[#E7E5E4] pt-4 text-[12px] text-[#6B6B6B]">
            <span className="tabular-nums">
              Page {page + 1} of {Math.ceil(total / 50)}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="btn-base btn-secondary btn-sm"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={(page + 1) * 50 >= total}
                onClick={() => setPage((p) => p + 1)}
                className="btn-base btn-secondary btn-sm"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}

interface StageItem {
  id: string;
  stage_name: string;
  status: string;
  duration_s: number | null;
  started_at: string | null;
}

interface FailureItem {
  category: string;
  confidence: number;
  summary: string;
}

export function RunDetailPage() {
  const { runId } = useParams<{ runId: string }>();
  const navigate = useNavigate();

  const [run, setRun] = useState<(RunRow & { source_url?: string | null }) | null>(null);
  const [stages, setStages] = useState<StageItem[]>([]);
  const [analyses, setAnalyses] = useState<FailureItem[]>([]);
  const [tab, setTab] = useState<'stages' | 'logs'>('logs');

  const [jobs, setJobs] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const [selectedJob, setSelectedJob] = useState('');
  const [logText, setLogText] = useState('');
  const [logLoading, setLogLoading] = useState(false);
  const [logSearch, setLogSearch] = useState('');
  const [logPage, setLogPage] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchLogs = useCallback(
    async (jobId?: string) => {
      if (!runId) return;
      setLogLoading(true);
      try {
        const qs = jobId ? `?job=${encodeURIComponent(jobId)}` : '';
        const res = await api.get<{
          jobs?: Array<{ id: string; name: string; status: string }>;
          text?: string;
        }>(`/api/runs/${runId}/logs${qs}`);
        if (res.jobs && res.jobs.length > 0 && !jobId) {
          setJobs(res.jobs);
          setSelectedJob(res.jobs[0].id);
          const jobRes = await api.get<{ text?: string }>(
            `/api/runs/${runId}/logs?job=${encodeURIComponent(res.jobs[0].id)}`
          );
          setLogText(jobRes.text || '');
        } else {
          setLogText(res.text || '');
        }
        setLogPage(0);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to retrieve provider logs');
      } finally {
        setLogLoading(false);
      }
    },
    [runId]
  );

  useEffect(() => {
    if (!runId) return;
    setLoading(true);
    api
      .get<{
        run: RunRow & { source_url?: string | null };
        stages: StageItem[];
        failure_analyses: FailureItem[];
      }>(`/api/runs/${runId}`)
      .then((res) => {
        setRun(res.run);
        setStages(res.stages || []);
        setAnalyses(res.failure_analyses || []);
        void fetchLogs();
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load run detail'))
      .finally(() => setLoading(false));
  }, [runId, fetchLogs]);

  const lines = logText ? logText.split('\n') : [];
  const filteredLines = logSearch.trim()
    ? lines.filter((line) => line.toLowerCase().includes(logSearch.toLowerCase()))
    : lines;
  const pageSize = 150;
  const pagedLines = filteredLines.slice(logPage * pageSize, (logPage + 1) * pageSize);

  return (
    <Layout
      eyebrow="Execution Detail"
      title={run ? run.pipeline : 'Inspect pipeline run'}
      subtitle={run ? `${run.project_name} · ${run.provider}` : 'Stage execution metadata and provider logs'}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => navigate(-1)} className="btn-base btn-secondary btn-sm">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>
        {run?.source_url && (
          <a href={run.source_url} target="_blank" rel="noreferrer" className="btn-base btn-secondary btn-sm no-underline">
            Open in provider
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>

      {error && (
        <div className="rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="card-panel py-12 text-center text-[13px] text-[#6B6B6B]">Loading run details...</div>
      ) : !run ? null : (
        <div className="space-y-5">
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-title">Status</div>
              <div className="mt-2">
                <StatusBadge status={run.status} />
              </div>
              <div className="mono mt-2 text-[11px] text-[#6B6B6B]">Run #{run.run_number ?? run.external_id}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-title">Duration</div>
              <div className="kpi-value">{formatDuration(run.duration_s)}</div>
              <div className="mono mt-2 text-[11px] text-[#6B6B6B]">{formatTimestamp(run.started_at)}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-title">Branch &amp; Commit</div>
              <div className="mono mt-2 text-[13px] font-[550] text-[#111111]">{run.branch || '—'}</div>
              <div className="mono mt-1 text-[11px] text-[#6B6B6B]">
                {run.commit_sha ? run.commit_sha.slice(0, 10) : 'No SHA'}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-title">Actor &amp; Trigger</div>
              <div className="mt-2 text-[13px] font-[550] text-[#111111]">{run.actor || 'System'}</div>
              <div className="mt-1 text-[11px] text-[#6B6B6B]">{run.trigger_type || 'webhook'}</div>
            </div>
          </div>

          {analyses.length > 0 && (
            <div className="card-panel space-y-3">
              <div className="eyebrow">Automated Failure Analysis</div>
              {analyses.map((a, idx) => (
                <div key={idx} className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-[550] uppercase tracking-[0.08em]">{a.category}</span>
                    <span className="status-badge tabular-nums">{Math.round(a.confidence * 100)}% confidence</span>
                  </div>
                  <p className="mt-1 text-[13px] text-[#6B6B6B]">{a.summary}</p>
                </div>
              ))}
            </div>
          )}

          <div className="card-panel">
            <div className="mb-4 flex flex-wrap gap-2 border-b border-[#E7E5E4] pb-4">
              <button type="button" onClick={() => setTab('logs')} className="fph__tab" aria-selected={tab === 'logs'}>
                <span className="fph__tab-number">01</span>
                <span>Provider Logs</span>
              </button>
              <button type="button" onClick={() => setTab('stages')} className="fph__tab" aria-selected={tab === 'stages'}>
                <span className="fph__tab-number">02</span>
                <span>Execution Stages ({stages.length})</span>
              </button>
            </div>

            {tab === 'stages' ? (
              stages.length === 0 ? (
                <p className="text-[13px] text-[#6B6B6B]">No stage records found for this execution.</p>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Stage</th>
                      <th>Status</th>
                      <th>Duration</th>
                      <th>Started</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stages.map((s) => (
                      <tr key={s.id}>
                        <td className="font-[550]">{s.stage_name}</td>
                        <td>
                          <StatusBadge status={s.status} />
                        </td>
                        <td className="mono">{formatDuration(s.duration_s)}</td>
                        <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(s.started_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {jobs.length > 0 && (
                      <select
                        value={selectedJob}
                        onChange={(e) => {
                          setSelectedJob(e.target.value);
                          fetchLogs(e.target.value);
                        }}
                        className="input-field w-auto py-2 text-[12px]"
                      >
                        {jobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.name} ({j.status})
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      value={logSearch}
                      onChange={(e) => {
                        setLogSearch(e.target.value);
                        setLogPage(0);
                      }}
                      placeholder="Filter log lines..."
                      className="input-field w-[240px] py-2 text-[12px]"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!logText}
                      onClick={() => navigator.clipboard.writeText(logText)}
                      className="btn-base btn-secondary btn-sm"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </button>
                    <button
                      type="button"
                      disabled={!logText}
                      onClick={() => {
                        const blob = new Blob([logText], { type: 'text/plain' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `run-${run.external_id}.log`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="btn-base btn-secondary btn-sm"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                  </div>
                </div>

                {logLoading ? (
                  <div className="py-8 text-center text-[13px] text-[#6B6B6B]">Fetching retained logs...</div>
                ) : !logText ? (
                  <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-center text-[13px] text-[#6B6B6B]">
                    No cached or provider log text loaded.
                  </div>
                ) : (
                  <>
                    <pre className="mono max-h-[460px] overflow-auto rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-4 text-[11px] leading-[1.6] text-[#111111]">
                      {pagedLines
                        .map((line, i) => `${String(logPage * pageSize + i + 1).padStart(4, ' ')} | ${line}`)
                        .join('\n')}
                    </pre>
                    {filteredLines.length > pageSize && (
                      <div className="flex items-center justify-between text-[12px] text-[#6B6B6B]">
                        <span className="tabular-nums">
                          Lines {logPage * pageSize + 1}–{Math.min((logPage + 1) * pageSize, filteredLines.length)} of{' '}
                          {filteredLines.length}
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={logPage === 0}
                            onClick={() => setLogPage((p) => Math.max(0, p - 1))}
                            className="btn-base btn-secondary btn-sm"
                          >
                            Prev
                          </button>
                          <button
                            type="button"
                            disabled={(logPage + 1) * pageSize >= filteredLines.length}
                            onClick={() => setLogPage((p) => p + 1)}
                            className="btn-base btn-secondary btn-sm"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
