import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileText,
  GitBranch,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { EASE_RESEND } from './motion';

interface DemoStep {
  id: number;
  short: string;
  title: string;
  detail: string;
  code?: string;
}

const DEMO_STEPS: DemoStep[] = [
  {
    id: 1,
    short: 'Received',
    title: 'Incident received',
    detail: 'Payload ingested with service context, severity SEV1, logs, and suspect commit SHA.',
    code: 'POST /api/incidents  →  201 Created  [payment-service · SEV1 · prod]',
  },
  {
    id: 2,
    short: 'Queued',
    title: 'Investigation begins',
    detail: 'State machine transitions incident to INVESTIGATING and opens authenticated stream.',
    code: 'WS /api/incidents/:id/stream  →  seq #1  INVESTIGATION_STARTED',
  },
  {
    id: 3,
    short: 'Log Triage',
    title: 'Log Triage activates',
    detail: 'Clusters recurring HTTP 500s and extracts exception stack frames with line provenance.',
    code: 'agent:log_triage  →  TimeoutError: db_pool exhausted (142 occurrences)',
  },
  {
    id: 4,
    short: 'Git Forensics',
    title: 'Git Forensics activates',
    detail: 'Matches recent commit diff touching pool timeout config against stack trace frames.',
    code: 'agent:git_forensics  →  commit a1b2c3d4  (-max_pool=40  +max_pool=4)',
  },
  {
    id: 5,
    short: 'Runbooks',
    title: 'Runbook Retrieval activates',
    detail: 'Ranks operational runbooks via lexical cosine similarity for documented recovery steps.',
    code: 'agent:runbook  →  match: runbooks/pg-pool-saturation.md (score 0.84)',
  },
  {
    id: 6,
    short: 'Evidence',
    title: 'Evidence is collected',
    detail: 'Immutable evidence records are linked by provenance ID across all three agents.',
    code: 'ev_log_01 · ev_trace_02 · ev_diff_03 · ev_runbook_04  (4 linked)',
  },
  {
    id: 7,
    short: 'Contradictions',
    title: 'Contradictions are checked',
    detail: 'Cross-checks timing, metric signals, and commit scope for conflicting evidence.',
    code: 'contradictions: 0 detected  ·  penalty: 0.00',
  },
  {
    id: 8,
    short: 'Confidence',
    title: 'Confidence score is calculated',
    detail: 'Deterministic weighted formula computes a reproducible score across six factors.',
    code: '0.27 + 0.18 + 0.18 + 0.09 − 0.00 − 0.02  =  0.70  (70% · HIGH)',
  },
  {
    id: 9,
    short: 'RCA',
    title: 'RCA is generated',
    detail: 'Separates observed facts, inferred facts, and remaining uncertainties with citations.',
    code: 'Hypothesis: Pool limit regression in a1b2c3d4 caused checkout 500 spike',
  },
  {
    id: 10,
    short: 'Approval',
    title: 'Remediation awaits human approval',
    detail: 'Proposed git revert passes command allowlist. Signed human decision required—no auto-execution.',
    code: 'git revert --no-edit a1b2c3d4  [ALLOWED_FOR_REVIEW · auto_execute: false]',
  },
];

