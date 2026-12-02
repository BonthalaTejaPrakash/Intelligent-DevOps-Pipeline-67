import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Globe, KeyRound, Save, Trash2, Upload } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatTimestamp } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface SessionRow {
  id: string;
  user_agent: string;
  ip_address: string | null;
  created_at: string;
  last_seen_at: string;
  is_current?: boolean;
}

interface WorkspaceSettings {
  custom_domain: string | null;
  domain_verified: boolean;
  domain_verified_at: string | null;
  dormant_days: number;
  allow_email_login: boolean;
  allow_google_login: boolean;
  require_password: boolean;
}

export function SettingsPage() {
  const { user, refreshUser } = useAuth();

  const [displayName, setDisplayName] = useState(user?.full_name || '');
  const [timezone, setTimezone] = useState(user?.timezone || 'UTC');
  const [newPassword, setNewPassword] = useState('');

  const [ws, setWs] = useState<WorkspaceSettings>({
    custom_domain: null,
    domain_verified: false,
    domain_verified_at: null,
    dormant_days: 14,
    allow_email_login: true,
    allow_google_login: true,
    require_password: true,
  });
  const [domainInput, setDomainInput] = useState('');

  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [serverStatus, setServerStatus] = useState<{
    authReady?: boolean;
    supabaseConfigured?: boolean;
    googleEnabled?: boolean;
  } | null>(null);

  const [importName, setImportName] = useState('');
  const [importJson, setImportJson] = useState('[]');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const [sessRes, stRes, wsRes] = await Promise.all([
        api.get<SessionRow[]>('/api/auth/sessions'),
        api.get<{ authReady?: boolean; supabaseConfigured?: boolean; googleEnabled?: boolean }>(
          '/api/status'
        ),
        api.get<WorkspaceSettings>('/api/organizations/workspace-settings'),
      ]);
      setSessions(Array.isArray(sessRes) ? sessRes : []);
      setServerStatus(stRes);
      if (wsRes) {
        setWs(wsRes);
        setDomainInput(wsRes.custom_domain || '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings');
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.patch('/api/me/profile', {
        display_name: displayName.trim() || undefined,
        timezone: timezone.trim() || 'UTC',
      });
      await refreshUser();
      setNotice('Profile saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setBusy(false);
    }
  }

  async function updatePassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.post('/api/auth/password', { password: newPassword });
      setNewPassword('');
      setNotice('Password updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password');
    } finally {
      setBusy(false);
    }
  }

  async function saveWorkspaceSettings(verifyDomain: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.patch<WorkspaceSettings>('/api/organizations/workspace-settings', {
        custom_domain: domainInput.trim() || null,
        dormant_days: ws.dormant_days,
        allow_email_login: ws.allow_email_login,
        allow_google_login: ws.allow_google_login,
        require_password: ws.require_password,
        verify_domain: verifyDomain,
      });
      setWs(res);
      setNotice(verifyDomain ? 'Workspace settings saved & DNS check executed.' : 'Workspace settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update workspace settings');
    } finally {
      setBusy(false);
    }
  }

  async function revokeSession(id: string) {
    try {
      await api.del(`/api/auth/sessions/${id}`);
      await loadSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke session');
    }
  }

  async function runImport(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(importJson);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('Provide a non-empty JSON array of pipeline execution records.');
      }
      const res = await api.post<{ count: number }>('/api/import', {
        name: importName.trim() || 'manual-import',
        rows: parsed,
      });
      setNotice(`Imported ${res.count} telemetry execution rows.`);
      setImportName('');
      setImportJson('[]');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Telemetry import failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Layout
      eyebrow="Settings"
      title="Account, custom domain & workspace policies"
      subtitle="Manage login policies, custom domains with DNS verification, sessions, and manual telemetry imports."
    >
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

      <div className="grid gap-[18px] lg:grid-cols-2">
        {/* Profile */}
        <form onSubmit={saveProfile} className="card-panel space-y-4">
          <div>
            <div className="eyebrow">Profile</div>
            <h2 className="h2">Identity & Timezone</h2>
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              Email
            </label>
            <input type="text" disabled value={user?.email || ''} className="input-field bg-[#F7F7F5]" />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              Display Name
            </label>
            <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="input-field" />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              Timezone
            </label>
            <input type="text" value={timezone} onChange={(e) => setTimezone(e.target.value)} className="input-field" />
          </div>
          <button type="submit" disabled={busy} className="btn-base btn-primary btn-sm">
            <Save className="h-3.5 w-3.5" />
            Save Profile
          </button>
        </form>

        {/* Password & Server Status */}
        <div className="space-y-[18px]">
          <form onSubmit={updatePassword} className="card-panel space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="h2">Password Update</h2>
              <KeyRound className="h-4 w-4 text-[#6B6B6B]" />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                New Password (min 8 chars)
              </label>
              <input
                type="password"
                minLength={8}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="input-field"
              />
            </div>
            <button type="submit" disabled={busy} className="btn-base btn-secondary btn-sm">
              Update Password
            </button>
          </form>

          <div className="card-panel space-y-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6B6B6B]">
              Backend Runtime Configuration (Read-Only)
            </div>
            <div className="flex flex-wrap gap-2">
              <StatusBadge status={`PostgreSQL: ${serverStatus?.authReady ? 'Connected' : 'Disconnected'}`} />
              <StatusBadge status={`Supabase: ${serverStatus?.supabaseConfigured ? 'Configured' : 'Disabled'}`} />
              <StatusBadge status={`Google OAuth: ${serverStatus?.googleEnabled ? 'Ready' : 'Unset'}`} />
            </div>
          </div>
        </div>
      </div>

      {/* Custom Domain & Login Policies */}
      <div className="card-panel mt-[18px] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="eyebrow">Workspace Governance</div>
            <h2 className="h2">Custom Domain, Dormancy & Login Policies</h2>
          </div>
          <StatusBadge status={ws.domain_verified ? 'DNS Verified' : 'DNS Pending'} />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              Custom Workspace Domain
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={domainInput}
                onChange={(e) => setDomainInput(e.target.value)}
                placeholder="devops.company.com"
                className="input-field flex-1"
              />
              <button
                type="button"
                disabled={busy || !domainInput.trim()}
                onClick={() => saveWorkspaceSettings(true)}
                className="btn-base btn-secondary btn-sm"
              >
                <Globe className="h-3.5 w-3.5" />
                Verify DNS
              </button>
            </div>
            {ws.domain_verified_at && (
              <div className="mono mt-1 text-[11px] text-[#6B6B6B]">
                Verified at {formatTimestamp(ws.domain_verified_at)}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              Dormant Pipeline Threshold (days)
            </label>
            <input
              type="number"
              min={1}
              max={365}
              value={ws.dormant_days}
              onChange={(e) => setWs({ ...ws, dormant_days: Number(e.target.value) || 14 })}
              className="input-field w-[160px]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 border-t border-[#E7E5E4] pt-4 text-[13px]">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={ws.allow_email_login}
              onChange={(e) => setWs({ ...ws, allow_email_login: e.target.checked })}
            />
            Allow Email &amp; Password sign-in
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={ws.allow_google_login}
              onChange={(e) => setWs({ ...ws, allow_google_login: e.target.checked })}
            />
            Allow Google OAuth sign-in
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={ws.require_password}
              onChange={(e) => setWs({ ...ws, require_password: e.target.checked })}
            />
            Require password strength policy
          </label>
        </div>

        <button type="button" disabled={busy} onClick={() => saveWorkspaceSettings(false)} className="btn-base btn-primary btn-sm">
          <CheckCircle2 className="h-3.5 w-3.5" />
          Save Workspace Policies
        </button>
      </div>

      {/* Active Sessions & Manual JSON Import */}
      <div className="mt-[18px] grid gap-[18px] lg:grid-cols-2">
        <div className="card-panel space-y-4">
          <h2 className="h2">Active Browser Sessions</h2>
          {sessions.length === 0 ? (
            <p className="text-[13px] text-[#6B6B6B]">No active session metadata available.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Last Seen</th>
                  <th>Revoke</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="font-[550] max-w-[220px] truncate">{s.user_agent}</div>
                      <div className="mono text-[11px] text-[#6B6B6B]">{s.ip_address || 'Unknown IP'}</div>
                    </td>
                    <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(s.last_seen_at)}</td>
                    <td>
                      <button type="button" onClick={() => revokeSession(s.id)} className="btn-base btn-secondary btn-sm">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <form onSubmit={runImport} className="card-panel space-y-4">
          <h2 className="h2">Import Pipeline Telemetry JSON</h2>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              Project Label
            </label>
            <input
              type="text"
              required
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              placeholder="imported-ci-dataset"
              className="input-field"
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
              JSON Rows Array
            </label>
            <textarea
              rows={4}
              value={importJson}
              onChange={(e) => setImportJson(e.target.value)}
              className="input-field mono text-[11px]"
            />
          </div>
          <button type="submit" disabled={busy} className="btn-base btn-secondary btn-sm">
            <Upload className="h-3.5 w-3.5" />
            Import Records
          </button>
        </form>
      </div>
    </Layout>
  );
}
