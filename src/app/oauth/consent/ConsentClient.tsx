'use client';

import Image from 'next/image';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bell,
  CalendarClock,
  Check,
  FileText,
  FolderKanban,
  Globe2,
  HardHat,
  KeyRound,
  LockKeyhole,
  Mail,
  Megaphone,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react';
import Turnstile from '@/components/Turnstile';
import {
  MCP_DEFAULT_WORKSPACE_CAPABILITIES,
  normalizeMcpCapabilities,
  type McpCapability,
} from '@/lib/mcp/capabilities';

type AuthorizationDetails = {
  authorization_id: string;
  redirect_uri: string;
  client: {
    id: string;
    name: string;
    uri?: string;
    logo_uri?: string;
  };
  user: { id: string; email: string };
  scope: string;
};

type ConnectionDetails = {
  mode: 'workspace' | 'demo';
  company_name: string;
  trial_expires_at: string | null;
  capabilities: McpCapability[];
};

type AuthorizationResponse = AuthorizationDetails | { redirect_url: string };
type Screen = 'loading' | 'choose' | 'code' | 'consent' | 'fatal';

const TURNSTILE_KEY = process.env.NODE_ENV === 'development'
  ? ''
  : process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '';

const WORKSPACE_ACCESS = [
  { key: 'customers', icon: Users, label: 'Customers', detail: 'Find, create, and update saved customer details.' },
  { key: 'estimates', icon: FileText, label: 'Estimates', detail: 'Find every estimate, answer activity questions, and create or improve drafts after approval.' },
  { key: 'invoices', icon: ReceiptText, label: 'Invoices', detail: 'Find every invoice, answer status questions, and create or improve drafts after approval.' },
  { key: 'projects', icon: FolderKanban, label: 'Projects', detail: 'Find, create, and update project records.' },
  { key: 'dashboard_accounting', icon: BarChart3, label: 'Dashboard + accounting', detail: 'Review analytics, financial summaries, and expenses; record approved expense corrections.' },
  { key: 'crew_dispatch', icon: HardHat, label: 'Crew + dispatch', detail: 'Review crew and schedules; update approved profiles, assignments, and events.' },
  { key: 'referrals_marketing', icon: Megaphone, label: 'Referrals + marketing', detail: 'Review performance and create approved referral, email, and social drafts.' },
  { key: 'website_development', icon: Globe2, label: 'Website development', detail: 'Review Website Maker projects and update approved unpublished project briefs.' },
  { key: 'notifications', icon: Bell, label: 'Notifications', detail: 'Read recent workspace activity and mark your own notifications as seen.' },
] satisfies Array<{ key: McpCapability; icon: LucideIcon; label: string; detail: string }>;

const DEMO_ACCESS = [
  { key: 'customers', icon: Users, label: 'Sample customers', detail: 'Search fictional customer records in the demo workspace.' },
  { key: 'estimates', icon: FileText, label: 'Sample estimates', detail: 'Read example estimates and their line items.' },
  { key: 'invoices', icon: ReceiptText, label: 'Sample invoices', detail: 'Review example invoices, balances, and statuses.' },
  { key: 'projects', icon: FolderKanban, label: 'Sample projects', detail: 'Explore example job scopes, schedules, and values.' },
] satisfies Array<{ key: McpCapability; icon: LucideIcon; label: string; detail: string }>;

const INTRO_ACCESS = [
  { icon: Users, label: 'CRM + documents' },
  { icon: BarChart3, label: 'Analytics + accounting' },
  { icon: CalendarClock, label: 'Projects + operations' },
];

