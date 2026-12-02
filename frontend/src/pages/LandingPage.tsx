import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bell,
  Bot,
  CalendarClock,
  Cpu,
  FolderGit2,
  GitBranch,
  Lock,
  PlugZap,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { AppLogo } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';

interface HeroModule {
  id: string;
  tabLabel: string;
  eyebrow: string;
  title: string;
  description: string;
  windowTitle: string;
  windowRoute: string;
  capabilities: string[];
  outcome: string;
  rows: Array<{ label: string; value: string; note: string }>;
}

const MODULES: HeroModule[] = [
  {
    id: 'observability',
    tabLabel: 'Pipeline telemetry',
    eyebrow: 'EXECUTION VISIBILITY',
    title: 'Multi-provider CI/CD runs in one calm workspace.',
    description:
      'Connect GitHub Actions, GitLab CI, Jenkins, Azure DevOps, Bitbucket, CircleCI, Buildkite, or AWS CodePipeline. Track every execution, runtime trend, stage trace, and dormant workflow from a single monochrome index.',
    windowTitle: 'Overview & Activity Index',
    windowRoute: '/dashboard',
    capabilities: [
      'Real-time PostgreSQL & SSE run ingestion',
      'Stage timing breakdown & raw log viewer',
      'Dormant pipeline detection & wake-up review',
    ],
    outcome: 'Unified operational audit trail across connected repositories and delivery engines.',
    rows: [
      { label: '01 · Overview', value: 'KPIs + Trends', note: 'Filter by provider, project, status' },
      { label: '02 · Daily Activity', value: 'Chronological', note: 'Hourly drill-down & execution detail' },
      { label: '03 · Dormant Check', value: '14-day threshold', note: 'Configurable inactivity window' },
    ],
  },
  {
    id: 'control',
    tabLabel: 'Pipeline customization',
    eyebrow: 'SELECTIVE MONITORING',
    title: 'Choose which workflows enter analytics and queues.',
    description:
      'Synchronize hundreds or thousands of discovered pipelines without noise. Monitor only active production paths, assign execution priority groups, and dispatch targeted runs with explicit confirmation.',
    windowTitle: 'Pipeline Customization Matrix',
    windowRoute: '/customize',
    capabilities: [
      'Synchronized slider + numeric display limit (50–3000)',
      'Saved monitoring profiles & bulk state updates',
      'Priority group ordering with manual dispatch queue',
    ],
    outcome: 'Focused engineering attention on critical deployment paths without losing discovery.',
    rows: [
      { label: 'Discovery Pool', value: 'Available / Unselected', note: 'Filter & toggle per repository' },
      { label: 'Priority Groups', value: 'High / Medium / Low', note: 'Drag-and-drop ordering' },
      { label: 'Dispatch Queue', value: 'Live Tracking', note: 'Trigger, pause, or inspect status' },
    ],
  },
  {
    id: 'intelligence',
    tabLabel: 'Deterministic ML & AI',
    eyebrow: 'FAILURE INTELLIGENCE',
    title: 'Chronological risk scoring and grounded teammates.',
    description:
      'Train leak-free models over your historical execution duration, retry patterns, and time-of-day variance. Query specialized teammates anchored strictly to observed PostgreSQL run records and log excerpts.',
    windowTitle: 'Intelligence & Model Evaluation',
    windowRoute: '/intelligence',
    capabilities: [
      'Chronological train/validation split (zero future leakage)',
      'Failure Explainer, Optimizer, Log Analyst & Release Guard',
      'Persistent workspace AI chat & custom model registry',
    ],
    outcome: 'Every diagnostic explanation cites recorded runs, durations, and log lines—never guesses.',
    rows: [
      { label: 'Pipeline Steps', value: '01 -> 05', note: 'Ingest, clean, split, score, evaluate' },
      { label: 'Teammates', value: '4 Specialists', note: 'Grounded in real PostgreSQL tables' },
      { label: 'Reports', value: 'CSV / JSON Export', note: 'Execution, failure & dormant audits' },
    ],
  },
  {
    id: 'governance',
    tabLabel: 'Workspace & security',
    eyebrow: 'TENANT ISOLATION',
    title: 'Encrypted connectors, RLS isolation, and audit logs.',
    description:
      'All connector secrets are encrypted with AES-256-GCM at rest. Supabase PostgreSQL Row-Level Security isolates every organization, role-based access controls govern edits, and custom domains enforce authentication policies.',
    windowTitle: 'Organization & Security Controls',
    windowRoute: '/settings',
    capabilities: [
      'AES-256-GCM credential vault & PBKDF2-SHA256 sessions',
      'Custom workspace domains & DNS verification check',
      'Gmail, Telegram, and quiet-hours aware notifications',
    ],
    outcome: 'Production governance built around explicit permissions, encrypted storage, and full auditability.',
    rows: [
      { label: 'Authentication', value: 'Email + Google OAuth', note: 'HttpOnly signed session cookies' },
      { label: 'Connectors', value: 'Live API Test', note: 'Direct provider handshake verification' },
      { label: 'Notifications', value: 'Quiet Hours', note: 'Severity filter & repeat cadence' },
    ],
  },
];

