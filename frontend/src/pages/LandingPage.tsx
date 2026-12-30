import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  FileText,
  GitBranch,
  KeyRound,
  Lock,
  Moon,
  Scale,
  ShieldCheck,
  Sun,
  Terminal,
  Webhook,
} from 'lucide-react';
import { InvestigationDemo } from '../components/InvestigationDemo';
import { EASE_RESEND, Reveal } from '../components/motion';
import { BrandMark, CodePanel, Tooltip } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import type { PlanEntitlement } from '../types/saas';

const CAPABILITIES = [
  {
    icon: FileText,
    title: 'Log Triage',
    description: 'Clusters recurring exceptions, detects error bursts, and isolates stack frames with immutable evidence IDs.',
  },
  {
    icon: GitBranch,
    title: 'Git Forensics',
    description: 'Correlates recent commits and unified diffs directly against failing service paths and trace symbols.',
  },
  {
    icon: BookOpen,
    title: 'Runbook Retrieval',
    description: 'Scores internal runbooks with lexical cosine similarity to anchor hypotheses in documented procedures.',
  },
];

const WORKFLOW_STAGES = [
  { step: '01', title: 'Ingest', desc: 'REST API, UI, or HMAC-signed PagerDuty and Sentry webhooks.' },
  { step: '02', title: 'Investigate', desc: 'Parallel Log Triage, Git Forensics, and Runbook agents.' },
  { step: '03', title: 'Verify', desc: 'Cross-check contradictions and compute deterministic confidence.' },
  { step: '04', title: 'Approve', desc: 'Safety-checked remediation awaits explicit human sign-off.' },
];

const CONFIDENCE_WEIGHTS = [
  { label: 'Evidence support', weight: '+30%', value: 30, tone: 'var(--status-ok)' },
  { label: 'Temporal alignment', weight: '+20%', value: 20, tone: 'var(--accent)' },
  { label: 'Cross-agent correlation', weight: '+20%', value: 20, tone: 'var(--accent)' },
  { label: 'Runbook documentation', weight: '+10%', value: 10, tone: 'var(--status-ok)' },
  { label: 'Contradiction penalty', weight: '−15%', value: 15, tone: 'var(--status-crit)' },
  { label: 'Missing data penalty', weight: '−10%', value: 10, tone: 'var(--status-warn)' },
];

const SECURITY_ITEMS = [
  {
    icon: Lock,
    title: 'Multi-tenant isolation',
    desc: 'Every API route, WebSocket stream, and Firestore rule scopes data strictly to the authenticated organization.',
  },
  {
    icon: ShieldCheck,
    title: 'Command allowlist gate',
    desc: 'Blocks shell chaining, piping, substitution, and malformed git SHAs before any proposal reaches review.',
  },
  {
    icon: Webhook,
    title: 'HMAC-signed webhooks',
    desc: 'Verifies SHA-256 signatures, ±5 minute freshness windows, and replay nonces on inbound telemetry.',
  },
  {
    icon: KeyRound,
    title: 'Signed human approval',
    desc: 'SHA-256 hashed API keys and single-use HMAC approval tokens ensure no command executes silently.',
  },
];

