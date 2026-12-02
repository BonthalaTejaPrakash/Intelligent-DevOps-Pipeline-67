import { useCallback, useEffect, useMemo, useState } from 'react';
import { GripVertical, Play, Save, Search, Trash2, X } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatTimestamp } from '../lib/api';

interface WorkflowItem {
  id: string;
  project_id: string;
  external_id: string;
  name: string;
  path: string | null;
  provider: string;
  enabled: boolean;
  selected_for_monitoring: boolean;
  priority: 'Critical' | 'High' | 'Medium' | 'Low';
  position: number;
  project_name: string;
  default_branch: string | null;
  project_status: string;
}

interface SelectionProfile {
  id: string;
  profile_name: string;
  selected_count: number;
  pipeline_ids: string[];
  capacity_limit: number;
  max_concurrency: number;
  updated_at: string;
}

interface ExecutionQueueItem {
  id: string;
  state: string;
  detail: string | null;
  branch: string | null;
  updated_at: string;
  workflow_name: string;
  project_name: string;
  scheduled_at: string | null;
  concurrency: number;
}

const PRESETS = [50, 100, 500, 1000, 2000, 3000];

export function CustomizationPage({ mode }: { mode: 'customize' | 'management' }) {
  const [tab, setTab] = useState<'available' | 'selected' | 'unselected' | 'queue'>(
    mode === 'management' ? 'queue' : 'available'
  );
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [profiles, setProfiles] = useState<SelectionProfile[]>([]);
  const [queue, setQueue] = useState<ExecutionQueueItem[]>([]);
  const [total, setTotal] = useState(0);

  const [displayLimit, setDisplayLimit] = useState<number>(500);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);

  const [profileName, setProfileName] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(2);

  const [dispatchModal, setDispatchModal] = useState<WorkflowItem | null>(null);
  const [dispatchBranch, setDispatchBranch] = useState('main');
  const [scheduleAt, setScheduleAt] = useState('');
  const [queueBusy, setQueueBusy] = useState(false);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: String(displayLimit) });
      if (search.trim()) qs.set('search', search.trim());
      const [wfRes, profRes, qRes] = await Promise.all([
        api.get<{ items: WorkflowItem[]; total: number }>(`/api/workflows?${qs.toString()}`),
        api.get<SelectionProfile[]>('/api/selection-profiles'),
        api.get<ExecutionQueueItem[]>('/api/execution-queue'),
      ]);
      setWorkflows(wfRes.items || []);
      setTotal(wfRes.total || 0);
      setProfiles(Array.isArray(profRes) ? profRes : []);
      setQueue(Array.isArray(qRes) ? qRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workflow customization');
    } finally {
      setLoading(false);
    }
  }, [displayLimit, search]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredWorkflows = useMemo(() => {
    if (tab === 'selected') return workflows.filter((w) => w.selected_for_monitoring);
    if (tab === 'unselected') return workflows.filter((w) => !w.selected_for_monitoring);
    return workflows;
  }, [workflows, tab]);

  function toggleRowCheck(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    if (selectedIds.size === filteredWorkflows.length && filteredWorkflows.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredWorkflows.map((w) => w.id)));
    }
  }

  async function patchWorkflow(id: string, patch: Partial<WorkflowItem>) {
    setError(null);
    try {
      await api.patch(`/api/workflows/${id}`, patch);
      setWorkflows((prev) => prev.map((w) => (w.id === id ? { ...w, ...patch } : w)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  }

  async function runBulkUpdate(patch: {
    selected_for_monitoring?: boolean;
    enabled?: boolean;
    priority?: 'Critical' | 'High' | 'Medium' | 'Low';
  }) {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.post('/api/workflows/bulk', { ids, ...patch });
      setNotice(`Updated ${ids.length} pipeline workflows.`);
      setSelectedIds(new Set());
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk update failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleDrop(targetId: string) {
    if (!dragId || dragId === targetId) return;
    const current = [...workflows];
    const fromIdx = current.findIndex((w) => w.id === dragId);
    const toIdx = current.findIndex((w) => w.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = current.splice(fromIdx, 1);
    current.splice(toIdx, 0, moved);
    setWorkflows(current);
    setDragId(null);
    try {
      await api.post('/api/workflows/order', { ids: current.map((w) => w.id) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save workflow order');
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    const name = profileName.trim();
    if (!name) return;
    setBusy(true);
    setError(null);
    try {
      const monitoredIds = workflows.filter((w) => w.selected_for_monitoring).map((w) => w.id);
      await api.post('/api/selection-profiles', {
        profile_name: name,
        pipeline_ids: monitoredIds,
        capacity_limit: displayLimit,
        max_concurrency: maxConcurrency,
      });
      setProfileName('');
      setNotice(`Saved monitoring profile "${name}" (${monitoredIds.length} pipelines).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setBusy(false);
    }
  }

  async function applyProfile(prof: SelectionProfile) {
    setBusy(true);
    setError(null);
    try {
      const targetSet = new Set(prof.pipeline_ids || []);
      const onIds = workflows.filter((w) => targetSet.has(w.id)).map((w) => w.id);
      const offIds = workflows.filter((w) => !targetSet.has(w.id)).map((w) => w.id);
      if (onIds.length > 0) await api.post('/api/workflows/bulk', { ids: onIds, selected_for_monitoring: true });
      if (offIds.length > 0) await api.post('/api/workflows/bulk', { ids: offIds, selected_for_monitoring: false });
      setDisplayLimit(Math.min(3000, Math.max(50, prof.capacity_limit || 500)));
      setMaxConcurrency(prof.max_concurrency || 2);
      setNotice(`Applied profile "${prof.profile_name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply selection profile');
    } finally {
      setBusy(false);
    }
  }

  async function removeProfile(name: string) {
    try {
      await api.del(`/api/selection-profiles/${encodeURIComponent(name)}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete profile');
    }
  }

  async function dispatchSingle() {
    if (!dispatchModal) return;
    setQueueBusy(true);
    setError(null);
    try {
      await api.post('/api/execute', {
        action: 'dispatch',
        id: dispatchModal.id,
        ref: dispatchBranch.trim() || dispatchModal.default_branch || 'main',
        confirm: true,
      });
      setNotice(`Dispatched ${dispatchModal.name}.`);
      setDispatchModal(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispatch declined by provider');
    } finally {
      setQueueBusy(false);
    }
  }

  async function queueBatchSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setQueueBusy(true);
    setError(null);
    try {
      const res = await api.post<{ queued: number }>('/api/execution-queue', {
        ids,
        scheduled_at: scheduleAt || undefined,
        concurrency: Math.min(4, Math.max(1, maxConcurrency)),
        confirm: true,
      });
      setNotice(`Queued ${res.queued} eligible GitHub Actions workflows.`);
      setSelectedIds(new Set());
      setTab('queue');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue batch execution');
    } finally {
      setQueueBusy(false);
    }
  }

  const monitoredCount = workflows.filter((w) => w.selected_for_monitoring).length;

  return (
    <Layout
      eyebrow={mode === 'management' ? 'Pipeline Management' : 'Customization'}
      title={mode === 'management' ? 'Execution queues & priority groups' : 'Selective pipeline monitoring'}
      subtitle="Control display capacity from 50 to 3,000 workflows, prioritize paths, save profiles, and queue dispatches."
    >
      {/* Capacity Slider + Presets + Selection Profile Save */}
      <div className="mb-[18px] grid gap-[18px] lg:grid-cols-2">
        <div className="card-panel space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="eyebrow">Scale Control</div>
              <h2 className="h2">Workflow Display Capacity</h2>
            </div>
            <span className="status-badge tabular-nums">
              {workflows.length} / {total} total
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <input
              type="range"
              min={50}
              max={3000}
              step={50}
              value={displayLimit}
              onChange={(e) => setDisplayLimit(Number(e.target.value))}
              className="flex-1 min-w-[160px]"
            />
            <input
              type="number"
              min={50}
              max={3000}
              step={50}
              value={displayLimit}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (!Number.isNaN(v)) setDisplayLimit(Math.min(3000, Math.max(50, v)));
              }}
              className="input-field w-[100px] text-center tabular-nums"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setDisplayLimit(p)}
                className={`btn-base btn-sm tabular-nums ${
                  displayLimit === p ? 'btn-primary' : 'btn-secondary'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={saveProfile} className="card-panel space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="eyebrow">Profiles</div>
              <h2 className="h2">Saved Monitoring Profiles</h2>
            </div>
            <span className="status-badge tabular-nums">{monitoredCount} monitored</span>
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              placeholder="Profile name (e.g. Production Critical)"
              className="input-field flex-1"
            />
            <button type="submit" disabled={busy || !profileName.trim()} className="btn-base btn-primary">
              <Save className="h-4 w-4" />
              Save
            </button>
          </div>

          {profiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {profiles.map((p) => (
                <div
                  key={p.id}
                  className="inline-flex items-center gap-2 rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] px-3 py-1.5 text-[12px]"
                >
                  <button
                    type="button"
                    onClick={() => applyProfile(p)}
                    className="font-[550] text-[#111111] hover:underline"
                  >
                    {p.profile_name} ({p.selected_count})
                  </button>
                  <button
                    type="button"
                    onClick={() => removeProfile(p.profile_name)}
                    aria-label={`Delete ${p.profile_name}`}
                    className="text-[#6B6B6B] hover:text-[#111111]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Tabs */}
      <div className="mb-4 flex flex-wrap gap-2 border-b border-[#E7E5E4] pb-4">
        <button type="button" onClick={() => setTab('available')} className="fph__tab" aria-selected={tab === 'available'}>
          <span className="fph__tab-number">01</span>
          <span>Available ({workflows.length})</span>
        </button>
        <button type="button" onClick={() => setTab('selected')} className="fph__tab" aria-selected={tab === 'selected'}>
          <span className="fph__tab-number">02</span>
          <span>Selected ({monitoredCount})</span>
        </button>
        <button type="button" onClick={() => setTab('unselected')} className="fph__tab" aria-selected={tab === 'unselected'}>
          <span className="fph__tab-number">03</span>
          <span>Unselected ({workflows.length - monitoredCount})</span>
        </button>
        <button type="button" onClick={() => setTab('queue')} className="fph__tab" aria-selected={tab === 'queue'}>
          <span className="fph__tab-number">04</span>
          <span>Execution Queue ({queue.length})</span>
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-3 text-[12px] text-[#111111]">
          {notice}
        </div>
      )}

      {tab === 'queue' ? (
        <div className="card-panel space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="h2">Queued & Recent Dispatches</h2>
              <p className="text-[12px] text-[#6B6B6B]">Batch dispatch requests processed asynchronously by the worker.</p>
            </div>
            <button type="button" onClick={loadAll} className="btn-base btn-secondary btn-sm">
              Refresh Queue
            </button>
          </div>
          {queue.length === 0 ? (
            <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-8 text-center text-[13px] text-[#6B6B6B]">
              Execution queue is empty. Select workflows in Available/Selected tabs to queue a batch dispatch.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th>Workflow</th>
                    <th>Project</th>
                    <th>Branch</th>
                    <th>State</th>
                    <th>Scheduled</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.map((q) => (
                    <tr key={q.id}>
                      <td className="font-[550]">{q.workflow_name}</td>
                      <td className="text-[#6B6B6B]">{q.project_name}</td>
                      <td className="mono">{q.branch || 'main'}</td>
                      <td>
                        <StatusBadge status={q.state} />
                      </td>
                      <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(q.scheduled_at)}</td>
                      <td className="text-[12px] text-[#6B6B6B]">{q.detail || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="card-panel space-y-4">
          {/* Search + Bulk Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[240px] flex-1 max-w-[400px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6B6B]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search workflow or project..."
                className="input-field pl-9"
              />
            </div>

            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="status-badge tabular-nums">{selectedIds.size} selected</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runBulkUpdate({ selected_for_monitoring: true })}
                  className="btn-base btn-secondary btn-sm"
                >
                  Monitor
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runBulkUpdate({ selected_for_monitoring: false })}
                  className="btn-base btn-secondary btn-sm"
                >
                  Unmonitor
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runBulkUpdate({ enabled: true })}
                  className="btn-base btn-secondary btn-sm"
                >
                  Enable
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runBulkUpdate({ enabled: false })}
                  className="btn-base btn-secondary btn-sm"
                >
                  Disable
                </button>
                <input
                  type="datetime-local"
                  value={scheduleAt}
                  onChange={(e) => setScheduleAt(e.target.value)}
                  className="input-field w-auto py-1.5 text-[12px]"
                  title="Optional schedule time"
                />
                <button
                  type="button"
                  disabled={queueBusy}
                  onClick={queueBatchSelected}
                  className="btn-base btn-primary btn-sm"
                >
                  <Play className="h-3.5 w-3.5" />
                  Queue Batch
                </button>
              </div>
            )}
          </div>

          {loading ? (
            <div className="py-10 text-center text-[13px] text-[#6B6B6B]">Loading pipelines...</div>
          ) : filteredWorkflows.length === 0 ? (
            <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-8 text-center text-[13px] text-[#6B6B6B]">
              No workflows in this view. Sync repositories on the Connectors page first.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th className="w-8">
                      <input
                        type="checkbox"
                        checked={selectedIds.size > 0 && selectedIds.size === filteredWorkflows.length}
                        onChange={toggleAllVisible}
                        aria-label="Select all"
                      />
                    </th>
                    <th className="w-8">Order</th>
                    <th>Workflow / Project</th>
                    <th>Provider</th>
                    <th>Priority</th>
                    <th>Monitored</th>
                    <th>Enabled</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredWorkflows.map((w) => (
                    <tr
                      key={w.id}
                      draggable
                      onDragStart={() => setDragId(w.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleDrop(w.id)}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedIds.has(w.id)}
                          onChange={() => toggleRowCheck(w.id)}
                          aria-label={`Select ${w.name}`}
                        />
                      </td>
                      <td className="cursor-grab text-[#6B6B6B]">
                        <GripVertical className="h-4 w-4" />
                      </td>
                      <td>
                        <div className="font-[550] text-[#111111]">{w.name}</div>
                        <div className="text-[11px] text-[#6B6B6B]">
                          {w.project_name} {w.path ? `· ${w.path}` : ''}
                        </div>
                      </td>
                      <td className="mono text-[12px] text-[#6B6B6B]">{w.provider}</td>
                      <td>
                        <select
                          value={w.priority}
                          onChange={(e) =>
                            patchWorkflow(w.id, { priority: e.target.value as WorkflowItem['priority'] })
                          }
                          className="input-field w-auto py-1.5 text-[12px]"
                        >
                          <option value="Critical">Critical</option>
                          <option value="High">High</option>
                          <option value="Medium">Medium</option>
                          <option value="Low">Low</option>
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => patchWorkflow(w.id, { selected_for_monitoring: !w.selected_for_monitoring })}
                          className={`btn-base btn-sm ${
                            w.selected_for_monitoring ? 'btn-primary' : 'btn-secondary'
                          }`}
                        >
                          {w.selected_for_monitoring ? 'Monitored' : 'Excluded'}
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => patchWorkflow(w.id, { enabled: !w.enabled })}
                          className="btn-base btn-secondary btn-sm"
                        >
                          {w.enabled ? 'Enabled' : 'Paused'}
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          disabled={w.provider !== 'github' || !w.enabled}
                          onClick={() => {
                            setDispatchModal(w);
                            setDispatchBranch(w.default_branch || 'main');
                          }}
                          className="btn-base btn-secondary btn-sm"
                        >
                          <Play className="h-3 w-3" />
                          Dispatch
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {dispatchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <div className="card-panel w-full max-w-[440px] space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="eyebrow">Manual Dispatch</div>
                <h2 className="h2">{dispatchModal.name}</h2>
              </div>
              <button type="button" onClick={() => setDispatchModal(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[13px] text-[#6B6B6B]">
              Trigger a real GitHub workflow dispatch on <strong className="text-[#111111]">{dispatchModal.project_name}</strong>.
            </p>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Target branch / ref
              </label>
              <input
                type="text"
                value={dispatchBranch}
                onChange={(e) => setDispatchBranch(e.target.value)}
                className="input-field"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDispatchModal(null)} className="btn-base btn-secondary btn-sm">
                Cancel
              </button>
              <button type="button" disabled={queueBusy} onClick={dispatchSingle} className="btn-base btn-primary btn-sm">
                {queueBusy ? 'Dispatching...' : 'Confirm Dispatch'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