export function LandingPage() {
  const { user } = useAuth();
  const [activeId, setActiveId] = useState<string>(MODULES[0].id);
  const current = MODULES.find((m) => m.id === activeId) ?? MODULES[0];

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      {/* Header */}
      <header className="border-b border-[#E7E5E4] bg-[#FFFFFF]">
        <div className="mx-auto flex h-[62px] max-w-[1280px] items-center justify-between px-5 lg:px-7">
          <Link to="/" className="flex items-center gap-3 text-[#111111] no-underline">
            <AppLogo size={28} />
            <div>
              <div className="text-[13px] font-semibold tracking-[-0.02em]">DevOps Intelligence</div>
              <div className="text-[10px] uppercase tracking-[0.14em] text-[#6B6B6B]">Pipeline Control Plane</div>
            </div>
          </Link>

          <nav className="flex items-center gap-2 sm:gap-3">
            <Link to="/privacy" className="hidden text-[12px] text-[#6B6B6B] hover:text-[#111111] sm:inline-block px-2">
              Privacy
            </Link>
            <Link to="/terms" className="hidden text-[12px] text-[#6B6B6B] hover:text-[#111111] sm:inline-block px-2">
              Terms
            </Link>
            {user ? (
              <Link to="/dashboard" className="btn-base btn-primary btn-sm no-underline">
                Open workspace
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn-base btn-secondary btn-sm no-underline">
                  Sign in
                </Link>
                <Link to="/signup" className="btn-base btn-primary btn-sm no-underline">
                  Create workspace
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1280px] px-5 py-10 lg:px-7 lg:py-14">
        {/* Featured Project Hero Header */}
        <section>
          <div className="eyebrow">Featured Platform Architecture</div>
          <div className="fph__header">
            <h1 className="fph__title">Calm control over every CI/CD pipeline.</h1>
            <div className="fph__intro">
              <p className="fph__description">
                Connect real repositories and build engines into a clean, multi-tenant control plane backed by
                PostgreSQL, encrypted credentials, deterministic failure models, and scheduled operations.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link to={user ? '/dashboard' : '/signup'} className="btn-base btn-primary no-underline">
                  {user ? 'Go to Overview' : 'Start free workspace'}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link to="/login" className="btn-base btn-secondary no-underline">
                  {user ? 'Manage connectors' : 'Sign in to workspace'}
                </Link>
              </div>
            </div>
          </div>

          {/* Horizontal Numbered Tabs */}
          <div className="fph__tabs" role="tablist" aria-label="Platform Capabilities">
            {MODULES.map((mod, idx) => {
              const selected = mod.id === current.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveId(mod.id)}
                  className="fph__tab"
                >
                  <span className="fph__tab-number">{String(idx + 1).padStart(2, '0')}</span>
                  <span>{mod.tabLabel}</span>
                </button>
              );
            })}
          </div>

          {/* Featured Panel */}
          <div className="fph__panel">
            <div className="fph__visual">
              <div className="fph__window">
                <div className="flex items-center justify-between border-b border-[#E7E5E4] bg-[#FAFAF8] px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-[2px] bg-[#111111]" />
                    <span className="text-[11px] font-semibold text-[#111111]">{current.windowTitle}</span>
                  </div>
                  <span className="mono text-[11px] text-[#6B6B6B]">{current.windowRoute}</span>
                </div>
                <div className="p-4 space-y-3">
                  {current.rows.map((row) => (
                    <div
                      key={row.label}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#E7E5E4] bg-[#FFFFFF] px-3.5 py-3"
                    >
                      <div>
                        <div className="text-[12px] font-semibold text-[#111111]">{row.label}</div>
                        <div className="text-[11px] text-[#6B6B6B]">{row.note}</div>
                      </div>
                      <span className="status-badge tabular-nums">{row.value}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between border-t border-[#E7E5E4] pt-3 text-[11px] text-[#6B6B6B]">
                    <span>Source: Authenticated PostgreSQL tenant state</span>
                    <span className="mono text-[#111111]">Strict RLS</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-5">
              <div>
                <div className="eyebrow">{current.eyebrow}</div>
                <h2 className="text-[24px] font-[550] leading-[1.12] tracking-[-0.04em] text-[#111111]">
                  {current.title}
                </h2>
                <p className="mt-3 text-[14px] leading-[1.7] text-[#6B6B6B]">{current.description}</p>
              </div>

              <div className="border-t border-[#E7E5E4] pt-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6B6B6B]">
                  Implemented Capabilities
                </div>
                <ul className="mt-2.5 space-y-2 text-[13px] text-[#111111]">
                  {current.capabilities.map((cap) => (
                    <li key={cap} className="flex items-center gap-2.5">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-[1px] bg-[#111111]" />
                      <span>{cap}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-[12px] border border-[#E7E5E4] bg-[#F7F7F5] p-4">
                <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#6B6B6B]">
                  Engineering Outcome
                </div>
                <p className="mt-1 text-[13px] text-[#111111]">{current.outcome}</p>
              </div>
            </div>
          </div>
        </section>

        {/* System Architecture Grid */}
        <section className="mt-16 border-t border-[#E7E5E4] pt-12">
          <div className="eyebrow">Core Modules</div>
          <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
            <h2 className="text-[22px] font-[550] tracking-[-0.04em] text-[#111111]">
              Sixteen integrated views backed by live telemetry.
            </h2>
            <p className="text-[13px] text-[#6B6B6B]">
              Zero placeholder data—empty views stay clean until you connect a provider or project.
            </p>
          </div>

          <div className="grid gap-[18px] sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: Activity,
                title: 'Overview & Activity',
                desc: 'KPI breakdown modal, daily timeline charts, provider/project/status filters, and SSE updates.',
              },
              {
                icon: SlidersHorizontal,
                title: 'Pipeline Control',
                desc: 'Discover 50 to 3,000 workflows, toggle monitoring, save selection profiles, and trigger queues.',
              },
              {
                icon: GitBranch,
                title: 'Runs & Stage Logs',
                desc: 'Inspect per-run execution stages, failure notes, line-numbered log lines, and download traces.',
              },
              {
                icon: FolderGit2,
                title: 'Projects & Priorities',
                desc: 'Group repositories by priority, drag-and-drop order, pin favorites, and log rollback checkpoints.',
              },
              {
                icon: Cpu,
                title: 'ML Intelligence',
                desc: 'Chronological failure prediction, custom model training metadata, bottleneck rankings, and fixes.',
              },
              {
                icon: Bot,
                title: 'AI Teammates & Chat',
                desc: 'Failure Explainer, Optimizer, Log Analyst, Release Guard, and persistent workspace threads.',
              },
              {
                icon: PlugZap,
                title: '8 Provider Connectors',
                desc: 'GitHub, GitLab, Jenkins, Azure DevOps, Bitbucket, CircleCI, Buildkite, and AWS CodePipeline.',
              },
              {
                icon: CalendarClock,
                title: 'Calendar & Alerts',
                desc: 'Execution history, scheduled runs, review reminders, and Gmail/Telegram quiet-hours routing.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="card-panel flex flex-col justify-between gap-4">
                  <div className="flex h-9 w-9 items-center justify-center rounded-[8px] border border-[#E7E5E4] bg-[#F7F7F5]">
                    <Icon className="h-4 w-4 text-[#111111]" />
                  </div>
                  <div>
                    <h3 className="text-[14px] font-[550] text-[#111111]">{item.title}</h3>
                    <p className="mt-1.5 text-[13px] leading-[1.6] text-[#6B6B6B]">{item.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Trust / Security Bar */}
        <section className="mt-12 rounded-[12px] border border-[#E7E5E4] bg-[#FAFAF8] p-6">
          <div className="grid gap-6 md:grid-cols-3">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" />
              <div>
                <div className="text-[13px] font-[550] text-[#111111]">AES-256-GCM Secret Vault</div>
                <p className="mt-1 text-[12px] text-[#6B6B6B]">
                  Tokens, webhook secrets, and bot credentials are encrypted at rest and never exposed back to the browser.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" />
              <div>
                <div className="text-[13px] font-[550] text-[#111111]">PostgreSQL Row-Level Security</div>
                <p className="mt-1 text-[12px] text-[#6B6B6B]">
                  Every table scopes queries through organization membership and role-based permission checks.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Bell className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" />
              <div>
                <div className="text-[13px] font-[550] text-[#111111]">Real Delivery Channels</div>
                <p className="mt-1 text-[12px] text-[#6B6B6B]">
                  Route verified alerts through in-app notifications, Gmail, and Telegram with quiet-hours enforcement.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="mt-12 border-t border-[#E7E5E4] bg-[#FFFFFF]">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-5 py-6 text-[12px] text-[#6B6B6B] lg:px-7">
          <div className="flex items-center gap-2">
            <span className="font-[550] text-[#111111]">DevOps Intelligence</span>
            <span>·</span>
            <span>Real-time CI/CD visibility and operational telemetry</span>
          </div>
          <div className="flex items-center gap-5">
            <Link to="/privacy" className="text-[#6B6B6B] hover:text-[#111111]">
              Privacy Policy
            </Link>
            <Link to="/terms" className="text-[#6B6B6B] hover:text-[#111111]">
              Terms of Service
            </Link>
            <Link to="/login" className="text-[#111111] font-[550] hover:underline">
              Sign in
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
