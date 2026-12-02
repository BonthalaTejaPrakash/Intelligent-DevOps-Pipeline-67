import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatTimestamp } from '../lib/api';

interface DormantItem {
  id: string;
  pipeline_name: string;
  provider: string;
  enabled: boolean;
  selected_for_monitoring: boolean;
  project_id: string;
  project_name: string;
  repository_name: string;
  owner: string;
  last_run_id: string | null;
  last_execution: string | null;
  previous_status: string | null;
  days_since_activity: number;
  last_wake_review_at: string | null;
}

interface DormantResponse {
  days_threshold: number;
  summary: {
    never_run: number;
    dormant_7: number;
    dormant_15: number;
    dormant_30: number;
    dormant_60: number;
    dormant_90: number;
    inactive_over_threshold: number;
    recently_reactivated: number;
  };
  items: DormantItem[];
}

const PRESETS = [7, 15, 30, 60, 90];

export function DormantPage() {
  const [threshold, setThreshold] = useState<number>(30);
  const [customDays, setCustomDays] = useState<string>('45');
  const [tab, setTab] = useState<'all' | 'dormant' | 'never_run'>('all');
  const [data, setData] = useState<DormantResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [wakeTarget, setWakeTarget] = useState<DormantItem | null>(null);
  const [wakeNote, setWakeNote] = useState('Marked for review via Dormant Pipelines');
  const [wakeBusy, setWakeBusy] = useState(false);

  const loadDormant = useCallback(async (daysVal?: number) => {
    setLoading(true);
    setError(null);
    try {
      const qs = daysVal ? `?days=${daysVal}` : '';
      const res = await api.get<DormantResponse>(`/api/dormant${qs}`);
      setData(res);
      setThreshold(res.days_threshold);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dormant pipelines');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDormant();
  }, [loadDormant]);

  async function saveThreshold() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.patch('/api/organizations/workspace-settings', { dormant_days: threshold });
      setNotice(`Saved workspace dormant threshold (${threshold} days).`);
      await loadDormant(threshold);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save threshold');
    } finally {
      setSaving(false);
    }
  }

  async function enableMonitoring(item: DormantItem) {
    setError(null);
    try {
      await api.patch(`/api/workflows/${item.id}`, {
        selected_for_monitoring: !item.selected_for_monitoring,
        enabled: true,
      });
      await loadDormant(threshold);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update monitoring state');
    }
  }

  async function confirmWakeUp() {
    if (!wakeTarget) return;
    setWakeBusy(true);
    try {
      await api.post(`/api/dormant/${wakeTarget.id}/wake-up`, { note: wakeNote.trim() || undefined });
      setNotice(`Marked "${wakeTarget.pipeline_name}" for review without triggering a build.`);
      setWakeTarget(null);
      await loadDormant(threshold);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wake-up review failed');
    } finally {
      setWakeBusy(false);
    }
  }

  const visible = useMemo(() => {
    const items = data?.items || [];
    if (tab === 'dormant') return items.filter((i) => i.last_execution !== null);
    if (tab === 'never_run') return items.filter((i) => i.last_execution === null);
    return items;
  }, [data, tab]);

  const s = data?.summary;

  return (
    <Layout
      eyebrow="Dormant Pipelines"
      title="Dormant Pipelines"
      subtitle="Pipelines with no run for the selected threshold. Never run pipelines are shown separately. No dormant pipeline is executed automatically."
    >
      {/* Threshold & Counters Strip */}
      <div className="card-panel space-y-4">
        <div className="mono text-[12px] text-[#6B6B6B]">
          <strong className="text-[#111111]">Threshold: {threshold} days</strong> · Inactive:{' '}
          {s?.inactive_over_threshold ?? 0} · Never Run: {s?.never_run ?? 0} · Dormant 7: {s?.dormant_7 ?? 0} · Dormant
          15: {s?.dormant_15 ?? 0} · Dormant 30: {s?.dormant_30 ?? 0} · Dormant 60: {s?.dormant_60 ?? 0} · Dormant 90:{' '}
          {s?.dormant_90 ?? 0}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('all')}
            className={`btn-base btn-sm ${tab === 'all' ? 'btn-primary' : 'btn-secondary'}`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setTab('dormant')}
            className={`btn-base btn-sm ${tab === 'dormant' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Dormant
          </button>
          <button
            type="button"
            onClick={() => setTab('never_run')}
            className={`btn-base btn-sm ${tab === 'never_run' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Never Run
          </button>
          <span className="ml-2 text-[12px] text-[#6B6B6B] tabular-nums">
            Showing {visible.length} dormant pipelines — threshold {threshold} days
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {PRESETS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                setThreshold(d);
                loadDormant(d);
              }}
              className={`btn-base btn-sm ${threshold === d ? 'btn-primary' : 'btn-secondary'}`}
            >
              {d} days
            </button>
          ))}
          <input
            type="number"
            min={1}
            max={365}
            value={customDays}
            onChange={(e) => setCustomDays(e.target.value)}
            className="input-field w-[84px] py-1.5 text-center text-[12px] tabular-nums"
          />
          <button
            type="button"
            onClick={() => {
              const v = Math.min(365, Math.max(1, Number(customDays) || 14));
              setThreshold(v);
              loadDormant(v);
            }}
            className="btn-base btn-secondary btn-sm"
          >
            Set custom
          </button>
          <button type="button" disabled={saving} onClick={saveThreshold} className="btn-base btn-primary btn-sm">
            {saving ? 'Saving...' : 'Save threshold'}
          </button>
        </div>
      </div>

      {/* 6 Summary Cards matching Page 6 */}
      <div className="grid gap-[18px] sm:grid-cols-2 lg:grid-cols-3">
        <div className="kpi-card">
          <div className="kpi-title">Total Dormant</div>
          <div className="kpi-value">{loading ? '—' : s?.inactive_over_threshold ?? 0}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Never Executed</div>
          <div className="kpi-value">{loading ? '—' : s?.never_run ?? 0}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Inactive 30 plus Days</div>
          <div className="kpi-value">{loading ? '—' : s?.dormant_30 ?? 0}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Inactive 60 plus Days</div>
          <div className="kpi-value">{loading ? '—' : s?.dormant_60 ?? 0}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Inactive 90 plus Days</div>
          <div className="kpi-value">{loading ? '—' : s?.dormant_90 ?? 0}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-title">Recently Reactivated</div>
          <div className="kpi-value">{loading ? '—' : s?.recently_reactivated ?? 0}</div>
          <div className="mt-1 text-[11px] text-[#6B6B6B]">Ran in last 7 days and is monitored</div>
        </div>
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

      {/* Full Dormant Table matching Page 6 */}
      <div className="card-panel">
        {loading ? (
          <div className="py-10 text-center text-[13px] text-[#6B6B6B]">Evaluating dormancy windows...</div>
        ) : visible.length === 0 ? (
          <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-8 text-center text-[13px] text-[#6B6B6B]">
            No pipelines matched this dormancy filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Pipeline</th>
                  <th>Project / Repo</th>
                  <th>Last Run</th>
                  <th>Days Inactive</th>
                  <th>Last Status</th>
                  <th>Owner</th>
                  <th>Monitoring State</th>
                  <th>Recommended Action</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item, idx) => (
                  <tr key={item.id}>
                    <td className="mono">{String(idx + 1).padStart(2, '0')}</td>
                    <td>
                      <div className="font-[550] text-[#111111]">{item.pipeline_name}</div>
                      <div className="mono text-[11px] text-[#6B6B6B]">{item.provider}</div>
                    </td>
                    <td>
                      <div className="text-[#111111]">{item.project_name}</div>
                      <div className="mono text-[11px] text-[#6B6B6B]">{item.repository_name}</div>
                    </td>
                    <td className="mono text-[11px] text-[#6B6B6B]">
                      {item.last_execution ? formatTimestamp(item.last_execution) : 'Never'}
                    </td>
                    <td className="mono font-[550]">{item.days_since_activity}</td>
                    <td>
                      <StatusBadge status={item.previous_status || 'never run'} />
                    </td>
                    <td className="mono text-[11px] text-[#6B6B6B]">{item.owner}</td>
                    <td>
                      <StatusBadge status={item.selected_for_monitoring ? 'Monitoring' : 'Not monitoring'} />
                    </td>
                    <td className="text-[12px] text-[#6B6B6B]">
                      {item.last_wake_review_at
                        ? `Reviewed ${formatTimestamp(item.last_wake_review_at)}`
                        : 'Enable monitoring and review'}
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <Link to="/pipelines" className="btn-base btn-secondary btn-sm no-underline">
                          View
                        </Link>
                        {item.last_run_id && (
                          <Link
                            to={`/pipelines/${item.last_run_id}`}
                            className="btn-base btn-secondary btn-sm no-underline"
                          >
                            View logs
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => setWakeTarget(item)}
                          className="btn-base btn-primary btn-sm"
                        >
                          Wake up
                        </button>
                        <Link to="/activity" className="btn-base btn-secondary btn-sm no-underline">
                          View History
                        </Link>
                        <button
                          type="button"
                          onClick={() => enableMonitoring(item)}
                          className="btn-base btn-secondary btn-sm"
                        >
                          {item.selected_for_monitoring ? 'Pause Monitoring' : 'Enable Monitoring'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {wakeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <div className="card-panel w-full max-w-[440px] space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="h2">Mark dormant pipeline for review</h2>
              <button type="button" onClick={() => setWakeTarget(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[13px] text-[#6B6B6B]">
              Record a review entry for <strong className="text-[#111111]">{wakeTarget.pipeline_name}</strong> ({wakeTarget.days_since_activity} days inactive). No build is executed automatically.
            </p>
            <input type="text" value={wakeNote} onChange={(e) => setWakeNote(e.target.value)} className="input-field" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setWakeTarget(null)} className="btn-base btn-secondary btn-sm">
                Cancel
              </button>
              <button type="button" disabled={wakeBusy} onClick={confirmWakeUp} className="btn-base btn-primary btn-sm">
                {wakeBusy ? 'Recording...' : 'Confirm Wake up Review'}
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
