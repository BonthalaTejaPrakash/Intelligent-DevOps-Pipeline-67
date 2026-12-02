import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { Layout } from '../components/Layout';
import { api, formatTimestamp } from '../lib/api';

interface ConnectorSpec {
  id: string;
  name: string;
  category: string;
  mode: 'oauth' | 'derived_github' | 'guided';
  configured: boolean;
  connected: boolean;
  account_label: string | null;
  status: string;
  verified_at: string | null;
  last_sync_at: string | null;
  imported_count: number;
  description: string;
}

interface RepoCandidate {
  external_id: string;
  name: string;
  description?: string;
  branch?: string;
  repository_url?: string;
}

const SHORT_CODES: Record<string, string> = {
  github: 'GH',
  github_actions: 'GA',
  gitlab: 'GL',
  bitbucket: 'BB',
  jenkins: 'J',
  circleci: 'C',
  azure: 'AZ',
  redis: 'RD',
  docker: 'DK',
  kubernetes: 'K8',
};

const AUTH_LABELS: Record<string, string> = {
  github: 'GitHub App / OAuth',
  github_actions: 'Via GitHub',
  gitlab: 'GitLab OAuth / Token',
  bitbucket: 'Atlassian OAuth',
  jenkins: 'URL + API token',
  circleci: 'OAuth / Token',
  azure: 'Microsoft Entra OAuth',
  redis: 'TLS / Password / REST',
  docker: 'Registry V2 Token',
  kubernetes: 'Cluster API Bearer Token',
};

const REQUIRED_SCOPES: Record<string, string> = {
  github: 'repo, read:org, workflow',
  github_actions: 'workflow, actions:read',
  gitlab: 'read_api, read_repository',
  bitbucket: 'repository, pipeline:read',
  jenkins: 'Job/Build, Read, View',
  circleci: 'All / Read project',
};