export function InvestigationDemo() {
  const reduced = useReducedMotion();
  const [step, setStep] = useState(reduced ? 10 : 1);
  const [playing, setPlaying] = useState(!reduced);

  useEffect(() => {
    if (!playing || reduced) return;
    const timer = window.setInterval(() => {
      setStep((prev) => (prev >= DEMO_STEPS.length ? 1 : prev + 1));
    }, 2200);
    return () => window.clearInterval(timer);
  }, [playing, reduced]);

  const current = DEMO_STEPS[step - 1] ?? DEMO_STEPS[0];

  const getAgentState = (startStep: number, completeStep: number) => {
    if (step >= completeStep) return 'completed';
    if (step >= startStep) return 'running';
    return 'idle';
  };

  const agents = [
    {
      name: 'Log Triage',
      key: 'log_triage',
      icon: FileText,
      state: getAgentState(3, 6),
      note: step >= 6 ? '1 cluster · 2 evidence IDs' : step >= 3 ? 'Scanning error bursts…' : 'Waiting',
    },
    {
      name: 'Git Forensics',
      key: 'git_forensics',
      icon: GitBranch,
      state: getAgentState(4, 6),
      note: step >= 6 ? 'Commit a1b2c3d4 matched' : step >= 4 ? 'Correlating diff hunks…' : 'Waiting',
    },
    {
      name: 'Runbook Retrieval',
      key: 'runbook',
      icon: BookOpen,
      state: getAgentState(5, 6),
      note: step >= 6 ? 'pg-pool-saturation.md' : step >= 5 ? 'Scoring runbooks…' : 'Waiting',
    },
  ];

  const confidencePercent = step >= 8 ? 70 : step >= 6 ? 42 : step >= 3 ? 18 : 0;

  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden text-left">
      {/* Window chrome */}
      <div className="px-4 py-3 bg-[var(--bg-secondary)] hairline-b flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="hidden sm:flex items-center gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)]" />
          </div>
          <div className="text-xs font-mono text-[var(--text-primary)] truncate">
            payment-service · elevated HTTP 500s
          </div>
          <span className="hidden md:inline text-[11px] text-[var(--text-muted)]">
            Illustrative workflow
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            className="btn-ghost px-2.5 py-1 text-xs"
            aria-label={playing ? 'Pause walkthrough' : 'Play walkthrough'}
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{playing ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setStep(1);
              setPlaying(true);
            }}
            className="btn-ghost p-1.5"
            aria-label="Restart walkthrough"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 10-step scrubber */}
      <div className="px-4 py-2.5 hairline-b bg-[var(--bg-inset)] flex items-center gap-1 overflow-x-auto">
        {DEMO_STEPS.map((s) => {
          const active = s.id === step;
          const done = s.id < step;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setPlaying(false);
                setStep(s.id);
              }}
              className={`relative px-2.5 py-1 rounded-md text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'text-[var(--text-primary)] font-medium'
                  : done
                    ? 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="demo-step-pill"
                  transition={{ duration: 0.22, ease: EASE_RESEND }}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)]"
                />
              )}
              <span className="relative z-10 tabular-nums">
                {String(s.id).padStart(2, '0')} {s.short}
              </span>
            </button>
          );
        })}
      </div>

      {/* Main split panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
        {/* Left: Agent checks + confidence bar */}
        <div className="lg:col-span-5 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--text-primary)]">Forensic agents</span>
            <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
              Step {step} / {DEMO_STEPS.length}
            </span>
          </div>

          <div className="space-y-2">
            {agents.map((agent) => {
              const Icon = agent.icon;
              const isRunning = agent.state === 'running';
              const isDone = agent.state === 'completed';
              return (
                <div
                  key={agent.key}
                  className={`rounded-lg border px-3 py-2.5 flex items-center justify-between gap-3 transition-colors duration-200 ${
                    isRunning
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-inset)]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className="w-4 h-4 shrink-0"
                      style={{
                        color: isDone
                          ? 'var(--status-ok)'
                          : isRunning
                            ? 'var(--accent)'
                            : 'var(--text-muted)',
                      }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                        {agent.name}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                        {agent.note}
                      </div>
                    </div>
                  </div>
                  <span
                    className="text-[11px] font-mono shrink-0"
                    style={{
                      color: isDone
                        ? 'var(--status-ok)'
                        : isRunning
                          ? 'var(--accent)'
                          : 'var(--text-muted)',
                    }}
                  >
                    {isDone ? 'done' : isRunning ? 'active' : 'idle'}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Confidence meter */}
          <div className="pt-3 hairline-t space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">Deterministic confidence</span>
              <span className="font-mono font-medium tabular-nums text-[var(--text-primary)]">
                {confidencePercent}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
              <motion.div
                className="h-full rounded-full"
                initial={false}
                animate={{
                  width: `${confidencePercent}%`,
                  backgroundColor:
                    confidencePercent >= 70
                      ? 'var(--status-ok)'
                      : confidencePercent > 0
                        ? 'var(--accent)'
                        : 'var(--border-strong)',
                }}
                transition={{ duration: 0.45, ease: EASE_RESEND }}
              />
            </div>
          </div>

          {/* Final gate status */}
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              {step >= 10 ? (
                <ShieldCheck className="w-4 h-4 text-[var(--status-ok)] shrink-0" />
              ) : step >= 7 ? (
                <CheckCircle2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              )}
              <span className="truncate">
                {step >= 10
                  ? 'Awaiting signed human approval'
                  : step >= 7
                    ? 'Contradictions checked · 0 found'
                    : 'Gathering verifiable evidence'}
              </span>
            </div>
            <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
              auto: false
            </span>
          </div>
        </div>

        {/* Right: Active step detail + chronological feed */}
        <div className="lg:col-span-7 p-4 sm:p-5 flex flex-col justify-between gap-4 bg-[var(--code-bg)]">
          <AnimatePresence mode="wait">
            <motion.div
              key={current.id}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.22, ease: EASE_RESEND }}
              className="space-y-3"
            >
              <div className="flex items-center gap-2 text-xs font-mono text-[var(--text-muted)]">
                <span>Stage {String(current.id).padStart(2, '0')}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--text-primary)]">{current.short}</span>
              </div>
              <h3 className="text-base sm:text-lg font-semibold text-[var(--text-primary)] tracking-tight">
                {current.title}
              </h3>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed max-w-xl">
                {current.detail}
              </p>
              {current.code && (
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-mono text-[var(--text-primary)] overflow-x-auto whitespace-nowrap">
                  {current.code}
                </div>
              )}
            </motion.div>
          </AnimatePresence>

          {/* Completed trace */}
          <div className="pt-3 hairline-t space-y-1.5 max-h-40 overflow-y-auto">
            {DEMO_STEPS.slice(0, step).map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between gap-3 text-[11px] font-mono"
              >
                <span
                  className={
                    s.id === step
                      ? 'text-[var(--text-primary)] font-medium truncate'
                      : 'text-[var(--text-muted)] truncate'
                  }
                >
                  {String(s.id).padStart(2, '0')} · {s.title}
                </span>
                <span
                  className="shrink-0"
                  style={{
                    color: s.id === step ? 'var(--accent)' : 'var(--status-ok)',
                  }}
                >
                  {s.id === step ? 'current' : 'ok'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