export default function ConsentClient({ authorizationId }: { authorizationId: string }) {
  const [screen, setScreen] = useState<Screen>('loading');
  const [details, setDetails] = useState<AuthorizationDetails | null>(null);
  const [connection, setConnection] = useState<ConnectionDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'send-code' | 'verify-code' | 'approve' | 'deny' | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [billingUrl, setBillingUrl] = useState<string | null>(null);
  const [selectedCapabilities, setSelectedCapabilities] = useState<McpCapability[]>([
    ...MCP_DEFAULT_WORKSPACE_CAPABILITIES,
  ]);

  const nextPath = `/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`;
  const loginPath = `/login?next=${encodeURIComponent(nextPath)}`;

  const load = useCallback(async () => {
    setError(null);
    setBillingUrl(null);
    try {
      const response = await fetch(
        `/api/oauth/authorization?authorization_id=${encodeURIComponent(authorizationId)}`,
        { credentials: 'include', cache: 'no-store' },
      );
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401 && payload.code === 'CONNECTION_LOGIN_REQUIRED') {
        setDetails(null);
        setConnection(null);
        setScreen('choose');
        return;
      }
      if (!response.ok || !payload.data || !payload.connection) {
        setError(payload.error || 'This authorization request is no longer available.');
        if (payload.code === 'SUBSCRIPTION_REQUIRED' && typeof payload.billing_url === 'string') {
          setBillingUrl(payload.billing_url);
        }
        setScreen('fatal');
        return;
      }
      const data = payload.data as AuthorizationResponse;
      if ('redirect_url' in data) {
        window.location.replace(data.redirect_url);
        return;
      }
      setDetails(data);
      const nextConnection = payload.connection as ConnectionDetails;
      setConnection(nextConnection);
      const capabilities = normalizeMcpCapabilities(nextConnection.capabilities);
      setSelectedCapabilities(
        capabilities.length > 0
          ? capabilities
          : [...MCP_DEFAULT_WORKSPACE_CAPABILITIES],
      );
      setScreen('consent');
    } catch {
      setError('Could not load the secure connection. Check your connection and try again.');
      setScreen('fatal');
    }
  }, [authorizationId]);

  useEffect(() => { void load(); }, [load]);

  async function requestDemoCode(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (TURNSTILE_KEY && !turnstileToken) {
      setError('Complete the verification first.');
      return;
    }
    setBusy('send-code');
    try {
      const response = await fetch('/api/oauth/demo/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          authorization_id: authorizationId,
          email,
          turnstile_token: turnstileToken,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) {
        setError(payload.error || 'Could not send the verification code.');
        return;
      }
      setScreen('code');
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  async function verifyDemoCode(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy('verify-code');
    try {
      const response = await fetch('/api/oauth/demo/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ authorization_id: authorizationId, email, code }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.ok) {
        setError(payload.error || 'Could not verify that code.');
        return;
      }
      setScreen('loading');
      await load();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  async function decide(action: 'approve' | 'deny') {
    if (action === 'approve' && connection?.mode === 'workspace' && selectedCapabilities.length === 0) {
      setError('Select at least one EZFlow area to connect.');
      return;
    }
    setBusy(action);
    setError(null);
    try {
      const response = await fetch('/api/oauth/decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          authorization_id: authorizationId,
          action,
          ...(action === 'approve' && connection?.mode === 'workspace'
            ? { capabilities: selectedCapabilities }
            : {}),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        setScreen('choose');
        setDetails(null);
        setConnection(null);
        setError('Your connection session expired. Choose how you want to connect again.');
        return;
      }
      if (payload.code === 'SUBSCRIPTION_REQUIRED') {
        setBillingUrl(typeof payload.billing_url === 'string' ? payload.billing_url : '/billing');
        setError(payload.error || 'Renew your EZFlow Pro subscription before connecting an AI assistant.');
        setScreen('fatal');
        return;
      }
      if (!response.ok || !payload.redirect_url) {
        setError(payload.error || 'Could not finish authorization.');
        return;
      }
      window.location.assign(payload.redirect_url);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(null);
    }
  }

  function toggleCapability(capability: McpCapability) {
    setError(null);
    setSelectedCapabilities((current) => (
      current.includes(capability)
        ? current.filter((item) => item !== capability)
        : normalizeMcpCapabilities([...current, capability])
    ));
  }

  const trialDate = useMemo(() => {
    if (!connection?.trial_expires_at) return null;
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
      .format(new Date(connection.trial_expires_at));
  }, [connection?.trial_expires_at]);

  const access = connection?.mode === 'demo' ? DEMO_ACCESS : WORKSPACE_ACCESS;

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,#e8f2ff_0,#f7f9fc_34%,#edf1f6_100%)] px-4 py-8 text-[#111827] sm:py-14">
      <div className="mx-auto w-full max-w-[700px] overflow-hidden rounded-[26px] border border-black/[0.08] bg-white shadow-[0_30px_90px_-38px_rgba(15,23,42,.48)]">
        <div className="border-b border-black/[0.07] px-6 py-5 sm:px-9">
          <div className="flex items-center gap-3">
            <Image
              src="/assets/newlogodayandnight.png"
              alt="EZFlow Pro"
              width={132}
              height={66}
              priority
              className="h-11 w-auto object-contain"
            />
            <div>
              <div className="text-[12px] font-medium text-[#64748b]">Secure AI connection</div>
            </div>
            <div className="ml-auto flex items-center gap-1.5 rounded-full border border-[#b9e3dc] bg-[#effcf8] px-3 py-1.5 text-[11px] font-semibold text-[#27635c]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              OAuth 2.1
            </div>
          </div>
        </div>

        <div className="px-6 py-7 sm:px-9 sm:py-9">
          {screen === 'loading' && (
            <div className="grid min-h-[390px] place-items-center" role="status">
              <div className="text-center">
                <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-[#dbe3ed] border-t-[#111827]" />
                <p className="mt-4 text-sm text-[#64748b]">Loading secure connection…</p>
              </div>
            </div>
          )}

          {screen === 'choose' && (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#64748b]">Connect EZFlow Pro</p>
              <h1 className="mt-2 max-w-[580px] text-[29px] font-semibold leading-[1.12] tracking-[-0.03em] sm:text-[38px]">
                Your AI assistant wants to connect to EZFlow Pro.
              </h1>
              <div className="mt-6 grid gap-2.5 sm:grid-cols-3">
                {INTRO_ACCESS.map(({ icon: Icon, label }) => (
                  <div key={label} className="flex items-center gap-2.5 rounded-[14px] border border-black/[0.07] bg-[#f8fafc] px-3.5 py-3 text-[12px] font-medium text-[#334155]">
                    <Icon className="h-4 w-4 shrink-0 text-[#2563eb]" aria-hidden="true" />
                    {label}
                  </div>
                ))}
              </div>

              <div className="mt-4 flex gap-3 rounded-[15px] border border-[#bfdbfe] bg-[#eff6ff] px-4 py-3.5 text-[12px] leading-5 text-[#315a8a]">
                <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>
                  The demo is read-only. It cannot see your real workspace, customers, invoices,
                  documents, or account, and it cannot change anything. Disconnect at any time from your AI assistant.
                </p>
              </div>

              {error && <ErrorNotice message={error} />}

              <div className="mt-7 grid gap-4 sm:grid-cols-2">
                <section className="rounded-[18px] border border-black/[0.09] p-5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-[11px] bg-[#111827] text-white">
                    <KeyRound className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="mt-4 text-lg font-semibold tracking-tight">I use EZFlow Pro</h2>
                  <p className="mt-1.5 min-h-[42px] text-[12px] leading-5 text-[#64748b]">
                    Sign in to connect your own company workspace and approved MCP actions.
                  </p>
                  <a
                    href={loginPath}
                    className="mt-5 flex min-h-11 items-center justify-center gap-2 rounded-full bg-[#111827] px-5 text-sm font-semibold text-white transition hover:bg-[#263244]"
                  >
                    Continue with login <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </a>
                </section>

                <section className="rounded-[18px] border border-[#bfdbfe] bg-[#f8fbff] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-[11px] bg-[#dbeafe] text-[#1d4ed8]">
                      <Sparkles className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.1em] text-[#2563eb] ring-1 ring-[#bfdbfe]">
                      5 days free
                    </span>
                  </div>
                  <h2 className="mt-4 text-lg font-semibold tracking-tight">Try sample data</h2>
                  <p className="mt-1.5 text-[12px] leading-5 text-[#64748b]">
                    We’ll email a one-time code. One read-only demo trial is available per verified email.
                  </p>
                  <form onSubmit={requestDemoCode} className="mt-4">
                    <label htmlFor="demo-email" className="text-[11px] font-semibold uppercase tracking-[.08em] text-[#475569]">
                      Your email
                    </label>
                    <div className="relative mt-1.5">
                      <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94a3b8]" aria-hidden="true" />
                      <input
                        id="demo-email"
                        type="email"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        placeholder="you@company.com"
                        className="h-11 w-full rounded-[12px] border border-black/[0.12] bg-white pl-10 pr-3 text-sm outline-none transition focus:border-[#60a5fa] focus:ring-4 focus:ring-[#dbeafe]/70"
                      />
                    </div>
                    {TURNSTILE_KEY && <Turnstile siteKey={TURNSTILE_KEY} onToken={setTurnstileToken} />}
                    <button
                      type="submit"
                      disabled={busy !== null || !email.trim()}
                      className="mt-3 flex min-h-11 w-full items-center justify-center rounded-full border border-[#93c5fd] bg-white px-5 text-sm font-semibold text-[#1d4ed8] transition hover:bg-[#eff6ff] disabled:opacity-60"
                    >
                      {busy === 'send-code' ? 'Sending code…' : 'Send code'}
                    </button>
                  </form>
                </section>
              </div>
            </>
          )}

          {screen === 'code' && (
            <div className="mx-auto max-w-[460px] py-5 text-center sm:py-8">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-[17px] bg-[#eff6ff] text-[#2563eb] ring-1 ring-[#bfdbfe]">
                <Mail className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="mt-5 text-xs font-semibold uppercase tracking-[0.14em] text-[#64748b]">Email verification</p>
              <h1 className="mt-2 text-[30px] font-semibold tracking-[-0.03em]">Check your inbox</h1>
              <p className="mt-2 text-sm leading-6 text-[#64748b]">
                Enter the code we sent to <span className="font-semibold text-[#334155]">{email}</span>.
              </p>
              {error && <ErrorNotice message={error} />}
              <form onSubmit={verifyDemoCode} className="mt-6">
                <label htmlFor="demo-code" className="sr-only">Verification code</label>
                <input
                  id="demo-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  autoFocus
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder="00000000"
                  className="h-14 w-full rounded-[14px] border border-black/[0.12] bg-white text-center font-mono text-[26px] font-semibold tracking-[.35em] outline-none transition focus:border-[#60a5fa] focus:ring-4 focus:ring-[#dbeafe]/70"
                />
                <button
                  type="submit"
                  disabled={busy !== null || code.length < 6}
                  className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-[#111827] px-6 text-sm font-semibold text-white transition hover:bg-[#263244] disabled:opacity-60"
                >
                  {busy === 'verify-code' ? 'Verifying…' : 'Verify and continue'}
                  {busy !== 'verify-code' && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                </button>
              </form>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12px] text-[#64748b]">
                <button type="button" onClick={() => { setScreen('choose'); setCode(''); setError(null); }} className="underline underline-offset-4">
                  Use another email
                </button>
                <a href={loginPath} className="font-semibold text-[#334155] underline underline-offset-4">
                  I use EZFlow Pro
                </a>
              </div>
            </div>
          )}

          {screen === 'fatal' && (
            <div className="py-10 text-center">
              <h1 className="text-2xl font-semibold tracking-tight">Connection could not continue</h1>
              <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-[#64748b]">{error}</p>
              {billingUrl ? (
                <a
                  href={billingUrl}
                  className="mt-6 inline-flex rounded-full bg-[#111827] px-5 py-2.5 text-sm font-semibold text-white"
                >
                  Open Billing
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => { setScreen('loading'); void load(); }}
                  className="mt-6 rounded-full bg-[#111827] px-5 py-2.5 text-sm font-semibold text-white"
                >
                  Try again
                </button>
              )}
            </div>
          )}

          {screen === 'consent' && details && connection && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#64748b]">Permission request</p>
                {connection.mode === 'demo' && (
                  <span className="rounded-full border border-[#bfdbfe] bg-[#eff6ff] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.1em] text-[#2563eb]">
                    Read-only demo
                  </span>
                )}
              </div>
              <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-[-0.025em] sm:text-[35px]">
                Allow {details.client.name || 'this AI assistant'} to connect to {connection.company_name}?
              </h1>
              <p className="mt-3 text-[14px] leading-6 text-[#64748b]">
                Verified as <span className="font-medium text-[#334155]">{details.user.email}</span>.
                {connection.mode === 'demo'
                  ? ` Sample access${trialDate ? ` ends ${trialDate}` : ' lasts five days'} and cannot be renewed with this email.`
                  : ' The connection stays inside this EZFlow workspace.'}
              </p>

              {connection.mode === 'workspace' && (
                <div className="mt-7 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#1e293b]">Choose what this connection can access</h2>
                    <p className="mt-1 text-[12px] text-[#64748b]">
                      {selectedCapabilities.length} of {WORKSPACE_ACCESS.length} areas selected
                    </p>
                    {selectedCapabilities.length === 0 && (
                      <p className="mt-1 text-[12px] font-medium text-[#b45309]">
                        Select at least one area to continue.
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[12px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setSelectedCapabilities([...MCP_DEFAULT_WORKSPACE_CAPABILITIES])}
                      disabled={busy !== null}
                      className="text-[#2563eb] underline-offset-4 hover:underline disabled:opacity-50"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedCapabilities([])}
                      disabled={busy !== null}
                      className="text-[#64748b] underline-offset-4 hover:underline disabled:opacity-50"
                    >
                      Clear all
                    </button>
                  </div>
                </div>
              )}

              <div className={`${connection.mode === 'workspace' ? 'mt-3' : 'mt-7'} grid gap-2.5`}>
                {access.map(({ key, icon: Icon, label, detail }) => {
                  const enabled = connection.mode === 'demo' || selectedCapabilities.includes(key);
                  const card = (
                    <>
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-white shadow-sm ring-1 ring-black/[0.06] ${enabled ? '' : 'opacity-55'}`}>
                        <Icon className={`h-[18px] w-[18px] ${enabled ? 'text-[#334155]' : 'text-[#94a3b8]'}`} aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className={`text-sm font-semibold ${enabled ? 'text-[#111827]' : 'text-[#64748b]'}`}>{label}</div>
                        <div className="mt-0.5 text-[12px] leading-5 text-[#64748b]">{detail}</div>
                      </div>
                    </>
                  );
                  if (connection.mode === 'demo') {
                    return (
                      <div key={key} className="flex gap-3 rounded-[15px] border border-black/[0.07] bg-[#f8fafc] p-3.5">
                        {card}
                        <Check className="ml-auto mt-2 h-4 w-4 shrink-0 text-[#0f766e]" aria-hidden="true" />
                      </div>
                    );
                  }
                  return (
                    <label
                      key={key}
                      className={`flex cursor-pointer gap-3 rounded-[15px] border p-3.5 transition ${
                        enabled
                          ? 'border-[#bfdbfe] bg-[#f8fbff]'
                          : 'border-black/[0.07] bg-[#f8fafc] hover:border-black/[0.13]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => toggleCapability(key)}
                        disabled={busy !== null}
                        className="sr-only"
                        aria-label={`Allow access to ${label}`}
                      />
                      {card}
                      <span
                        aria-hidden="true"
                        className={`relative mt-1.5 h-6 w-11 shrink-0 rounded-full transition ${enabled ? 'bg-[#2563eb]' : 'bg-[#cbd5e1]'}`}
                      >
                        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${enabled ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className={`mt-5 rounded-[14px] border px-4 py-3 text-[12px] leading-5 ${
                connection.mode === 'demo'
                  ? 'border-[#bfdbfe] bg-[#eff6ff] text-[#315a8a]'
                  : 'border-[#b9e3dc] bg-[#effcf8] text-[#27635c]'
              }`}>
                {connection.mode === 'demo'
                  ? 'This connection can only read fictional sample data. It cannot see any real company workspace, create or update records, send documents, contact customers, or collect payments.'
                  : 'Only the areas switched on above will be available to this AI client. It still cannot delete records, send estimates or invoices, publish content, contact customers, collect payments, mark invoices paid, or enable live tracking.'}
              </div>

              {error && <ErrorNotice message={error} />}

              <div className="mt-7 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => void decide('deny')}
                  disabled={busy !== null}
                  className="rounded-full border border-black/[0.12] px-5 py-3 text-sm font-semibold text-[#475569] transition hover:bg-[#f8fafc] disabled:opacity-60"
                >
                  {busy === 'deny' ? 'Canceling…' : 'Cancel'}
                </button>
                <button
                  type="button"
                  onClick={() => void decide('approve')}
                  disabled={busy !== null || (connection.mode === 'workspace' && selectedCapabilities.length === 0)}
                  className="rounded-full bg-[#111827] px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#263244] disabled:opacity-60"
                >
                  {busy === 'approve'
                    ? 'Connecting…'
                    : connection.mode === 'demo'
                      ? 'Connect sample demo'
                      : 'Allow secure access'}
                </button>
              </div>

              <p className="mt-5 text-center text-[11px] leading-5 text-[#94a3b8]">
                OAuth 2.1 · Encrypted in transit · Access can be revoked from your AI assistant
              </p>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <div className="mt-4 rounded-[12px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-left text-[13px] leading-5 text-[#991b1b]">
      {message}
    </div>
  );
}
