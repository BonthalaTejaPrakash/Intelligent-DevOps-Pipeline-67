import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Shield } from 'lucide-react';
import { AppLogo } from '../components/StatusBadge';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface StatusInfo {
  authReady: boolean;
  supabaseConfigured?: boolean;
  googleEnabled?: boolean;
}

export function AuthPage({ defaultMode }: { defaultMode?: 'login' | 'signup' }) {
  const { refreshUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const resetToken = params.get('token') || '';
  const oauthError = params.get('error') || '';

  const [mode, setMode] = useState<'login' | 'signup' | 'recover' | 'reset'>(
    resetToken ? 'reset' : defaultMode || (params.get('tab') === 'signup' ? 'signup' : 'login')
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusInfo, setStatusInfo] = useState<StatusInfo | null>(null);
  const [error, setError] = useState<string | null>(oauthError || null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<StatusInfo>('/api/status')
      .then(setStatusInfo)
      .catch(() => setStatusInfo({ authReady: false }));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await api.post('/api/auth/login', { email, password });
        await refreshUser();
        navigate('/dashboard');
      } else if (mode === 'signup') {
        await api.post('/api/auth/signup', {
          email,
          password,
          full_name: fullName.trim() || undefined,
        });
        await refreshUser();
        navigate('/dashboard');
      } else if (mode === 'recover') {
        await api.post('/api/auth/recover', { email });
        setInfo('If an account exists for that email, recovery instructions have been sent.');
      } else if (mode === 'reset') {
        await api.post('/api/auth/reset', { token: resetToken, password });
        setInfo('Password updated. You may now sign in with your new password.');
        setMode('login');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication request failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111]">
      <main className="mx-auto grid min-h-screen max-w-[1180px] items-center gap-12 px-5 py-12 lg:grid-cols-[1.15fr_0.85fr] lg:px-8">
        {/* Left Feature Pitch matching Page 1 Screenshot */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <AppLogo size={40} />
            <div>
              <div className="text-[13px] font-bold uppercase tracking-[0.06em] text-[#111111]">
                DevOps Intelligence
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Pipeline Intelligence: Real Records Only
              </div>
            </div>
          </div>

          <h1 className="text-[clamp(30px,4.5vw,48px)] font-[550] leading-[1.06] tracking-[-0.055em] text-[#111111] max-w-[16ch]">
            See real pipeline runs, logs, and failures in one place.
          </h1>

          <p className="max-w-[48ch] text-[15px] leading-[1.65] text-[#6B6B6B]">
            Connect GitHub, Jenkins, Azure DevOps, GitLab, CircleCI, or Bitbucket. Import repositories and
            pipelines. View real runs, logs, failures, and recommendations. Data comes from connected providers only.
          </p>

          <div className="flex flex-wrap gap-2">
            {['No invented runs', 'No fake logs', 'Supabase + PostgreSQL', 'Records-ready'].map((chip) => (
              <span
                key={chip}
                className="rounded-[8px] border border-[#E7E5E4] bg-[#F7F7F5] px-3 py-1.5 text-[12px] font-medium text-[#111111]"
              >
                {chip}
              </span>
            ))}
          </div>

          <div className="max-w-[520px] rounded-[12px] border border-[#E7E5E4] bg-[#FAFAF8] p-4">
            <div className="flex items-center gap-2 text-[13px] font-[550] text-[#111111]">
              <Shield className="h-4 w-4 text-[#111111]" />
              Security note
            </div>
            <p className="mt-1.5 text-[12px] leading-[1.6] text-[#6B6B6B]">
              Never paste a service-role key in the browser. Credentials are encrypted server-side with AES-256-GCM
              and scoped by PostgreSQL Row-Level Security.
            </p>
          </div>
        </section>

        {/* Right Bordered Auth Card matching Page 1 Screenshot */}
        <section>
          <div className="card-panel space-y-5 p-6">
            {(mode === 'login' || mode === 'signup') && (
              <div className="grid grid-cols-2 gap-1 rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`min-h-[38px] rounded-[9px] text-[12px] font-[550] ${
                    mode === 'login'
                      ? 'bg-[#111111] text-[#FFFFFF]'
                      : 'bg-transparent text-[#6B6B6B] hover:text-[#111111]'
                  }`}
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                  }}
                  className={`min-h-[38px] rounded-[9px] text-[12px] font-[550] ${
                    mode === 'signup'
                      ? 'bg-[#111111] text-[#FFFFFF]'
                      : 'bg-transparent text-[#6B6B6B] hover:text-[#111111]'
                  }`}
                >
                  Sign up
                </button>
              </div>
            )}

            {statusInfo && !statusInfo.authReady && (
              <div className="flex items-start gap-2.5 rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-3 text-[12px] text-[#111111]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" />
                <div>
                  Database is not connected yet. Set <span className="mono">DATABASE_URL</span> in{' '}
                  <span className="mono">.env</span> and restart FastAPI.
                </div>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2.5 rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" />
                <div>{error}</div>
              </div>
            )}

            {info && (
              <div className="rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-3 text-[12px] text-[#111111]">
                {info}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#6B6B6B]">Full name</label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="input-field"
                  />
                </div>
              )}

              {mode !== 'reset' && (
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#6B6B6B]">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="input-field"
                  />
                </div>
              )}

              {mode !== 'recover' && (
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#6B6B6B]">
                    {mode === 'reset' ? 'New password' : 'Password'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="8+ characters"
                      className="input-field bg-[#F7F7F5] pr-16"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-2.5 text-[12px] font-medium text-[#111111]"
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>
              )}

              <button type="submit" disabled={busy} className="btn-base btn-primary w-full">
                {busy
                  ? 'Please wait...'
                  : mode === 'login'
                  ? 'Log in'
                  : mode === 'signup'
                  ? 'Sign up'
                  : mode === 'recover'
                  ? 'Send reset link'
                  : 'Update password'}
              </button>
            </form>

            {(mode === 'login' || mode === 'signup') && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setError(null);
                    setBusy(true);
                    try {
                      const res = await api.post<{ url: string }>('/api/auth/google', {});
                      if (res.url) window.location.href = res.url;
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Google sign-in unavailable');
                      setBusy(false);
                    }
                  }}
                  className="btn-base btn-secondary w-full"
                >
                  <span className="flex h-4 w-4 items-center justify-center rounded-[4px] bg-[#111111] text-[10px] font-bold text-[#FFFFFF]">
                    G
                  </span>
                  Continue with Google
                </button>

                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('recover');
                      setError(null);
                    }}
                    className="text-[12px] text-[#111111] underline"
                  >
                    Send password reset link
                  </button>
                </div>
              </>
            )}

            {(mode === 'recover' || mode === 'reset') && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="btn-base btn-secondary w-full"
              >
                Back to Log in
              </button>
            )}

            <p className="text-[12px] text-[#6B6B6B]">
              Enter a valid email and a password of 8+ characters. Your sign-in is saved as a session record.
            </p>
          </div>

          <div className="mt-4 flex items-center justify-center gap-5 text-[12px] text-[#6B6B6B]">
            <Link to="/privacy" className="text-[#6B6B6B] hover:text-[#111111]">
              Privacy Policy
            </Link>
            <Link to="/terms" className="text-[#6B6B6B] hover:text-[#111111]">
              Terms &amp; Conditions
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
