import { useCallback, useEffect, useState } from 'react';
import { Building2, Shield, Trash2 } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatTimestamp } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface OrgItem {
  id: string;
  name: string;
  role: string;
  is_active?: boolean;
}

interface MemberRow {
  user_id: string;
  email: string;
  full_name: string | null;
  role: string;
  joined_at: string;
}

interface AuditLogRow {
  id: string;
  action: string;
  target: string | null;
  result: string;
  created_at: string;
  actor_email: string | null;
}

export function OrganizationPage() {
  const { user, refreshUser } = useAuth();
  const [orgs, setOrgs] = useState<OrgItem[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);

  const [newOrgName, setNewOrgName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('developer');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [oRes, mRes, aRes] = await Promise.all([
        api.get<OrgItem[]>('/api/organizations'),
        api.get<{ members: MemberRow[] }>('/api/organizations/members'),
        api.get<AuditLogRow[]>('/api/organizations/audit-logs'),
      ]);
      setOrgs(Array.isArray(oRes) ? oRes : []);
      setMembers(mRes?.members || []);
      setLogs(Array.isArray(aRes) ? aRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load organization setup');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function createOrg(e: React.FormEvent) {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/organizations', { name: newOrgName.trim() });
      setNewOrgName('');
      await refreshUser();
      await loadAll();
      setNotice('Organization created.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create organization');
    } finally {
      setBusy(false);
    }
  }

  async function switchOrg(orgId: string) {
    if (!orgId || orgId === user?.organization_id) return;
    setError(null);
    try {
      await api.post('/api/organizations/switch', { organization_id: orgId });
      await refreshUser();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Switch failed');
    }
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/organizations/members', { email: inviteEmail.trim(), role: inviteRole });
      setInviteEmail('');
      setNotice('Member invited / added to workspace.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add member');
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(userId: string, role: string) {
    try {
      await api.patch(`/api/organizations/members/${userId}`, { role });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Role update failed');
    }
  }

  async function removeMember(userId: string) {
    try {
      await api.del(`/api/organizations/members/${userId}`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Remove failed');
    }
  }

  return (
    <Layout
      eyebrow="AUTHENTICATION AND ACCESS"
      title="Authentication and Access"
      subtitle={`Signed in as ${user?.email || '—'}. Role: ${user?.role || '—'}.`}
    >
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

      {/* Organization Setup Card matching Page 18 */}
      <div className="card-panel space-y-5">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#111111]" />
            <h2 className="h2">Organization Setup</h2>
          </div>
          <p className="mt-1 text-[12px] text-[#6B6B6B]">
            Your role controls which actions are enabled. Viewer is read only.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] text-[#6B6B6B]">Your role in this workspace</label>
            <input type="text" disabled value={user?.role || 'developer'} className="input-field bg-[#F7F7F5] capitalize" />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-[#6B6B6B]">Current organization</label>
            <select
              value={user?.organization_id || ''}
              onChange={(e) => void switchOrg(e.target.value)}
              className="input-field"
            >
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.role})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <form onSubmit={createOrg} className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-4 space-y-2.5">
            <div className="text-[12px] font-[550] text-[#111111]">Organization name</div>
            <div className="flex gap-2">
              <input
                type="text"
                required
                minLength={2}
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="Example: Acme Engineering"
                className="input-field flex-1"
              />
              <button type="submit" disabled={busy} className="btn-base btn-primary btn-sm">
                Create Organization
              </button>
            </div>
          </form>

          <form onSubmit={addMember} className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-4 space-y-2.5">
            <div className="text-[12px] font-[550] text-[#111111]">Invite member</div>
            <div className="flex flex-wrap gap-2">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="member@company.com"
                className="input-field flex-1 min-w-[160px]"
              />
              <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="input-field w-auto">
                <option value="viewer">Viewer</option>
                <option value="developer">Developer</option>
                <option value="administrator">Administrator</option>
                <option value="owner">Owner</option>
              </select>
              <button type="submit" disabled={busy} className="btn-base btn-primary btn-sm">
                Send Invite
              </button>
            </div>
          </form>
        </div>

        {members.length > 0 && (
          <div className="overflow-x-auto border-t border-[#E7E5E4] pt-4">
            <table>
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Role</th>
                  <th>Joined</th>
                  <th>Remove</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.user_id}>
                    <td>
                      <div className="font-[550]">{m.full_name || m.email}</div>
                      <div className="text-[11px] text-[#6B6B6B]">{m.email}</div>
                    </td>
                    <td>
                      <select
                        value={m.role}
                        onChange={(e) => changeRole(m.user_id, e.target.value)}
                        className="input-field w-auto py-1 text-[12px]"
                      >
                        <option value="viewer">viewer</option>
                        <option value="developer">developer</option>
                        <option value="administrator">administrator</option>
                        <option value="owner">owner</option>
                      </select>
                    </td>
                    <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(m.joined_at)}</td>
                    <td>
                      <button type="button" onClick={() => removeMember(m.user_id)} className="btn-base btn-secondary btn-sm">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Audit Log Card matching Page 18 */}
      <div className="card-panel space-y-3">
        <div>
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#111111]" />
            <h2 className="h2">Audit Log</h2>
          </div>
          <p className="mt-1 text-[12px] text-[#6B6B6B]">
            Sensitive actions recorded: login, org create, invite, connect, disconnect, sync, dispatch, reminder create,
            notification change, domain change.
          </p>
        </div>

        {logs.length === 0 ? (
          <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-center text-[13px] text-[#6B6B6B]">
            No audit log entries recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[420px]">
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>User</th>
                  <th>Action</th>
                  <th>Resource</th>
                  <th>Org</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(l.created_at)}</td>
                    <td className="text-[12px]">{l.actor_email || 'system'}</td>
                    <td className="mono font-[550]">{l.action}</td>
                    <td className="text-[12px] text-[#6B6B6B]">{l.target || '—'}</td>
                    <td className="text-[12px] text-[#6B6B6B]">{user?.organization_name || '—'}</td>
                    <td>
                      <StatusBadge status={l.result} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Layout>
  );
}
