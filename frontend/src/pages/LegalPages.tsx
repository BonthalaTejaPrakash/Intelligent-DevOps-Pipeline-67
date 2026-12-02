import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { AppLogo } from '../components/StatusBadge';

export function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <header className="border-b border-[#E7E5E4] bg-[#FFFFFF]">
        <div className="mx-auto flex h-[62px] max-w-[1280px] items-center justify-between px-5 lg:px-7">
          <Link to="/" className="flex items-center gap-2.5 text-[#111111] no-underline">
            <AppLogo size={26} />
            <span className="text-[13px] font-[550]">DevOps Intelligence</span>
          </Link>
          <Link to="/" className="btn-base btn-secondary btn-sm no-underline">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-[820px] px-5 py-12 lg:px-7">
        <div className="eyebrow">Legal</div>
        <h1 className="h1">Privacy Policy</h1>
        <p className="mt-2 text-[13px] text-[#6B6B6B]">
          How DevOps Intelligence stores authentication data, connector credentials, and pipeline execution telemetry.
        </p>

        <div className="mt-8 space-y-6">
          <section className="card-panel">
            <h2 className="h2">1. Account & Workspace Data</h2>
            <p className="mt-2 text-[14px] leading-[1.7] text-[#6B6B6B]">
              We store your email address, display name, organization membership, role, and active session records in
              PostgreSQL. Passwords are hashed using PBKDF2-SHA256 with unique per-user salts.
            </p>
          </section>
          <section className="card-panel">
            <h2 className="h2">2. Encrypted Connector Credentials</h2>
            <p className="mt-2 text-[14px] leading-[1.7] text-[#6B6B6B]">
              OAuth tokens, personal access tokens, webhook secrets, and Telegram credentials are encrypted with
              AES-256-GCM prior to database storage. Secrets are never returned to client browsers after submission.
            </p>
          </section>
          <section className="card-panel">
            <h2 className="h2">3. Multi-Tenant Isolation</h2>
            <p className="mt-2 text-[14px] leading-[1.7] text-[#6B6B6B]">
              Workspace rows are scoped by organization ID and enforced by PostgreSQL Row-Level Security (RLS) policies
              and server-side authorization checks.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}

export function TermsPage() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <header className="border-b border-[#E7E5E4] bg-[#FFFFFF]">
        <div className="mx-auto flex h-[62px] max-w-[1280px] items-center justify-between px-5 lg:px-7">
          <Link to="/" className="flex items-center gap-2.5 text-[#111111] no-underline">
            <AppLogo size={26} />
            <span className="text-[13px] font-[550]">DevOps Intelligence</span>
          </Link>
          <Link to="/" className="btn-base btn-secondary btn-sm no-underline">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-[820px] px-5 py-12 lg:px-7">
        <div className="eyebrow">Legal</div>
        <h1 className="h1">Terms of Service</h1>
        <p className="mt-2 text-[13px] text-[#6B6B6B]">
          Operational terms governing connected CI/CD integrations, pipeline triggers, and workspace administration.
        </p>

        <div className="mt-8 space-y-6">
          <section className="card-panel">
            <h2 className="h2">1. Authorized Provider Integrations</h2>
            <p className="mt-2 text-[14px] leading-[1.7] text-[#6B6B6B]">
              You agree to connect only CI/CD providers, repositories, and messaging bots that your organization owns or
              has explicit authorization to monitor and dispatch.
            </p>
          </section>
          <section className="card-panel">
            <h2 className="h2">2. Telemetry Accuracy & ML Advisories</h2>
            <p className="mt-2 text-[14px] leading-[1.7] text-[#6B6B6B]">
              Pipeline health metrics, risk predictions, and AI teammate summaries derive solely from your recorded
              execution logs and must be reviewed by qualified engineers before production deployment changes.
            </p>
          </section>
          <section className="card-panel">
            <h2 className="h2">3. Access Control & Revocation</h2>
            <p className="mt-2 text-[14px] leading-[1.7] text-[#6B6B6B]">
              Workspace administrators can revoke user sessions, rotate connector tokens, or disconnect integrations at
              any time via Organization and Connectors settings.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
