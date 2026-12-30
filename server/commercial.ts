import { safeFetch } from './security.ts';
import type { IntegrationProvider, IntegrationStatus, PlanTier, UsageLedgerRecord } from './types.ts';

export interface PlanEntitlement {
  tier: PlanTier;
  name: string;
  audience: string;
  monthly_price_note: string;
  max_investigations_per_month: number;
  max_members: number;
  max_integrations: number;
  retention_days: number;
  features: string[];
}

// Proposed commercial tiers (actual billing requires configuring STRIPE_SECRET_KEY).
export const PLAN_ENTITLEMENTS: Record<PlanTier, PlanEntitlement> = {
  FREE: {
    tier: 'FREE',
    name: 'Free',
    audience: 'For individual developers evaluating evidence-first triage',
    monthly_price_note: 'Proposed $0 / month',
    max_investigations_per_month: 20,
    max_members: 2,
    max_integrations: 2,
    retention_days: 30,
    features: [
      '20 investigations / month',
      'Log triage & deterministic RCA',
      '30-day investigation history',
      'MCP / Agent Skill API access',
    ],
  },
  PRO: {
    tier: 'PRO',
    name: 'Pro',
    audience: 'For engineers investigating production incidents weekly',
    monthly_price_note: 'Proposed custom / configurable via Stripe',
    max_investigations_per_month: 200,
    max_members: 5,
    max_integrations: 6,
    retention_days: 90,
    features: [
      '200 investigations / month',
      'Git forensics & runbook matching',
      '90-day investigation history',
      'Full webhook & Slack integration',
    ],
  },
  TEAM: {
    tier: 'TEAM',
    name: 'Team',
    audience: 'For SRE & engineering teams sharing incident workflows',
    monthly_price_note: 'Proposed per-seat / configurable via Stripe',
    max_investigations_per_month: 1000,
    max_members: 25,
    max_integrations: 12,
    retention_days: 365,
    features: [
      '1,000 investigations / month',
      'RBAC (Owner, Admin, Engineer, Viewer)',
      'Shared evidence provenance & audit trail',
      'Priority MCP & webhook quotas',
    ],
  },
  ENTERPRISE: {
    tier: 'ENTERPRISE',
    name: 'Enterprise',
    audience: 'For regulated organisations requiring strict governance',
    monthly_price_note: 'Custom contract',
    max_investigations_per_month: 10000,
    max_members: 500,
    max_integrations: 50,
    retention_days: 3650,
    features: [
      'Custom investigation & token limits',
      'Dedicated deployment & VPC isolation',
      'Signed approval tokens & compliance exports',
      'Dedicated support SLA',
    ],
  },
};

export interface BillingStatus {
  configured: boolean;
  provider: 'stripe' | null;
  checkout_available: boolean;
  portal_available: boolean;
  message: string;
}

export function getBillingStatus(): BillingStatus {
  const configured = Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_SECRET_KEY.trim());
  if (configured) {
    return {
      configured: true,
      provider: 'stripe',
      checkout_available: false,
      portal_available: false,
      message: 'STRIPE_SECRET_KEY is present, but Stripe webhook/checkout routes are not yet activated on this deployment.',
    };
  }
  return {
    configured: false,
    provider: null,
    checkout_available: false,
    portal_available: false,
    message: 'Billing is not configured on this server. Plan tiers are displayed for quota tracking only; no charges are processed.',
  };
}

export function evaluateUsageQuota(
  plan: PlanTier,
  usage: UsageLedgerRecord,
): { allowed: boolean; warning: string | null; percent_used: number; limit: number } {
  const entitlement = PLAN_ENTITLEMENTS[plan];
  const limit = entitlement.max_investigations_per_month;
  const pct = limit > 0 ? Math.round((usage.investigations_run / limit) * 100) : 0;
  if (usage.investigations_run >= limit) {
    return {
      allowed: false,
      warning: `Monthly investigation quota reached (${usage.investigations_run}/${limit}). Upgrade plan to continue.`,
      percent_used: 100,
      limit,
    };
  }
  if (pct >= 80) {
    return {
      allowed: true,
      warning: `Approaching monthly investigation limit (${usage.investigations_run}/${limit}, ${pct}%).`,
      percent_used: pct,
      limit,
    };
  }
  return { allowed: true, warning: null, percent_used: pct, limit };
}

/**
 * Real server-side integration verification adapters.
 * Never returns a fake CONNECTED status when no real upstream check succeeded.
 */
