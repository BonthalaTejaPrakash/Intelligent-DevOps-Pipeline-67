import { useCallback, useEffect, useState } from 'react';
import { Bell, Check, Clock, Save, Send, Trash2 } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatTimestamp } from '../lib/api';

interface NotificationEvent {
  id: string;
  kind: string;
  severity: string;
  title: string;
  detail: string | null;
  created_at: string;
  read_at: string | null;
  snoozed_until: string | null;
}

interface NotificationPrefs {
  event_channels: Record<string, string[]>;
  min_severity: 'info' | 'warning' | 'critical';
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  timezone: string;
  frequency: 'immediate' | 'hourly_digest' | 'daily_digest';
  max_retries: number;
}

interface DeliveryRow {
  id: string;
  channel: string;
  state: string;
  tries: number;
  last_error: string | null;
  delivered_at: string | null;
  available_at: string | null;
  title: string;
  severity: string;
}

const CHANNELS = ['in_app', 'gmail', 'telegram'];

export function NotificationsPage() {
  const [tab, setTab] = useState<'feed' | 'preferences' | 'deliveries'>('feed');
  const [events, setEvents] = useState<NotificationEvent[]>([]);
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    event_channels: { pipeline_failed: ['in_app'], pipeline_succeeded: ['in_app'], reminder: ['in_app'] },
    min_severity: 'info',
    quiet_hours_start: null,
    quiet_hours_end: null,
    timezone: 'UTC',
    frequency: 'immediate',
    max_retries: 3,
  });
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [evRes, prefRes, delRes] = await Promise.all([
        api.get<NotificationEvent[]>('/api/notifications'),
        api.get<NotificationPrefs>('/api/notifications/preferences'),
        api.get<DeliveryRow[]>('/api/notifications/deliveries'),
      ]);
      setEvents(Array.isArray(evRes) ? evRes : []);
      if (prefRes) setPrefs(prefRes);
      setDeliveries(Array.isArray(delRes) ? delRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function actOnEvent(id: string, action: 'read' | 'snooze' | 'dismiss') {
    try {
      await api.post(`/api/notifications/${id}/${action}`, action === 'snooze' ? { hours: 4 } : {});
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  function toggleChannel(eventType: string, channel: string) {
    setPrefs((prev) => {
      const current = prev.event_channels[eventType] || [];
      const nextList = current.includes(channel) ? current.filter((c) => c !== channel) : [...current, channel];
      return { ...prev, event_channels: { ...prev.event_channels, [eventType]: nextList } };
    });
  }

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.post('/api/notifications/preferences', prefs);
      setNotice('Notification preferences updated.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save preferences');
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.post('/api/notifications/test', {});
      setNotice('Test notification queued across enabled channels.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test dispatch failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Layout
      eyebrow="Notifications"
      title="Alerts, routing rules & delivery audit"
      subtitle="Route pipeline failures and reminders to In-App, Gmail, or Telegram with quiet-hours enforcement."
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5E4] pb-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setTab('feed')} className="fph__tab" aria-selected={tab === 'feed'}>
            <span className="fph__tab-number">01</span>
            <span>Alerts ({events.length})</span>
          </button>
          <button type="button" onClick={() => setTab('preferences')} className="fph__tab" aria-selected={tab === 'preferences'}>
            <span className="fph__tab-number">02</span>
            <span>Routing Preferences</span>
          </button>
          <button type="button" onClick={() => setTab('deliveries')} className="fph__tab" aria-selected={tab === 'deliveries'}>
            <span className="fph__tab-number">03</span>
            <span>Delivery Log ({deliveries.length})</span>
          </button>
        </div>

        <button type="button" disabled={busy} onClick={sendTest} className="btn-base btn-secondary btn-sm">
          <Send className="h-3.5 w-3.5" />
          Send Test Alert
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

      {tab === 'feed' && (
        <div className="card-panel space-y-3">
          {loading ? (
            <div className="py-10 text-center text-[13px] text-[#6B6B6B]">Loading alerts...</div>
          ) : events.length === 0 ? (
            <div className="py-12 text-center">
              <Bell className="mx-auto h-6 w-6 text-[#6B6B6B]" />
              <div className="mt-2 text-[14px] font-[550]">No active notifications</div>
              <p className="text-[12px] text-[#6B6B6B]">Workspace alerts appear here when runs fail or reminders trigger.</p>
            </div>
          ) : (
            events.map((ev) => (
              <div
                key={ev.id}
                className={`flex flex-wrap items-start justify-between gap-3 rounded-[11px] border p-4 ${
                  ev.read_at ? 'border-[#E7E5E4] bg-[#FFFFFF]' : 'border-[#111111] bg-[#FAFAF8]'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={ev.severity} />
                    <span className="text-[14px] font-[550] text-[#111111]">{ev.title}</span>
                  </div>
                  {ev.detail && <p className="text-[13px] text-[#6B6B6B]">{ev.detail}</p>}
                  <div className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(ev.created_at)}</div>
                </div>
                <div className="flex gap-2">
                  {!ev.read_at && (
                    <button type="button" onClick={() => actOnEvent(ev.id, 'read')} className="btn-base btn-secondary btn-sm">
                      <Check className="h-3.5 w-3.5" />
                      Read
                    </button>
                  )}
                  <button type="button" onClick={() => actOnEvent(ev.id, 'snooze')} className="btn-base btn-secondary btn-sm">
                    <Clock className="h-3.5 w-3.5" />
                    4h
                  </button>
                  <button type="button" onClick={() => actOnEvent(ev.id, 'dismiss')} className="btn-base btn-secondary btn-sm">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'preferences' && (
        <form onSubmit={savePreferences} className="card-panel space-y-6">
          <div>
            <div className="eyebrow">Event Channels</div>
            <h2 className="h2">Delivery Matrix</h2>
            <div className="mt-4 space-y-3">
              {Object.keys(prefs.event_channels).map((evKey) => (
                <div
                  key={evKey}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] px-4 py-3"
                >
                  <span className="mono text-[12px] font-[550] text-[#111111]">{evKey}</span>
                  <div className="flex flex-wrap gap-4">
                    {CHANNELS.map((ch) => (
                      <label key={ch} className="flex items-center gap-2 text-[12px] text-[#111111]">
                        <input
                          type="checkbox"
                          checked={(prefs.event_channels[evKey] || []).includes(ch)}
                          onChange={() => toggleChannel(evKey, ch)}
                        />
                        <span>{ch}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 border-t border-[#E7E5E4] pt-5">
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Minimum Severity
              </label>
              <select
                value={prefs.min_severity}
                onChange={(e) => setPrefs({ ...prefs, min_severity: e.target.value as NotificationPrefs['min_severity'] })}
                className="input-field"
              >
                <option value="info">info</option>
                <option value="warning">warning</option>
                <option value="critical">critical</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Digest Frequency
              </label>
              <select
                value={prefs.frequency}
                onChange={(e) => setPrefs({ ...prefs, frequency: e.target.value as NotificationPrefs['frequency'] })}
                className="input-field"
              >
                <option value="immediate">Immediate</option>
                <option value="hourly_digest">Hourly digest</option>
                <option value="daily_digest">Daily digest</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Timezone (IANA)
              </label>
              <input
                type="text"
                value={prefs.timezone}
                onChange={(e) => setPrefs({ ...prefs, timezone: e.target.value })}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Quiet Hours Start
              </label>
              <input
                type="time"
                value={prefs.quiet_hours_start || ''}
                onChange={(e) => setPrefs({ ...prefs, quiet_hours_start: e.target.value || null })}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Quiet Hours End
              </label>
              <input
                type="time"
                value={prefs.quiet_hours_end || ''}
                onChange={(e) => setPrefs({ ...prefs, quiet_hours_end: e.target.value || null })}
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Max Retries
              </label>
              <input
                type="number"
                min={1}
                max={10}
                value={prefs.max_retries}
                onChange={(e) => setPrefs({ ...prefs, max_retries: Number(e.target.value) || 3 })}
                className="input-field"
              />
            </div>
          </div>

          <button type="submit" disabled={busy} className="btn-base btn-primary">
            <Save className="h-4 w-4" />
            Save Preferences
          </button>
        </form>
      )}

      {tab === 'deliveries' && (
        <div className="card-panel">
          <h2 className="h2 mb-4">Outbound Channel Delivery Queue</h2>
          {deliveries.length === 0 ? (
            <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-8 text-center text-[13px] text-[#6B6B6B]">
              No outbound email or Telegram deliveries queued yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table>
                <thead>
                  <tr>
                    <th>Alert</th>
                    <th>Channel</th>
                    <th>State</th>
                    <th>Tries</th>
                    <th>Delivered</th>
                    <th>Last Error</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((d) => (
                    <tr key={d.id}>
                      <td className="font-[550]">{d.title}</td>
                      <td className="mono">{d.channel}</td>
                      <td>
                        <StatusBadge status={d.state} />
                      </td>
                      <td className="mono">{d.tries}</td>
                      <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(d.delivered_at)}</td>
                      <td className="text-[12px] text-[#6B6B6B]">{d.last_error || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Layout>
  );
}
