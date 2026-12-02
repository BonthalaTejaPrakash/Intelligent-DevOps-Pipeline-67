import { useEffect, useState } from 'react';
import { Download, Eye, FileText } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatTimestamp } from '../lib/api';

interface SavedReport {
  id: string;
  title: string;
  report_type?: string;
  created_at: string;
}

const REPORT_TYPES = [
  {
    kind: 'execution',
    title: 'Pipeline execution report',
    description: 'Chronological CI/CD runs including project, branch, commit SHA, status, timestamp, and duration.',
  },
  {
    kind: 'failure',
    title: 'Failure diagnostics report',
    description: 'Failed executions filtered for root-cause investigation and compliance records.',
  },
  {
    kind: 'dormant',
    title: 'Dormant pipelines report',
    description: 'Workflows exceeding inactivity thresholds without executions.',
  },
  {
    kind: 'project_performance',
    title: 'Project performance report',
    description: 'Per-project execution totals, failure rates, and average duration metrics.',
  },
] as const;

export function ReportsPage() {
  const [reports, setReports] = useState<SavedReport[]>([]);
  const [previewKind, setPreviewKind] = useState<string>('execution');
  const [previewRows, setPreviewRows] = useState<Array<Record<string, unknown>>>([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadReports() {
    setLoading(true);
    try {
      const res = await api.get<SavedReport[] | { items: SavedReport[] }>('/api/reports');
      setReports(Array.isArray(res) ? res : res.items || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved reports');
    } finally {
      setLoading(false);
    }
  }

  async function loadPreview(kind: string) {
    setPreviewKind(kind);
    setPreviewLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ kind, format: 'json' });
      if (startDate) params.set('start', startDate);
      if (endDate) params.set('end', endDate);
      const res = await api.get<{ rows: Array<Record<string, unknown>> }>(`/api/reports/export?${params.toString()}`);
      setPreviewRows(res.rows || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview load failed');
    } finally {
      setPreviewLoading(false);
    }
  }

  useEffect(() => {
    loadReports();
    loadPreview('execution');
  }, []);

  async function downloadExport(kind: string, format: 'csv' | 'json') {
    setBusyKey(`${kind}:${format}`);
    setError(null);
    try {
      const params = new URLSearchParams({ kind, format });
      if (startDate) params.set('start', startDate);
      if (endDate) params.set('end', endDate);
      const res = await fetch(`/api/reports/export?${params.toString()}`, { credentials: 'include' });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${kind}-report.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(link.href);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report export failed');
    } finally {
      setBusyKey(null);
    }
  }

  async function createSnapshot() {
    setBusyKey('snapshot');
    setError(null);
    try {
      await api.post('/api/reports/save', {
        title: `Workspace Operational Snapshot (${new Date().toISOString().slice(0, 10)})`,
      });
      await loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save snapshot');
    } finally {
      setBusyKey(null);
    }
  }

  const columns = previewRows.length > 0 ? Object.keys(previewRows[0]) : [];

  return (
    <Layout
      eyebrow="REPORTS"
      title="Reports"
      subtitle="Preview structured pipeline execution reports directly in-page matching spreadsheet exports, or download CSV/JSON."
    >
      {/* Filters & Snapshot Action */}
      <div className="card-panel flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              Start date
            </label>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input-field w-auto" />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              End date
            </label>
            <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="input-field w-auto" />
          </div>
        </div>
        <button type="button" onClick={createSnapshot} disabled={busyKey === 'snapshot'} className="btn-base btn-primary">
          <FileText className="h-4 w-4" />
          {busyKey === 'snapshot' ? 'Saving...' : 'Save Snapshot'}
        </button>
      </div>

      {error && (
        <div className="rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
          {error}
        </div>
      )}

      {/* Report Cards */}
      <div className="grid gap-[18px] md:grid-cols-2">
        {REPORT_TYPES.map((rep) => (
          <div key={rep.kind} className="card-panel flex flex-col justify-between gap-4">
            <div>
              <h2 className="h2">{rep.title}</h2>
              <p className="mt-1.5 text-[13px] text-[#6B6B6B]">{rep.description}</p>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-[#E7E5E4] pt-3">
              <button
                type="button"
                onClick={() => loadPreview(rep.kind)}
                className={`btn-base btn-sm ${previewKind === rep.kind ? 'btn-primary' : 'btn-secondary'}`}
              >
                <Eye className="h-3.5 w-3.5" />
                Preview Table
              </button>
              <button
                type="button"
                onClick={() => downloadExport(rep.kind, 'csv')}
                disabled={busyKey === `${rep.kind}:csv`}
                className="btn-base btn-secondary btn-sm"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => downloadExport(rep.kind, 'json')}
                disabled={busyKey === `${rep.kind}:json`}
                className="btn-base btn-secondary btn-sm"
              >
                <Download className="h-3.5 w-3.5" />
                JSON
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Tabular Report Grid Preview matching Page 14 */}
      <div className="card-panel space-y-3">
        <div className="flex items-center justify-between">
          <div className="font-[550] text-[#111111]">
            Report: {REPORT_TYPES.find((r) => r.kind === previewKind)?.title}
          </div>
          <span className="status-badge tabular-nums">{previewRows.length} rows</span>
        </div>

        {previewLoading ? (
          <div className="py-8 text-center text-[13px] text-[#6B6B6B]">Generating table preview...</div>
        ) : previewRows.length === 0 ? (
          <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-center text-[13px] text-[#6B6B6B]">
            No records matched the selected report filters yet.
          </div>
        ) : (
          <div className="max-h-[440px] overflow-auto border border-[#E7E5E4]">
            <table>
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th key={col} className="border-r border-[#E7E5E4]">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previewRows.slice(0, 100).map((row, rIdx) => (
                  <tr key={rIdx}>
                    {columns.map((col) => (
                      <td key={col} className="mono border-r border-[#E7E5E4] text-[12px]">
                        {row[col] == null ? '—' : String(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Saved Reports Archive */}
      <div className="card-panel">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="h2">Saved Intelligence Snapshots</h2>
          <span className="status-badge tabular-nums">{reports.length} saved</span>
        </div>
        {loading ? (
          <div className="py-6 text-[13px] text-[#6B6B6B]">Loading snapshots...</div>
        ) : reports.length === 0 ? (
          <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-center text-[13px] text-[#6B6B6B]">
            No saved snapshots yet.
          </div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Type</th>
                <th>Created</th>
                <th>Inspect</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id}>
                  <td className="font-[550]">{r.title}</td>
                  <td>
                    <StatusBadge status={r.report_type || 'snapshot'} />
                  </td>
                  <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(r.created_at)}</td>
                  <td>
                    <a
                      href={`/api/reports/${r.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-base btn-secondary btn-sm no-underline"
                    >
                      Open JSON
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Layout>
  );
}
