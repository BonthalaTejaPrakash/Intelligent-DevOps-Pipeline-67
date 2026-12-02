import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatPct, formatTimestamp } from '../lib/api';

interface ProjectRow {
  id: string;
  name: string;
  provider: string;
  external_id: string;
  repository_url: string | null;
  description: string | null;
  branch: string | null;
  status: 'Active' | 'Paused' | 'Rollback Required' | 'Archived';
  priority: 'Critical' | 'High' | 'Medium' | 'Low';
  pinned: boolean;
  monitored: boolean;
  position: number;
  last_run_at: string | null;
  reviewed_at: string | null;
  next_review_at: string | null;
  total_runs: number;
  successful_runs: number;
  failed_runs: number;
  success_rate: number | null;
}

export function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRepo, setNewRepo] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<ProjectRow['priority']>('Medium');
  const [newPinned, setNewPinned] = useState(false);

  const [reminderProject, setReminderProject] = useState<ProjectRow | null>(null);
  const [remTitle, setRemTitle] = useState('');
  const [remPreset, setRemPreset] = useState<'3_months' | '6_months' | 'custom'>('3_months');
  const [remAt, setRemAt] = useState('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<ProjectRow[] | { items: ProjectRow[] }>('/api/projects');
      const list = Array.isArray(res) ? res : res.items || [];
      setProjects(list);
      if (list[0]) setSelectedId((prev) => prev || list[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load projects');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/projects', {
        name: newName.trim(),
        repository: newRepo.trim(),
        description: newDesc.trim() || undefined,
        priority: newPriority,
        status: 'Active',
        pinned: newPinned,
      });
      setAddOpen(false);
      setNewName('');
      setNewRepo('');
      setNewDesc('');
      setNotice('Project created.');
      await loadProjects();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setBusy(false);
    }
  }

  async function patchProject(id: string, patch: Partial<ProjectRow>) {
    setError(null);
    try {
      await api.patch(`/api/projects/${id}`, patch);
      setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Project update failed');
    }
  }

  async function moveProject(id: string, direction: -1 | 1) {
    const idx = projects.findIndex((p) => p.id === id);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= projects.length) return;
    const next = [...projects];
    const [item] = next.splice(idx, 1);
    next.splice(targetIdx, 0, item);
    setProjects(next);
    try {
      await api.post('/api/projects/order', { ids: next.map((p) => p.id) });
      setNotice('Updated project order.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to persist project order');
    }
  }

  async function submitReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!reminderProject) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/reminders', {
        project_id: reminderProject.id,
        title: remTitle.trim() || `Review ${reminderProject.name}`,
        preset: remPreset,
        remind_at: remPreset === 'custom' && remAt ? new Date(remAt).toISOString() : undefined,
        channels: ['in_app'],
        repeat_interval: 'none',
      });
      setReminderProject(null);
      setNotice('Reminder saved to Calendar.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule reminder');
    } finally {
      setBusy(false);
    }
  }

  const spotlight = projects.find((p) => p.id === selectedId) || projects[0] || null;

  return (
    <Layout
      eyebrow="MAIN PROJECTS"
      title="Important projects"
      subtitle="Use Move up / down or drag priority controls. Order and priority are saved to PostgreSQL."
    >
      <div className="flex justify-end">
        <button type="button" onClick={() => setAddOpen(true)} className="btn-base btn-primary btn-sm">
          <Plus className="h-3.5 w-3.5" />
          New project
        </button>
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

      {/* Projects Numbered List matching Page 13 */}
      <div className="card-panel space-y-4">
        <div>
          <h2 className="h2">Projects numbered list</h2>
          <p className="text-[12px] text-[#6B6B6B]">All projects synced from connectors or added manually.</p>
        </div>

        {loading ? (
          <div className="py-10 text-center text-[13px] text-[#6B6B6B]">Loading workspace projects...</div>
        ) : projects.length === 0 ? (
          <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-8 text-center text-[13px] text-[#6B6B6B]">
            No projects yet. Click + New project or import repositories in Integrations.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table>
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Project Name</th>
                  <th>Success Rate</th>
                  <th>Failed Runs</th>
                  <th>Status</th>
                  <th>Successful Runs</th>
                  <th>Last Execution</th>
                  <th>Last Review</th>
                  <th>Priority</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p, idx) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedId(p.id)}
                    className={spotlight?.id === p.id ? 'bg-[#FAFAF8]' : ''}
                  >
                    <td className="mono font-[550]">{String(idx + 1).padStart(2, '0')}</td>
                    <td className="font-[550]">
                      <div>{p.name}</div>
                      <div className="mono text-[11px] text-[#6B6B6B]">{p.provider}</div>
                    </td>
                    <td className="mono">{formatPct(p.success_rate)}</td>
                    <td className="mono">{p.failed_runs}</td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="mono">{p.successful_runs}</td>
                    <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(p.last_run_at)}</td>
                    <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(p.reviewed_at)}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <select
                        value={p.priority}
                        onChange={(e) => patchProject(p.id, { priority: e.target.value as ProjectRow['priority'] })}
                        className="input-field w-auto py-1.5 text-[12px]"
                      >
                        <option value="Critical">Critical</option>
                        <option value="High">High</option>
                        <option value="Medium">Medium</option>
                        <option value="Low">Low</option>
                      </select>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap gap-1.5">
                        <Link
                          to={`/pipelines?search=${encodeURIComponent(p.name)}`}
                          className="btn-base btn-secondary btn-sm no-underline"
                        >
                          Open
                        </Link>
                        <button
                          type="button"
                          onClick={() => patchProject(p.id, { pinned: !p.pinned })}
                          className="btn-base btn-secondary btn-sm"
                        >
                          {p.pinned ? 'Unpin' : 'Pin'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReminderProject(p);
                            setRemTitle(`Review ${p.name}`);
                          }}
                          className="btn-base btn-secondary btn-sm"
                        >
                          Add reminder
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patchProject(p.id, { status: p.status === 'Archived' ? 'Active' : 'Archived' })
                          }
                          className="btn-base btn-secondary btn-sm"
                        >
                          {p.status === 'Archived' ? 'Restore' : 'Archive'}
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

      {/* Bottom Selected Project Card + Move Up/Down matching Page 13 */}
      {spotlight && (
        <div className="card-panel flex flex-wrap items-center justify-between gap-4 bg-[#FAFAF8]">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14px] font-[550] text-[#111111]">{spotlight.name}</span>
              {spotlight.pinned && <StatusBadge status="Pinned" />}
              <StatusBadge status={spotlight.status} />
              <StatusBadge status={spotlight.priority} />
            </div>
            {spotlight.description && <div className="text-[12px] text-[#6B6B6B]">{spotlight.description}</div>}
            <div className="mono text-[11px] text-[#6B6B6B]">
              Provider: {spotlight.provider} | Runs: {spotlight.total_runs} | Success: {formatPct(spotlight.success_rate)} |
              Next review: {formatTimestamp(spotlight.next_review_at)}
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => moveProject(spotlight.id, -1)} className="btn-base btn-secondary btn-sm">
              <ArrowUp className="h-3.5 w-3.5" />
              Move up
            </button>
            <button type="button" onClick={() => moveProject(spotlight.id, 1)} className="btn-base btn-secondary btn-sm">
              <ArrowDown className="h-3.5 w-3.5" />
              Move down
            </button>
          </div>
        </div>
      )}

      {/* New Project Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <form onSubmit={createProject} className="card-panel w-full max-w-[460px] space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="h2">New project</h2>
              <button type="button" onClick={() => setAddOpen(false)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Project Name
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="checkout-service"
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Repository
              </label>
              <input
                type="text"
                required
                value={newRepo}
                onChange={(e) => setNewRepo(e.target.value)}
                placeholder="org/checkout-service"
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Description
              </label>
              <textarea rows={2} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className="input-field" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as ProjectRow['priority'])}
                className="input-field"
              >
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={newPinned} onChange={(e) => setNewPinned(e.target.checked)} />
                Pin project
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="btn-base btn-secondary btn-sm">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn-base btn-primary btn-sm">
                Create project
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reminder Modal */}
      {reminderProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <form onSubmit={submitReminder} className="card-panel w-full max-w-[440px] space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="h2">Add review reminder</h2>
              <button type="button" onClick={() => setReminderProject(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input type="text" value={remTitle} onChange={(e) => setRemTitle(e.target.value)} className="input-field" />
            <select
              value={remPreset}
              onChange={(e) => setRemPreset(e.target.value as '3_months' | '6_months' | 'custom')}
              className="input-field"
            >
              <option value="3_months">In 3 months</option>
              <option value="6_months">In 6 months</option>
              <option value="custom">Custom timestamp</option>
            </select>
            {remPreset === 'custom' && (
              <input type="datetime-local" required value={remAt} onChange={(e) => setRemAt(e.target.value)} className="input-field" />
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReminderProject(null)} className="btn-base btn-secondary btn-sm">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn-base btn-primary btn-sm">
                Save reminder
              </button>
            </div>
          </form>
        </div>
      )}
    </Layout>
  );
}
