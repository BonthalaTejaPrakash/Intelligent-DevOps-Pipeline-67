import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Clock, Trash2 } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatTimestamp } from '../lib/api';

interface CalendarEvent {
  id: string;
  project_id: string;
  title: string;
  kind: string;
  scheduled_at: string;
  project_name: string;
}

interface ReminderRow {
  id: string;
  project_id: string;
  title: string;
  preset: string;
  remind_at: string;
  channels: string[];
  repeat_interval: string;
  snoozed_until: string | null;
  completed_at: string | null;
  project_name: string;
}

interface ScheduledExec {
  id: string;
  scheduled_at: string;
  workflow_name: string;
  project_name: string;
  state: string;
}

interface ProjectOption {
  id: string;
  name: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function CalendarPage() {
  const [viewMode, setViewMode] = useState<'monthly' | 'weekly' | 'daily'>('monthly');
  const [cursorDate, setCursorDate] = useState(() => new Date());

  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [scheduled, setScheduled] = useState<ScheduledExec[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);

  const [projectId, setProjectId] = useState('');
  const [remDate, setRemDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [remTime, setRemTime] = useState('09:00');
  const [channel, setChannel] = useState('in_app');
  const [remRepeat, setRemRepeat] = useState<'none' | 'daily' | 'weekly' | 'monthly' | 'quarterly'>('none');
  const [remTitle, setRemTitle] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCalendar = useCallback(async () => {
    setError(null);
    try {
      const [cal, proj] = await Promise.all([
        api.get<{
          events: CalendarEvent[];
          reminders: ReminderRow[];
          scheduled_executions: ScheduledExec[];
        }>('/api/calendar'),
        api.get<ProjectOption[] | { items: ProjectOption[] }>('/api/projects'),
      ]);
      setEvents(cal.events || []);
      setReminders(cal.reminders || []);
      setScheduled(cal.scheduled_executions || []);
      const pItems = Array.isArray(proj) ? proj : proj.items || [];
      setProjects(pItems);
      if (!projectId && pItems[0]) setProjectId(pItems[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load calendar');
    }
  }, [projectId]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  async function saveReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!projectId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const iso = new Date(`${remDate}T${remTime}:00`).toISOString();
      await api.post('/api/reminders', {
        project_id: projectId,
        title: remTitle.trim() || 'Project review',
        preset: 'custom',
        remind_at: iso,
        channels: [channel],
        repeat_interval: remRepeat,
      });
      setRemTitle('');
      setNotice('Review reminder saved.');
      await loadCalendar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save reminder');
    } finally {
      setBusy(false);
    }
  }

  async function snoozeReminder(id: string) {
    try {
      await api.post(`/api/reminders/${id}/snooze`, { hours: 24 });
      await loadCalendar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Snooze failed');
    }
  }

  async function completeReminder(id: string) {
    try {
      await api.post(`/api/reminders/${id}/complete`, {});
      await loadCalendar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Complete failed');
    }
  }

  async function deleteEvent(id: string) {
    try {
      await api.del(`/api/calendar/${id}`);
      await loadCalendar();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  // Group events/reminders/executions by YYYY-MM-DD key
  const itemsByDay = useMemo(() => {
    const map: Record<string, Array<{ id: string; label: string; kind: string }>> = {};
    for (const r of reminders) {
      const key = String(r.remind_at).slice(0, 10);
      map[key] = map[key] || [];
      map[key].push({ id: r.id, label: `${r.project_name}: ${r.title}`, kind: r.completed_at ? 'Done' : 'Reminder' });
    }
    for (const ev of events) {
      const key = String(ev.scheduled_at).slice(0, 10);
      map[key] = map[key] || [];
      map[key].push({ id: ev.id, label: ev.title, kind: ev.kind });
    }
    for (const sc of scheduled) {
      const key = String(sc.scheduled_at).slice(0, 10);
      map[key] = map[key] || [];
      map[key].push({ id: sc.id, label: sc.workflow_name, kind: sc.state });
    }
    return map;
  }, [reminders, events, scheduled]);

  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();
  const monthLabel = cursorDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: Array<{ day: number | null; iso: string | null }> = [];
  for (let i = 0; i < firstWeekday; i++) cells.push({ day: null, iso: null });
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push({ day: d, iso });
  }

  return (
    <Layout
      eyebrow="CALENDAR AND REMINDERS"
      title="Reviews, on time."
      subtitle="Opening a notification does not count as reviewing a project. Mark reviewed only after an actual review."
    >
      <div className="flex justify-end gap-2">
        {(['monthly', 'weekly', 'daily'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setViewMode(m)}
            className={`btn-base btn-sm ${viewMode === m ? 'btn-primary' : 'btn-secondary'}`}
          >
            {m.charAt(0).toUpperCase() + m.slice(1)}
          </button>
        ))}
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

      <div className="grid gap-[18px] lg:grid-cols-[1.5fr_1fr]">
        {/* Left Month / Week / Day Calendar Grid matching Page 17 */}
        <div className="card-panel space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setCursorDate(new Date(year, month - 1, 1))}
              className="btn-base btn-secondary btn-sm"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="text-[16px] font-[550] text-[#111111]">
              {monthLabel} : {viewMode.charAt(0).toUpperCase() + viewMode.slice(1)}
            </div>
            <button
              type="button"
              onClick={() => setCursorDate(new Date(year, month + 1, 1))}
              className="btn-base btn-secondary btn-sm"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {viewMode === 'monthly' ? (
            <div>
              <div className="grid grid-cols-7 gap-2 pb-2 text-center text-[11px] font-medium text-[#6B6B6B]">
                {WEEKDAYS.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-2">
                {cells.map((c, idx) => {
                  if (!c.day || !c.iso) return <div key={idx} className="min-h-[68px]" />;
                  const list = itemsByDay[c.iso] || [];
                  return (
                    <button
                      key={c.iso}
                      type="button"
                      onClick={() => setRemDate(c.iso!)}
                      className={`min-h-[68px] rounded-[10px] border p-2 text-left flex flex-col justify-between ${
                        remDate === c.iso ? 'border-[#111111] bg-[#F7F7F5]' : 'border-[#E7E5E4] bg-[#FFFFFF]'
                      }`}
                    >
                      <span className="mono text-[11px] font-[550] text-[#111111]">{c.day}</span>
                      {list.length > 0 && (
                        <span className="truncate rounded-[4px] bg-[#111111] px-1.5 py-0.5 text-[9px] font-medium text-[#FFFFFF]">
                          {list.length} item{list.length > 1 ? 's' : ''}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {Object.entries(itemsByDay).length === 0 ? (
                <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-[13px] text-[#6B6B6B]">
                  No events or reminders scheduled yet.
                </div>
              ) : (
                Object.entries(itemsByDay)
                  .sort()
                  .filter(([d]) => (viewMode === 'daily' ? d === remDate : true))
                  .map(([d, list]) => (
                    <div key={d} className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3">
                      <div className="mono text-[11px] font-semibold text-[#111111]">{d}</div>
                      <ul className="mt-1 space-y-1 text-[12px] text-[#6B6B6B]">
                        {list.map((it) => (
                          <li key={it.id}>
                            [{it.kind}] {it.label}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))
              )}
            </div>
          )}

          <div className="text-[11px] text-[#6B6B6B]">
            Deduplication: one reminder event per project plus timestamp window.
          </div>
        </div>

        {/* Right Schedule a Review Reminder Panel matching Page 17 */}
        <div className="card-panel space-y-4">
          <h2 className="h2">Schedule a review reminder</h2>
          <form onSubmit={saveReminder} className="space-y-3">
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="input-field">
              {projects.length === 0 && <option value="">Select project</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input type="date" required value={remDate} onChange={(e) => setRemDate(e.target.value)} className="input-field" />
            <input type="time" required value={remTime} onChange={(e) => setRemTime(e.target.value)} className="input-field" />
            <select value={channel} onChange={(e) => setChannel(e.target.value)} className="input-field">
              <option value="in_app">In-app</option>
              <option value="gmail">Gmail</option>
              <option value="telegram">Telegram</option>
            </select>
            <select value={remRepeat} onChange={(e) => setRemRepeat(e.target.value as typeof remRepeat)} className="input-field">
              <option value="none">None</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
            </select>
            <textarea
              rows={2}
              value={remTitle}
              onChange={(e) => setRemTitle(e.target.value)}
              placeholder="Note / review checklist"
              className="input-field"
            />
            <button type="submit" disabled={busy || !projectId} className="btn-base btn-primary w-full">
              Save reminder
            </button>
          </form>

          <div className="border-t border-[#E7E5E4] pt-4 space-y-2">
            {reminders.length === 0 && events.length === 0 ? (
              <div className="text-[12px] text-[#6B6B6B]">No reminders yet.</div>
            ) : (
              reminders.map((r) => (
                <div key={r.id} className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3 text-[12px] space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-[550] text-[#111111]">{r.title}</span>
                    <StatusBadge status={r.completed_at ? 'done' : r.repeat_interval} />
                  </div>
                  <div className="mono text-[11px] text-[#6B6B6B]">
                    {r.project_name} · {formatTimestamp(r.remind_at)}
                  </div>
                  {!r.completed_at && (
                    <div className="flex gap-1.5 pt-1">
                      <button type="button" onClick={() => snoozeReminder(r.id)} className="btn-base btn-secondary btn-sm">
                        <Clock className="h-3 w-3" /> 24h
                      </button>
                      <button type="button" onClick={() => completeReminder(r.id)} className="btn-base btn-primary btn-sm">
                        <Check className="h-3 w-3" /> Done
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
            {events.map((ev) => (
              <div key={ev.id} className="flex items-center justify-between rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-2.5 text-[12px]">
                <div>
                  <div className="font-[550]">{ev.title}</div>
                  <div className="mono text-[10px] text-[#6B6B6B]">{formatTimestamp(ev.scheduled_at)}</div>
                </div>
                <button type="button" onClick={() => deleteEvent(ev.id)} className="btn-base btn-secondary btn-sm">
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Layout>
  );
}