export async function verifyIntegrationConnection(params: {
  provider: IntegrationProvider;
  target: string;
  secret?: string;
}): Promise<{ ok: boolean; status: IntegrationStatus; error?: string }> {
  const { provider, target, secret } = params;

  if (!secret || !secret.trim()) {
    return {
      ok: false,
      status: 'NOT_CONFIGURED',
      error: 'No API token, webhook URL, or signing secret is configured on the server.',
    };
  }

  const cleanSecret = secret.trim();

  try {
    if (provider === 'github') {
      const cleanRepo = target.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '');
      if (!/^[a-zA-Z0-9_.\-]+\/[a-zA-Z0-9_.\-]+$/.test(cleanRepo)) {
        return { ok: false, status: 'ERROR', error: 'Target must be in owner/repo format.' };
      }
      const res = await safeFetch(
        `https://api.github.com/repos/${cleanRepo}`,
        {
          headers: {
            Authorization: `Bearer ${cleanSecret}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Incident-Commander',
          },
        },
        { allowedHosts: ['api.github.com'], timeoutMs: 6000 },
      );
      if (!res.ok) {
        return { ok: false, status: 'ERROR', error: `GitHub API returned HTTP ${res.status}.` };
      }
      return { ok: true, status: 'CONNECTED' };
    }

    if (provider === 'gitlab') {
      const cleanProject = target.trim().replace(/^https:\/\/gitlab\.com\//i, '').replace(/\/$/, '');
      if (!cleanProject || !/^[a-zA-Z0-9_.\-/]+$/.test(cleanProject)) {
        return {
          ok: false,
          status: 'VERIFICATION_REQUIRED',
          error: 'Secret stored. Provide a GitLab project path (namespace/project) to verify API access.',
        };
      }
      const res = await safeFetch(
        `https://gitlab.com/api/v4/projects/${encodeURIComponent(cleanProject)}`,
        {
          headers: {
            'PRIVATE-TOKEN': cleanSecret,
            'User-Agent': 'Incident-Commander',
          },
        },
        { allowedHosts: ['gitlab.com'], timeoutMs: 6000 },
      );
      if (!res.ok) {
        return { ok: false, status: 'ERROR', error: `GitLab API returned HTTP ${res.status}.` };
      }
      return { ok: true, status: 'CONNECTED' };
    }

    if (provider === 'sentry') {
      const orgSlug = target.trim();
      if (!/^[a-zA-Z0-9_\-]+$/.test(orgSlug)) {
        return { ok: false, status: 'ERROR', error: 'Target must be a valid Sentry organisation slug.' };
      }
      const res = await safeFetch(
        `https://sentry.io/api/0/organizations/${orgSlug}/`,
        {
          headers: { Authorization: `Bearer ${cleanSecret}` },
        },
        { allowedHosts: ['sentry.io'], timeoutMs: 6000 },
      );
      if (!res.ok) {
        return { ok: false, status: 'ERROR', error: `Sentry API returned HTTP ${res.status}.` };
      }
      return { ok: true, status: 'CONNECTED' };
    }

    if (provider === 'datadog') {
      const allowedSites = new Set(['datadoghq.com', 'datadoghq.eu', 'us3.datadoghq.com', 'us5.datadoghq.com']);
      const requestedSite = target.trim().toLowerCase() || 'datadoghq.com';
      const site = allowedSites.has(requestedSite) ? requestedSite : 'datadoghq.com';
      const apiHost = `api.${site}`;
      const res = await safeFetch(
        `https://${apiHost}/api/v1/validate`,
        {
          headers: {
            'DD-API-KEY': cleanSecret,
            'User-Agent': 'Incident-Commander',
          },
        },
        { allowedHosts: [apiHost], timeoutMs: 6000 },
      );
      if (!res.ok) {
        return { ok: false, status: 'ERROR', error: `Datadog API returned HTTP ${res.status}.` };
      }
      return { ok: true, status: 'CONNECTED' };
    }

    if (provider === 'slack') {
      const res = await safeFetch(
        cleanSecret,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: `Incident-Commander connection test for target "${target || 'default'}".`,
          }),
        },
        { allowedHosts: ['hooks.slack.com'], timeoutMs: 6000 },
      );
      if (!res.ok) {
        return { ok: false, status: 'ERROR', error: `Slack webhook returned HTTP ${res.status}.` };
      }
      return { ok: true, status: 'CONNECTED' };
    }

    if (provider === 'pagerduty') {
      // Webhook signing secrets cannot be verified over REST; require an explicit signed delivery.
      return {
        ok: false,
        status: 'VERIFICATION_REQUIRED',
        error: 'Webhook signing secret saved. Connection will remain unverified until a valid signed PagerDuty webhook event is received.',
      };
    }

    return { ok: false, status: 'NOT_CONFIGURED', error: 'Unsupported provider.' };
  } catch (err) {
    return {
      ok: false,
      status: 'ERROR',
      error: err instanceof Error ? err.message : 'Integration verification failed.',
    };
  }
}