export function ConnectorsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [connectors, setConnectors] = useState<ConnectorSpec[]>([]);
  const [filterTab, setFilterTab] = useState<'all' | 'scm' | 'cicd' | 'containers' | 'cloud'>('all');

  const [guidedTarget, setGuidedTarget] = useState<ConnectorSpec | null>(null);
  const [gUrl, setGUrl] = useState('');
  const [gNamespace, setGNamespace] = useState('');
  const [gUser, setGUser] = useState('');
  const [gToken, setGToken] = useState('');

  const [repoModal, setRepoModal] = useState<{ provider: string; name: string } | null>(null);
  const [repos, setRepos] = useState<RepoCandidate[]>([]);
  const [selectedRepos, setSelectedRepos] = useState<Set<string>>(new Set());
  const [repoLoading, setRepoLoading] = useState(false);

  const [detailsModal, setDetailsModal] = useState<{ provider: string; data: Record<string, unknown> } | null>(null);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testedMessages, setTestedMessages] = useState<Record<string, string>>({});
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const cRes = await api.get<ConnectorSpec[]>('/api/connectors');
      setConnectors(Array.isArray(cRes) ? cRes : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load connectors');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    const connected = searchParams.get('connected');
    const oauthErr = searchParams.get('oauth_error');
    if (connected) {
      setNotice(`Connected ${connected} via OAuth.`);
      setSearchParams({}, { replace: true });
    } else if (oauthErr) {
      setError(oauthErr);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  async function startOAuth(providerId: string) {
    setError(null);
    try {
      const res = await api.post<{ url: string }>(`/api/connect/${providerId}/start`, {});
      if (res.url) window.location.href = res.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start OAuth flow');
    }
  }

  async function submitGuided(e: React.FormEvent) {
    e.preventDefault();
    if (!guidedTarget) return;
    setError(null);
    try {
      const res = await api.post<{ ok: boolean; account_label: string }>(
        `/api/connect/${guidedTarget.id}/validate`,
        {
          url: gUrl.trim() || undefined,
          namespace: gNamespace.trim() || undefined,
          username: gUser.trim() || undefined,
          token: gToken.trim(),
        }
      );
      setNotice(`Connected ${guidedTarget.name} (${res.account_label}).`);
      setGuidedTarget(null);
      setGToken('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed');
    }
  }

  async function testConnection(c: ConnectorSpec) {
    setTestingId(c.id);
    setError(null);
    try {
      const res = await api.post<{ ok: boolean; detail: string }>(`/api/connect/${c.id}/test`, {});
      setTestedMessages((prev) => ({ ...prev, [c.id]: res.detail }));
      setNotice(`${c.name}: ${res.detail}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection test failed';
      setTestedMessages((prev) => ({ ...prev, [c.id]: msg }));
      setError(msg);
    } finally {
      setTestingId(null);
    }
  }

  async function syncNow(c: ConnectorSpec) {
    setSyncingId(c.id);
    setError(null);
    try {
      await api.post(`/api/connect/${c.id}/sync-now`, {});
      setNotice(`Queued background sync for ${c.name}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync trigger failed');
    } finally {
      setSyncingId(null);
    }
  }

  async function openManageRepos(c: ConnectorSpec) {
    if (c.id === 'github' || c.id === 'github_actions' || c.id === 'gitlab' || c.id === 'jenkins' || c.id === 'bitbucket' || c.id === 'azure') {
      setRepoModal({ provider: c.id, name: c.name });
      setRepoLoading(true);
      setRepos([]);
      setSelectedRepos(new Set());
      try {
        const res = await api.get<RepoCandidate[]>(`/api/connect/${c.id}/repos?page=1`);
        setRepos(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to fetch repositories');
      } finally {
        setRepoLoading(false);
      }
    } else {
      const data = await api.get<Record<string, unknown>>(`/api/connect/${c.id}/details`);
      setDetailsModal({ provider: c.name, data });
    }
  }

  async function importSelectedRepos(importAll: boolean) {
    if (!repoModal) return;
    try {
      const res = await api.post<{ queued: number; imported: number }>(`/api/connect/${repoModal.provider}/sync`, {
        ids: Array.from(selectedRepos),
        page: 1,
        import_all: importAll,
      });
      setRepoModal(null);
      setNotice(`Imported ${res.imported} repositories and queued ${res.queued} sync jobs.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Repository import failed');
    }
  }

  async function disconnect(c: ConnectorSpec) {
    try {
      await api.post(`/api/connect/${c.id}/disconnect`, {});
      setNotice(`Disconnected ${c.name}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Disconnect failed');
    }
  }

  const visible = connectors.filter((c) => {
    if (filterTab === 'scm') return c.category === 'scm';
    if (filterTab === 'cicd') return c.category === 'cicd';
    if (filterTab === 'containers') return c.id === 'docker' || c.id === 'kubernetes';
    if (filterTab === 'cloud') return c.category === 'infrastructure';
    return true;
  });

  const connectedTotal = connectors.filter((c) => c.connected).length;
  const lastSync = connectors.map((c) => c.last_sync_at).filter(Boolean).sort().reverse()[0] || null;

  return (
    <Layout
      eyebrow="CONNECTORS"
      title="Connectors, with clear status."
      subtitle="Connected means the backend validated it. Tokens are encrypted server-side and never stored in browser storage."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="card-panel flex-1 py-3.5">
          <div className="text-[12px] font-[550] text-[#111111]">Sync status</div>
          <div className="mt-0.5 text-[12px] text-[#6B6B6B]">
            Last sync: {lastSync ? formatTimestamp(lastSync) : 'No sync recorded yet'} | Connected connectors:{' '}
            {connectedTotal}
          </div>
        </div>
        <Link to="/settings" className="btn-base btn-secondary btn-sm no-underline">
          Backend setup
        </Link>
      </div>

      {/* Category Filter Pills matching Page 15 */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'all', label: 'All' },
          { id: 'scm', label: 'Source Control' },
          { id: 'cicd', label: 'CI/CD' },
          { id: 'containers', label: 'Containers' },
          { id: 'cloud', label: 'Cloud' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilterTab(t.id as typeof filterTab)}
            className={`btn-base btn-sm ${filterTab === t.id ? 'btn-primary' : 'btn-secondary'}`}
          >
            {t.label}
          </button>
        ))}
        <span className="ml-2 text-[12px] text-[#6B6B6B]">
          Showing {visible.length} integrations. Tokens are never stored in browser storage.
        </span>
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

      {loading ? (
        <div className="card-panel py-12 text-center text-[13px] text-[#6B6B6B]">Loading integrations...</div>
      ) : (
        <div className="grid gap-[18px] md:grid-cols-2 lg:grid-cols-3">
          {visible.map((c) => {
            const code = SHORT_CODES[c.id] || c.id.slice(0, 2).toUpperCase();
            const authLabel = AUTH_LABELS[c.id] || c.mode;
            const scopeHint = REQUIRED_SCOPES[c.id];
            return (
              <div key={c.id} className="card-panel flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] text-[12px] font-bold text-[#111111]">
                        {code}
                      </div>
                      <div>
                        <div className="text-[14px] font-[550] text-[#111111]">{c.name}</div>
                        <div className="text-[11px] text-[#6B6B6B]">{authLabel}</div>
                      </div>
                    </div>
                    <span className="status-badge">{c.connected ? 'Connected' : 'Not connected'}</span>
                  </div>

                  <div className="text-[11px] text-[#6B6B6B]">
                    Category: {c.category === 'scm' ? 'Source Control' : c.category.toUpperCase()} | Auth: {authLabel}
                  </div>

                  <p className="text-[13px] text-[#111111]">{c.description}</p>

                  {scopeHint && !c.connected && (
                    <div className="text-[11px] text-[#6B6B6B]">
                      Missing permissions if not connected: <span className="mono">{scopeHint}</span>
                    </div>
                  )}

                  <div className="space-y-0.5 text-[11px] text-[#6B6B6B] tabular-nums">
                    <div>Account / org: {c.account_label || 'Not set'}</div>
                    <div>
                      Imported: {c.imported_count || 0} | Last sync:{' '}
                      {c.last_sync_at ? formatTimestamp(c.last_sync_at) : 'Not set'}
                    </div>
                    <div>
                      Last tested:{' '}
                      {testedMessages[c.id] || (c.verified_at ? formatTimestamp(c.verified_at) : 'Not tested yet')}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 border-t border-[#E7E5E4] pt-3">
                  {!c.connected ? (
                    <button
                      type="button"
                      onClick={() => {
                        setGuidedTarget(c);
                        setGUrl('');
                        setGNamespace('');
                        setGUser('');
                        setGToken('');
                      }}
                      className="btn-base btn-primary btn-sm"
                    >
                      Connect
                    </button>
                  ) : (
                    <button type="button" onClick={() => disconnect(c)} className="btn-base btn-secondary btn-sm">
                      Disconnect
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!c.connected || testingId === c.id}
                    onClick={() => testConnection(c)}
                    className="btn-base btn-secondary btn-sm"
                  >
                    {testingId === c.id ? 'Testing...' : 'Test Connection'}
                  </button>

                  <button
                    type="button"
                    disabled={!c.connected}
                    onClick={() => openManageRepos(c)}
                    className="btn-base btn-secondary btn-sm"
                  >
                    Manage
                  </button>

                  <button
                    type="button"
                    disabled={!c.connected || syncingId === c.id}
                    onClick={() => syncNow(c)}
                    className="btn-base btn-secondary btn-sm"
                  >
                    Sync
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Unified Connect Modal (Token + OAuth fallback) */}
      {guidedTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="connect-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4"
        >
          <div className="card-panel w-full max-w-[480px] space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h2 id="connect-modal-title" className="h2">Connect {guidedTarget.name}</h2>
                <p className="mt-1 text-[12px] text-[#6B6B6B]">
                  Credentials are encrypted with AES-256-GCM server-side.
                </p>
              </div>
              <button type="button" onClick={() => setGuidedTarget(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>

            {guidedTarget.mode === 'oauth' && guidedTarget.configured && (
              <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5 space-y-2.5">
                <div className="text-[12px] font-[550] text-[#111111]">Option 1: OAuth Browser Authorization</div>
                <div className="text-[11px] text-[#6B6B6B]">
                  Requires Callback URL set to{' '}
                  <span className="mono text-[#111111]">
                    http://localhost:8000/api/connect/{guidedTarget.id}/callback
                  </span>
                  . If GitHub is rate-limited (&ldquo;Too many requests&rdquo;) or pauses on a setup page, use Option 2 below.
                </div>
                <button
                  type="button"
                  onClick={() => startOAuth(guidedTarget.id)}
                  className="btn-base btn-secondary btn-sm"
                >
                  Continue with {guidedTarget.name} OAuth
                </button>
              </div>
            )}

            <form onSubmit={submitGuided} className="space-y-3">
              {(guidedTarget.id === 'jenkins' || guidedTarget.id === 'gitlab' || guidedTarget.id === 'docker' || guidedTarget.id === 'kubernetes' || guidedTarget.id === 'redis') && (
                <div>
                  <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                    Server / Endpoint URL
                  </label>
                  <input type="text" value={gUrl} onChange={(e) => setGUrl(e.target.value)} className="input-field" />
                </div>
              )}
              {(guidedTarget.id === 'jenkins' || guidedTarget.id === 'docker' || guidedTarget.id === 'kubernetes' || guidedTarget.id === 'redis') && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                      Namespace / Org
                    </label>
                    <input type="text" value={gNamespace} onChange={(e) => setGNamespace(e.target.value)} className="input-field" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                      Username (optional)
                    </label>
                    <input type="text" value={gUser} onChange={(e) => setGUser(e.target.value)} className="input-field" />
                  </div>
                </div>
              )}
              <div>
                <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                  {guidedTarget.id === 'github' || guidedTarget.id === 'github_actions'
                    ? 'Option 2: GitHub Personal Access Token (Instant — Recommended)'
                    : 'API Token / Personal Access Token'}
                </label>
                <input
                  type="password"
                  required
                  value={gToken}
                  onChange={(e) => setGToken(e.target.value)}
                  placeholder={
                    guidedTarget.id === 'github' || guidedTarget.id === 'github_actions'
                      ? 'ghp_... or github_pat_...'
                      : 'Paste provider API token'
                  }
                  className="input-field"
                />
              </div>
              {(guidedTarget.id === 'github' || guidedTarget.id === 'github_actions') && (
                <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3 text-[11px] leading-[1.6] text-[#6B6B6B]">
                  Works immediately against <span className="mono text-[#111111]">api.github.com</span> with zero OAuth
                  redirects or rate limits. Include <span className="mono text-[#111111]">repo</span> and{' '}
                  <span className="mono text-[#111111]">workflow</span> scopes so repositories, runs, and logs sync
                  for both GitHub and GitHub Actions.
                </div>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setGuidedTarget(null)} className="btn-base btn-secondary btn-sm">
                  Cancel
                </button>
                <button type="submit" className="btn-base btn-primary btn-sm">
                  Validate &amp; Save Token
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Repositories Modal */}
      {repoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <div className="card-panel max-h-[85vh] w-full max-w-[600px] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="h2">Manage {repoModal.name} Repositories</h2>
              <button type="button" onClick={() => setRepoModal(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            {repoLoading ? (
              <div className="py-8 text-center text-[13px] text-[#6B6B6B]">Fetching repositories...</div>
            ) : repos.length === 0 ? (
              <div className="py-6 text-[13px] text-[#6B6B6B]">No repositories returned.</div>
            ) : (
              <div className="max-h-[320px] space-y-2 overflow-y-auto">
                {repos.map((r) => (
                  <label key={r.external_id} className="flex items-center gap-3 rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] px-3 py-2 text-[13px]">
                    <input
                      type="checkbox"
                      checked={selectedRepos.has(r.external_id)}
                      onChange={() => {
                        setSelectedRepos((prev) => {
                          const next = new Set(prev);
                          if (next.has(r.external_id)) next.delete(r.external_id);
                          else next.add(r.external_id);
                          return next;
                        });
                      }}
                    />
                    <span className="font-[550]">{r.name}</span>
                  </label>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2 border-t border-[#E7E5E4] pt-3">
              <button type="button" onClick={() => importSelectedRepos(true)} className="btn-base btn-secondary btn-sm">
                Import All
              </button>
              <button
                type="button"
                disabled={selectedRepos.size === 0}
                onClick={() => importSelectedRepos(false)}
                className="btn-base btn-primary btn-sm"
              >
                Import Selected ({selectedRepos.size})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Details Modal */}
      {detailsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <div className="card-panel w-full max-w-[520px] space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="h2">{detailsModal.provider} Details</h2>
              <button type="button" onClick={() => setDetailsModal(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <pre className="mono max-h-[340px] overflow-auto rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-3 text-[11px]">
              {JSON.stringify(detailsModal.data, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </Layout>
  );
}