export default function LandingPage() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const reduced = useReducedMotion();
  const [plans, setPlans] = useState<PlanEntitlement[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetch('/api/plans')
      .then((res) => (res.ok ? res.json() : { plans: [] }))
      .then((data: { plans?: PlanEntitlement[] }) => {
        if (Array.isArray(data.plans)) setPlans(data.plans);
      })
      .catch(() => {});
  }, []);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-instance.example.com';
  const mcpSnippet = `{
  "mcpServers": {
    "incident-commander": {
      "url": "${origin}/api/mcp",
      "headers": {
        "Authorization": "Bearer ic_YOUR_SCOPED_API_KEY"
      }
    }
  }
}`;

  const handleCopyMcp = async () => {
    try {
      await navigator.clipboard.writeText(mcpSnippet);
      setCopied(true);
      toast({ title: 'MCP config copied', tone: 'ok' });
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({ title: 'Copy failed', description: 'Select and copy the snippet manually.', tone: 'warn' });
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-x-clip">
      {/* Minimalist sticky header */}
      <header className="sticky top-0 z-40 h-14 bg-[var(--bg-canvas)]/85 backdrop-blur-md hairline-b">
        <div className="max-w-6xl mx-auto h-full px-5 sm:px-6 flex items-center justify-between gap-6">
          <Link to="/" className="flex items-center gap-2.5 text-[13px] font-semibold tracking-tight whitespace-nowrap shrink-0">
            <BrandMark size={20} />
            <span>Incident Commander</span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-[13px] text-[var(--text-secondary)]">
            <a href="#product" className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap">Product</a>
            <Link to="/docs" className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap">Documentation</Link>
            <a href="#pricing" className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap">Pricing</a>
            <a
              href="https://github.com/AryanTyronus/Incident-Commander"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--text-primary)] transition-colors whitespace-nowrap"
            >
              GitHub
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <Tooltip content={theme === 'dark' ? 'Light theme' : 'Dark theme'}>
              <button
                type="button"
                onClick={toggleTheme}
                className="p-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                aria-label="Toggle color theme"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
            </Tooltip>
            {user ? (
              <Link to="/dashboard" className="btn-primary py-1.5 px-3 text-xs">
                Open workspace
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn-ghost py-1.5 px-3 text-xs">
                  Sign in
                </Link>
                <Link to="/register" className="btn-primary py-1.5 px-3 text-xs">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero with subtle monochromatic lighting */}
      <section className="relative hero-ambient">
        <div className="absolute inset-0 subtle-grid-bg pointer-events-none" aria-hidden="true" />
        <div className="relative max-w-6xl mx-auto px-5 sm:px-6 pt-20 pb-16 sm:pt-28 sm:pb-24">
          <div className="max-w-3xl mx-auto text-center space-y-6">
            <motion.h1
              initial={reduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: EASE_RESEND }}
              className="text-4xl sm:text-5xl lg:text-[62px] font-semibold tracking-[-0.035em] leading-[1.06] text-[var(--text-primary)] text-balance"
            >
              Understand production failures. Find the real cause.
            </motion.h1>
            <motion.p
              initial={reduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.08, ease: EASE_RESEND }}
              className="text-base sm:text-lg text-[var(--text-secondary)] leading-relaxed max-w-2xl mx-auto"
            >
              An evidence-first incident investigation platform combining deterministic analysis, multi-agent forensics and human-controlled remediation.
            </motion.p>
            <motion.div
              initial={reduced ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.16, ease: EASE_RESEND }}
              className="flex flex-wrap items-center justify-center gap-3 pt-2"
            >
              <Link to={user ? '/dashboard' : '/register'} className="btn-primary py-2.5 px-5 text-sm">
                {user ? 'Open workspace' : 'Get started'}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href="https://github.com/AryanTyronus/Incident-Commander"
                target="_blank"
                rel="noreferrer"
                className="btn-secondary py-2.5 px-5 text-sm"
              >
                View on GitHub
              </a>
            </motion.div>
          </div>

          {/* Animated 10-stage workflow demonstration */}
          <motion.div
            initial={reduced ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.24, ease: EASE_RESEND }}
            className="mt-14 sm:mt-16"
          >
            <InvestigationDemo />
          </motion.div>
        </div>
      </section>

      {/* Product capabilities */}
      <section id="product" className="hairline-t">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-20 sm:py-24 space-y-12">
          <Reveal className="max-w-2xl space-y-3">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              Three specialized agents. One verifiable timeline.
            </h2>
            <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
              Instead of wrapping a generic chatbot around logs, Incident Commander preserves strict provenance links from raw evidence through root-cause analysis.
            </p>
          </Reveal>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {CAPABILITIES.map((cap, idx) => {
              const Icon = cap.icon;
              return (
                <Reveal key={cap.title} delay={idx * 0.06}>
                  <div className="h-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
                    <div className="w-9 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-secondary)] flex items-center justify-center text-[var(--text-primary)]">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">{cap.title}</h3>
                      <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                        {cap.description}
                      </p>
                    </div>
                  </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* Investigation workflow */}
      <section className="hairline-t bg-[var(--bg-secondary)]/45">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-20 sm:py-24 space-y-12">
          <Reveal className="max-w-2xl space-y-3">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              From alert to signed decision without guesswork.
            </h2>
            <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
              Every investigation progresses through deterministic stages backed by real WebSocket event streaming and persistent audit logs.
            </p>
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-xl overflow-hidden">
            {WORKFLOW_STAGES.map((stage, idx) => (
              <Reveal key={stage.step} delay={idx * 0.05} className="bg-[var(--bg-surface)] p-6 space-y-3">
                <div className="font-mono text-xs text-[var(--text-muted)] tabular-nums">{stage.step}</div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">{stage.title}</h3>
                <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">{stage.desc}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Deterministic confidence scoring */}
      <section className="hairline-t">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-20 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          <Reveal className="lg:col-span-5 space-y-4">
            <div className="inline-flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <Scale className="w-3.5 h-3.5" />
              <span>Deterministic scoring</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              Confidence you can actually audit.
            </h2>
            <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
              Every root-cause score follows the same explicit formula—rewarding linked evidence, temporal fit, correlation, and runbook support while penalizing contradictions and missing data.
            </p>
            <CodePanel label="confidence.ts">
              <pre className="p-4 text-xs font-mono text-[var(--text-primary)] leading-relaxed">
{`clamp(0, 1,
  support * 0.30
  + temporal * 0.20
  + correlation * 0.20
  + documentation * 0.10
  - contradiction * 0.15
  - missing_data * 0.10
)`}
              </pre>
            </CodePanel>
          </Reveal>

          <Reveal delay={0.08} className="lg:col-span-7 surface-card rounded-xl p-6 space-y-5">
            <div className="text-xs font-medium text-[var(--text-muted)]">Weight allocation</div>
            <div className="space-y-4">
              {CONFIDENCE_WEIGHTS.map((w) => (
                <div key={w.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-primary)] font-medium">{w.label}</span>
                    <span className="font-mono tabular-nums" style={{ color: w.tone }}>
                      {w.weight}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                    <motion.div
                      initial={reduced ? false : { width: 0 }}
                      whileInView={{ width: `${w.value * 2.8}%` }}
                      viewport={{ once: true, amount: 'some' }}
                      transition={{ duration: 0.6, ease: EASE_RESEND }}
                      className="h-full rounded-full"
                      style={{ backgroundColor: w.tone }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* Evidence-backed RCA + Human-approved remediation */}
      <section className="hairline-t bg-[var(--bg-secondary)]/45">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-20 sm:py-24 grid grid-cols-1 md:grid-cols-2 gap-6">
          <Reveal className="surface-card rounded-xl p-6 sm:p-7 space-y-4">
            <h3 className="text-lg font-semibold text-[var(--text-primary)]">Evidence-backed RCA</h3>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Every generated analysis clearly separates what was directly observed, what was inferred, what remains uncertain, and any conflicting evidence between sources.
            </p>
            <div className="pt-3 hairline-t space-y-2 text-xs font-mono text-[var(--text-secondary)]">
              <div className="flex items-center justify-between">
                <span>Observed facts</span>
                <span className="text-[var(--status-ok)]">cited</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Inferred facts</span>
                <span className="text-[var(--accent)]">labeled</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Uncertainties</span>
                <span className="text-[var(--status-warn)]">explicit</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Contradictions</span>
                <span className="text-[var(--status-crit)]">penalized</span>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.08} className="surface-card rounded-xl p-6 sm:p-7 space-y-4">
            <h3 className="text-lg font-semibold text-[var(--text-primary)]">Human-approved remediation</h3>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Remediation proposals pass a strict binary allowlist before appearing in the approval queue. Signing off records an audit token—production commands are never auto-executed.
            </p>
            <div className="pt-3 hairline-t space-y-2 text-xs font-mono text-[var(--text-secondary)]">
              <div className="flex items-center justify-between">
                <span>Shell chaining &amp; pipes</span>
                <span className="text-[var(--status-crit)]">blocked</span>
              </div>
              <div className="flex items-center justify-between">
                <span>git revert &lt;hex-sha&gt;</span>
                <span className="text-[var(--status-ok)]">allowed for review</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Approval token</span>
                <span className="text-[var(--text-primary)]">HMAC single-use</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Automatic execution</span>
                <span className="text-[var(--status-crit)]">disabled</span>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* MCP Agent Skill & Developer Experience */}
      <section className="hairline-t">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-20 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <Reveal className="lg:col-span-5 space-y-4">
            <div className="inline-flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <Terminal className="w-3.5 h-3.5" />
              <span>MCP &amp; Agent Skill</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              Same engine inside your coding agent.
            </h2>
            <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
              Connect Claude Code, Codex, or Cursor directly to <code className="font-mono text-xs text-[var(--text-primary)]">POST /api/mcp</code> using org-scoped API keys. All eight tools inherit the exact same RBAC and tenant isolation rules.
            </p>
            <div className="pt-1">
              <Link to="/docs" className="btn-secondary">
                Read MCP documentation
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </Reveal>

          <Reveal delay={0.08} className="lg:col-span-7">
            <CodePanel
              label="mcp-config.json"
              meta="JSON-RPC over HTTPS"
              actions={
                <button
                  type="button"
                  onClick={() => void handleCopyMcp()}
                  className="btn-ghost py-1 px-2 text-xs"
                  aria-label="Copy MCP configuration"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[var(--status-ok)]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              }
            >
              <pre className="p-4 text-xs font-mono text-[var(--text-primary)] leading-relaxed">
                {mcpSnippet}
              </pre>
            </CodePanel>
          </Reveal>
        </div>
      </section>

      {/* Security & Technical Architecture */}
      <section className="hairline-t bg-[var(--bg-secondary)]/45">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-20 sm:py-24 space-y-12">
          <Reveal className="max-w-2xl space-y-3">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              Engineered for high-trust operations.
            </h2>
            <p className="text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
              Multi-tenant SaaS security and predictable infrastructure primitives sit at the core of the platform.
            </p>
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {SECURITY_ITEMS.map((item, idx) => {
              const Icon = item.icon;
              return (
                <Reveal key={item.title} delay={idx * 0.05} className="surface-card rounded-xl p-5 space-y-3">
                  <Icon className="w-4 h-4 text-[var(--text-primary)]" />
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">{item.title}</h3>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{item.desc}</p>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="hairline-t">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-20 sm:py-24 space-y-12">
          <Reveal className="max-w-2xl space-y-3">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">Proposed workspace plans</h2>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Initial entitlement limits loaded live from the platform API. Live billing charges require connecting a Stripe account in your environment.
            </p>
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {plans.map((plan, idx) => (
              <Reveal key={plan.tier} delay={idx * 0.05}>
                <div className="h-full surface-card rounded-xl p-5 flex flex-col">
                  <div className="font-mono text-[11px] text-[var(--text-muted)]">{plan.tier}</div>
                  <h3 className="mt-2 text-base font-semibold text-[var(--text-primary)]">{plan.name}</h3>
                  <div className="mt-1 text-xs font-mono text-[var(--text-muted)]">{plan.monthly_price_note}</div>
                  <p className="mt-3 text-xs text-[var(--text-secondary)] leading-relaxed">{plan.audience}</p>
                  <ul className="mt-5 pt-4 hairline-t space-y-2 text-xs text-[var(--text-secondary)] flex-1">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[var(--status-ok)] shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Link
                    to={user ? '/billing' : '/register'}
                    className={`mt-6 w-full ${plan.tier === 'PRO' ? 'btn-primary' : 'btn-secondary'}`}
                  >
                    {user ? 'View usage' : 'Get started'}
                  </Link>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="hairline-t hero-ambient">
        <div className="max-w-4xl mx-auto px-5 sm:px-6 py-20 sm:py-28 text-center space-y-6">
          <Reveal className="space-y-4">
            <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-balance">
              Investigate incidents with clarity.
            </h2>
            <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-xl mx-auto leading-relaxed">
              Launch your isolated workspace in seconds or connect your coding agent through the authenticated MCP server.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link to={user ? '/dashboard' : '/register'} className="btn-primary py-2.5 px-5 text-sm">
                {user ? 'Open workspace' : 'Get started'}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link to="/docs" className="btn-secondary py-2.5 px-5 text-sm">
                Documentation
              </Link>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Minimal footer */}
      <footer className="hairline-t">
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-8 flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--text-muted)]">
          <div className="flex items-center gap-2">
            <BrandMark size={18} />
            <span className="font-medium text-[var(--text-primary)]">Incident Commander</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Link to="/docs" className="hover:text-[var(--text-primary)] transition-colors">Documentation</Link>
            <a
              href="https://github.com/AryanTyronus/Incident-Commander"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--text-primary)] transition-colors"
            >
              GitHub
            </a>
            <Link to="/login" className="hover:text-[var(--text-primary)] transition-colors">Sign in</Link>
            <Link to="/register" className="hover:text-[var(--text-primary)] transition-colors">Register</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
