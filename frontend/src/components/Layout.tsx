import React, { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bell,
  Bot,
  Brain,
  Calendar,
  FileSpreadsheet,
  FlaskConical,
  FolderGit2,
  GitBranch,
  Hourglass,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Search,
  Settings,
  TrendingUp,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { AppLogo } from './StatusBadge';
import { api } from '../lib/api';
import type { NotificationEventItem } from '../types';

interface NavGroup {
  heading: string;
  items: Array<{ to: string; label: string; icon: typeof LayoutDashboard }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'MAIN',
    items: [
      { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
      { to: '/pipelines', label: 'Pipelines', icon: GitBranch },
      { to: '/activity', label: 'Pipeline History', icon: Activity },
      { to: '/dormant', label: 'Dormant Pipelines', icon: Hourglass },
    ],
  },
  {
    heading: 'INTELLIGENCE',
    items: [
      { to: '/intelligence', label: 'Failure Prediction', icon: Brain },
      { to: '/analytics', label: 'Optimization', icon: TrendingUp },
      { to: '/models', label: 'Models', icon: FlaskConical },
      { to: '/teammates', label: 'AI Teammates', icon: Bot },
      { to: '/chat', label: 'AI Chat', icon: MessageSquare },
    ],
  },
  {
    heading: 'MANAGEMENT',
    items: [
      { to: '/projects', label: 'Projects', icon: FolderGit2 },
      { to: '/reports', label: 'Reports', icon: FileSpreadsheet },
      { to: '/connectors', label: 'Integrations', icon: Plug },
      { to: '/notifications', label: 'Alerts and Notifications', icon: Bell },
      { to: '/calendar', label: 'Calendar', icon: Calendar },
    ],
  },
  {
    heading: 'ADMINISTRATION',
    items: [
      { to: '/organization', label: 'Authentication and Access', icon: KeyRound },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function Layout({
  eyebrow,
  title,
  subtitle,
  children,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const { user, switchOrg, logout } = useAuth();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [connectedCount, setConnectedCount] = useState(0);
  const [domainInfo, setDomainInfo] = useState<{ custom_domain: string | null; domain_verified: boolean }>({
    custom_domain: null,
    domain_verified: false,
  });
  const [quickSearch, setQuickSearch] = useState('');
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    api
      .get<NotificationEventItem[]>('/api/notifications')
      .then((list) => setUnreadCount(Array.isArray(list) ? list.filter((n) => !n.read_at).length : 0))
      .catch(() => {});
    api
      .get<Array<{ connected: boolean }>>('/api/connectors')
      .then((list) => setConnectedCount(Array.isArray(list) ? list.filter((c) => c.connected).length : 0))
      .catch(() => {});
    api
      .get<{ custom_domain: string | null; domain_verified: boolean }>('/api/organizations/workspace-settings')
      .then((ws) => {
        if (ws) setDomainInfo({ custom_domain: ws.custom_domain, domain_verified: ws.domain_verified });
      })
      .catch(() => {});
  }, [user, title]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) return;
    navigate(`/pipelines?search=${encodeURIComponent(q)}`);
  };

  const resolvedEyebrow = eyebrow || title.toUpperCase();

  const roleLabel = user?.role ? user.role.charAt(0).toUpperCase() + user.role.slice(1) : 'Member';

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      {/* Fixed 62px Top Header matching Prototype */}
      <header className="sticky top-0 z-30 flex h-[62px] items-center justify-between gap-4 border-b border-[#E7E5E4] bg-[#FFFFFF] px-5">
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="btn-base btn-secondary btn-sm p-2 lg:hidden"
            aria-label="Open navigation"
          >
            <Menu className="h-4 w-4" />
          </button>
          <Link to="/dashboard" className="flex shrink-0 items-center gap-2.5 text-[#111111] no-underline whitespace-nowrap">
            <AppLogo size={32} />
            <span className="hidden sm:inline text-[13px] font-semibold uppercase tracking-[0.06em] text-[#111111]">
              DevOps Intelligence
            </span>
          </Link>
        </div>

        <form onSubmit={handleQuickSearch} className="relative hidden min-w-[180px] max-w-[380px] flex-1 md:block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B6B6B]" />
          <input
            type="search"
            className="input-field py-2 pl-9 pr-3 text-[13px]"
            placeholder="Search projects, pipelines"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
          />
        </form>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden rounded-[8px] bg-[#111111] px-2.5 py-1.5 text-[11px] font-[550] text-[#FFFFFF] sm:inline-block">
            Production
          </span>

          <span className="hidden rounded-[8px] border border-[#E7E5E4] bg-[#FFFFFF] px-2.5 py-1.5 text-[11px] font-medium text-[#111111] md:inline-block">
            Role: {roleLabel}
          </span>

          {user && user.organizations.length > 1 && (
            <select
              aria-label="Active organization"
              className="input-field hidden w-auto py-1.5 text-[11px] xl:block"
              value={user.organization_id || ''}
              onChange={(e) => void switchOrg(e.target.value)}
            >
              {user.organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )}

          <Link
            to="/notifications"
            className="relative flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#E7E5E4] bg-[#FFFFFF] text-[#111111] hover:bg-[#F7F7F5]"
            aria-label="Notifications"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-[5px] bg-[#111111] px-1 text-[9px] font-semibold tabular-nums text-[#FFFFFF]">
                {unreadCount}
              </span>
            )}
          </Link>

          <div className="relative">
            <button
              type="button"
              onClick={() => setUserMenuOpen((v) => !v)}
              className="flex h-9 items-center gap-2 rounded-[10px] border border-[#E7E5E4] bg-[#FFFFFF] px-3 text-[12px] font-medium text-[#111111] hover:bg-[#F7F7F5]"
            >
              <User className="h-3.5 w-3.5 text-[#6B6B6B]" />
              <span className="max-w-[150px] truncate">{user?.email || user?.full_name}</span>
            </button>
            {userMenuOpen && (
              <div className="absolute right-0 top-11 z-40 w-64 rounded-[12px] border border-[#E7E5E4] bg-[#FFFFFF] p-3 text-[12px]">
                <div className="border-b border-[#E7E5E4] pb-2">
                  <div className="text-[10px] uppercase tracking-[0.14em] text-[#6B6B6B]">Signed in as</div>
                  <div className="mt-0.5 truncate font-semibold text-[#111111]">{user?.email}</div>
                  <div className="mt-0.5 text-[#6B6B6B]">
                    {user?.organization_name} · {roleLabel}
                  </div>
                </div>
                <div className="mt-2 space-y-1">
                  <Link
                    to="/settings"
                    onClick={() => setUserMenuOpen(false)}
                    className="block rounded-[8px] px-2.5 py-2 text-[#111111] no-underline hover:bg-[#F7F7F5]"
                  >
                    Settings
                  </Link>
                  <Link
                    to="/organization"
                    onClick={() => setUserMenuOpen(false)}
                    className="block rounded-[8px] px-2.5 py-2 text-[#111111] no-underline hover:bg-[#F7F7F5]"
                  >
                    Authentication and Access
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left text-[#111111] hover:bg-[#F7F7F5]"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Log out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className={`lg:grid ${collapsed ? 'lg:grid-cols-[76px_minmax(0,1fr)]' : 'lg:grid-cols-[260px_minmax(0,1fr)]'}`}>
        {/* Grouped Numbered White Left Sidebar */}
        <aside
          className={`app-sidebar fixed inset-y-0 left-0 z-40 flex w-[260px] flex-col p-3 lg:sticky lg:top-[62px] lg:h-[calc(100vh-62px)] lg:w-auto ${
            drawerOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          }`}
        >
          <div className="mb-3 flex items-center justify-between border-b border-[#E7E5E4] px-2 pb-3">
            {!collapsed && (
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                DEVOPS INTELLIGENCE / PLATFORM
              </span>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="hidden rounded-[8px] border border-[#E7E5E4] bg-[#F7F7F5] p-1.5 text-[#111111] lg:inline-flex"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <PanelLeftOpen className="h-3.5 w-3.5" /> : <PanelLeftClose className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="rounded-[8px] border border-[#E7E5E4] bg-[#F7F7F5] p-1.5 lg:hidden"
              aria-label="Close menu"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <nav className="flex-1 space-y-4 overflow-y-auto" aria-label="Primary navigation">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="space-y-1">
                {!collapsed && (
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6B6B6B]">
                    {group.heading}
                  </div>
                )}
                {group.items.map(({ to, label, icon: Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    onClick={() => setDrawerOpen(false)}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                    title={label}
                  >
                    {!collapsed && (
                      <>
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{label}</span>
                        {to === '/connectors' && connectedCount > 0 && (
                          <span className="ml-auto rounded-[6px] border border-[#E7E5E4] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#111111]">
                            {connectedCount}
                          </span>
                        )}
                        {to === '/notifications' && unreadCount > 0 && (
                          <span className="ml-auto rounded-[6px] border border-[#E7E5E4] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#111111]">
                            {unreadCount}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
        </aside>

        {drawerOpen && (
          <div
            className="fixed inset-0 z-30 bg-[#111111]/30 lg:hidden"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Main White Content Column */}
        <div className="flex min-w-0 flex-col bg-[#FFFFFF]">
          <main className="mx-auto w-full max-w-[1280px] flex-1 space-y-[18px] p-5 sm:p-7">
            <div className="border-b border-[#E7E5E4] pb-5">
              <div className="eyebrow">{resolvedEyebrow}</div>
              <h1 className="h1">{title}</h1>
              {subtitle && <p className="mt-2 max-w-[68ch] text-[13px] text-[#6B6B6B]">{subtitle}</p>}
            </div>
            {children}

            {/* Domain & Quick Footer Banner matching Pages 11/12/17 */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#E7E5E4] bg-[#FFFFFF] px-5 py-4 text-[12px]">
              <div>
                <div className="font-[550] text-[#111111]">DevOps Intelligence</div>
                <div className="mt-0.5 text-[#6B6B6B]">
                  Domain: {domainInfo.custom_domain || 'No custom domain connected'} | Status:{' '}
                  {domainInfo.custom_domain
                    ? domainInfo.domain_verified
                      ? 'Verified'
                      : 'Pending DNS'
                    : 'Not configured'}
                </div>
              </div>
              <div className="flex gap-2">
                <Link to="/connectors" className="btn-base btn-secondary btn-sm no-underline">
                  Setup
                </Link>
                <Link to="/settings" className="btn-base btn-secondary btn-sm no-underline">
                  Domain
                </Link>
              </div>
            </div>
          </main>

          <footer className="border-t border-[#E7E5E4] bg-[#FFFFFF] px-7 py-4 text-[12px] text-[#6B6B6B]">
            <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3">
              <span>DevOps Intelligence · Real Records Only</span>
              <div className="flex gap-5">
                <Link to="/privacy" className="text-[#111111] underline">
                  Privacy Policy
                </Link>
                <Link to="/terms" className="text-[#111111] underline">
                  Terms &amp; Conditions
                </Link>
              </div>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}
