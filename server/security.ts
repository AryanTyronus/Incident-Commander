import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { RemediationRisk } from './types.ts';

// Unified minimum secret length (32+ characters) across startup, /ready, and token signing.
// In production, missing or short APPROVAL_SIGNING_SECRET fails closed immediately (no ephemeral fallback).
let cachedEphemeralSecret: string | null = null;
export const MIN_SECRET_LENGTH = 32;

export function getApprovalSigningSecret(): string {
  const configured = process.env.APPROVAL_SIGNING_SECRET?.trim();
  if (configured && configured.length >= MIN_SECRET_LENGTH) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `APPROVAL_SIGNING_SECRET (>= ${MIN_SECRET_LENGTH} characters) is required in production.`,
    );
  }
  if (!cachedEphemeralSecret) {
    cachedEphemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return cachedEphemeralSecret;
}

export function validateProductionSecrets(): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  const encKey = process.env.ENCRYPTION_KEY?.trim() ?? '';
  const signingSecret = process.env.APPROVAL_SIGNING_SECRET?.trim() ?? '';
  if (encKey.length < MIN_SECRET_LENGTH) {
    missing.push(`ENCRYPTION_KEY (>= ${MIN_SECRET_LENGTH} chars)`);
  }
  if (signingSecret.length < MIN_SECRET_LENGTH) {
    missing.push(`APPROVAL_SIGNING_SECRET (>= ${MIN_SECRET_LENGTH} chars)`);
  }
  return { ok: missing.length === 0, missing };
}

const USED_WEBHOOK_NONCES = new Map<string, number>();
const USED_APPROVAL_TOKENS = new Set<string>();
const MAX_NONCE_AGE_MS = 5 * 60 * 1000;
const MAX_NONCE_ENTRIES = 20_000;

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function hashContent(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function generateApiKey(): { rawKey: string; prefix: string; hash: string } {
  const token = crypto.randomBytes(24).toString('base64url');
  const rawKey = `ic_${token}`;
  return {
    rawKey,
    prefix: rawKey.slice(0, 10),
    hash: hashApiKey(rawKey),
  };
}

export function generateInvitationToken(): { rawToken: string; hash: string } {
  const rawToken = `inv_${crypto.randomBytes(24).toString('base64url')}`;
  return { rawToken, hash: hashToken(rawToken) };
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString('hex')}`;
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function computeWebhookSignature(secret: string, timestamp: string, rawBody: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
}

export function computeRawBodyHmac(secret: string, rawBody: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function claimLocalReplay(replayKey: string, now: number): boolean {
  if (USED_WEBHOOK_NONCES.size > MAX_NONCE_ENTRIES) {
    for (const [nonce, expiresAt] of USED_WEBHOOK_NONCES) {
      if (expiresAt <= now) USED_WEBHOOK_NONCES.delete(nonce);
    }
    if (USED_WEBHOOK_NONCES.size > MAX_NONCE_ENTRIES) {
      const oldest = USED_WEBHOOK_NONCES.keys().next().value;
      if (oldest) USED_WEBHOOK_NONCES.delete(oldest);
    }
  }
  const existing = USED_WEBHOOK_NONCES.get(replayKey);
  if (existing && existing > now) return false;
  USED_WEBHOOK_NONCES.set(replayKey, now + MAX_NONCE_AGE_MS);
  return true;
}

/**
 * Verifies webhook signatures supporting:
 * - Generic Incident Commander: `X-IC-Signature` + `X-IC-Timestamp` (HMAC-SHA256 of `${ts}.${rawBody}`)
 * - PagerDuty v3: `X-PagerDuty-Signature: v1=<hex>,v1=<hex>` (HMAC-SHA256 of rawBody)
 * - Sentry: `Sentry-Hook-Signature: <hex>` (HMAC-SHA256 of rawBody)
 */
export function verifyWebhookRequest(params: {
  provider?: 'PAGERDUTY' | 'SENTRY' | 'GENERIC';
  secret: string | undefined;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
  rawBody: string;
  requireSignature: boolean;
  skipLocalReplay?: boolean;
}): { ok: true; replayKey: string } | { ok: false; reason: string; status: number } {
  const {
    provider = 'GENERIC',
    secret,
    signatureHeader,
    timestampHeader,
    rawBody,
    requireSignature,
    skipLocalReplay = false,
  } = params;

  if (!secret) {
    if (requireSignature) {
      return { ok: false, reason: 'Webhook signing secret is not configured for this endpoint', status: 503 };
    }
    return { ok: true, replayKey: `unsigned:${hashContent(rawBody)}` };
  }

  if (!signatureHeader || !signatureHeader.trim()) {
    return { ok: false, reason: 'Missing webhook signature header', status: 401 };
  }

  const now = Date.now();
  let matchedSig = '';
  let replayKey = '';

  // Provider-native raw-body HMAC (no custom timestamp header required)
  if (!timestampHeader && (provider === 'PAGERDUTY' || provider === 'SENTRY')) {
    const expected = computeRawBodyHmac(secret, rawBody).toLowerCase();
    const candidates = signatureHeader
      .split(',')
      .map((part) => part.trim().replace(/^(sha256=|v1=)/i, '').toLowerCase())
      .filter(Boolean);
    matchedSig = candidates.find((c) => timingSafeEqualHex(c, expected)) ?? '';
    if (!matchedSig) {
      return { ok: false, reason: `Invalid ${provider} webhook HMAC signature`, status: 401 };
    }
    replayKey = `${provider}:${hashContent(`${matchedSig}:${rawBody}`)}`;
  } else {
    if (!timestampHeader) {
      return { ok: false, reason: 'Missing webhook signature or timestamp header', status: 401 };
    }
    const tsNum = Number(timestampHeader);
    if (!Number.isFinite(tsNum) || tsNum <= 0) {
      return { ok: false, reason: 'Invalid webhook timestamp header', status: 400 };
    }
    const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;
    if (Math.abs(now - tsMs) > MAX_NONCE_AGE_MS) {
      return { ok: false, reason: 'Webhook timestamp outside allowed freshness window', status: 401 };
    }
    const cleanSig = signatureHeader.replace(/^(sha256=|v1=)/i, '').trim().toLowerCase();
    const expected = computeWebhookSignature(secret, timestampHeader, rawBody).toLowerCase();
    if (!timingSafeEqualHex(cleanSig, expected)) {
      return { ok: false, reason: 'Invalid webhook HMAC signature', status: 401 };
    }
    matchedSig = cleanSig;
    replayKey = `${provider}:${timestampHeader}:${matchedSig}`;
  }

  if (!skipLocalReplay && !claimLocalReplay(replayKey, now)) {
    return { ok: false, reason: 'Duplicate webhook delivery (replay detected)', status: 409 };
  }

  return { ok: true, replayKey };
}

// Strict command-specific argument schemas (never rely solely on blocklists).
const FORBIDDEN_CONTROL_CHARS = /[\x00-\x1f\x7f]/;
const FORBIDDEN_SHELL_OPS = /(&&|\|\||[|;&><`$]|\$\(|\.\.|\r|\n)/;
const SAFE_K8S_NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/i;
const SAFE_GIT_SHA = /^[a-f0-9]{7,40}$/i;
const SAFE_SERVICE_UNIT = /^[a-zA-Z0-9_.@-]{1,80}$/;

export function isValidGitCommitHash(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value !== value.trim()) return false;
  return SAFE_GIT_SHA.test(value);
}

const SAFE_K8S_RESOURCES = new Set(['pods', 'pod', 'po', 'deployments', 'deployment', 'deploy', 'services', 'service', 'svc', 'events', 'replicasets', 'nodes']);
const SAFE_K8S_FLAGS = new Set(['-n', '--namespace', '--tail', '--since', '--previous']);
const SAFE_GIT_REVERT_FLAGS = new Set(['--no-edit']);

export interface CommandValidationResult {
  allowed: boolean;
  risk_level: RemediationRisk;
  reasons: string[];
}

function validateTokenizedCommand(parts: string[]): { ok: boolean; reason?: string; note?: string } {
  const binary = (parts[0] ?? '').toLowerCase();
  const subcommand = (parts[1] ?? '').toLowerCase();
  const args = parts.slice(2);

  if (binary === 'git') {
    if (subcommand === 'revert') {
      // Only allow `git revert [--no-edit] <hex-sha>`
      if (args.length === 0 || args.length > 2) {
        return { ok: false, reason: 'git revert must specify only optional --no-edit and a single hex commit SHA.' };
      }
      const flags = args.slice(0, -1);
      const sha = args[args.length - 1];
      if (flags.some((f) => !SAFE_GIT_REVERT_FLAGS.has(f))) {
        return { ok: false, reason: 'Unsafe or unsupported flag passed to git revert.' };
      }
      if (!isValidGitCommitHash(sha)) {
        return { ok: false, reason: 'git revert requires a validated hexadecimal commit SHA (7-40 hex chars).' };
      }
      return { ok: true, note: 'Requires explicit human authorization (display-only; never auto-executed).' };
    }

    if (subcommand === 'status') {
      if (args.length > 0 && args.some((a) => a !== '--short' && a !== '-s')) {
        return { ok: false, reason: 'Unsafe argument passed to git status.' };
      }
      return { ok: true };
    }

    if (subcommand === 'show' || subcommand === 'diff' || subcommand === 'log') {
      for (const a of args) {
        if (a.startsWith('-')) {
          if (!/^(-n|--oneline|--stat|--name-only)$/.test(a)) {
            return { ok: false, reason: `Unsafe flag '${a}' passed to git ${subcommand}.` };
          }
          continue;
        }
        if (!SAFE_GIT_SHA.test(a) && !/^[0-9]{1,4}$/.test(a)) {
          return { ok: false, reason: `Unsafe ref or argument '${a}' passed to git ${subcommand}.` };
        }
      }
      return { ok: true };
    }

    return { ok: false, reason: `git subcommand '${subcommand}' is outside the approved allowlist.` };
  }

  if (binary === 'kubectl') {
    if (subcommand === 'get' || subcommand === 'describe') {
      if (args.length === 0) return { ok: false, reason: `kubectl ${subcommand} requires a resource type.` };
      const resource = args[0].toLowerCase();
      if (!SAFE_K8S_RESOURCES.has(resource)) {
        return { ok: false, reason: `kubectl resource '${resource}' is outside the approved allowlist.` };
      }
      for (let i = 1; i < args.length; i += 1) {
        const a = args[i];
        if (a.startsWith('-')) {
          if (!SAFE_K8S_FLAGS.has(a)) return { ok: false, reason: `Unsafe kubectl flag '${a}'.` };
          i += 1;
          if (!args[i] || !SAFE_K8S_NAME.test(args[i])) {
            return { ok: false, reason: `Invalid value for flag '${a}'.` };
          }
        } else if (!SAFE_K8S_NAME.test(a)) {
          return { ok: false, reason: `Unsafe kubectl target '${a}'.` };
        }
      }
      return { ok: true };
    }

    if (subcommand === 'logs') {
      if (args.length === 0) return { ok: false, reason: 'kubectl logs requires a pod or deployment name.' };
      for (let i = 0; i < args.length; i += 1) {
        const a = args[i];
        if (a.startsWith('-')) {
          if (a === '--previous') continue;
          if (!SAFE_K8S_FLAGS.has(a)) return { ok: false, reason: `Unsafe kubectl logs flag '${a}'.` };
          i += 1;
          if (!args[i] || !/^[a-zA-Z0-9._-]+$/.test(args[i])) {
            return { ok: false, reason: `Invalid value for flag '${a}'.` };
          }
        } else if (!SAFE_K8S_NAME.test(a)) {
          return { ok: false, reason: `Unsafe kubectl logs target '${a}'.` };
        }
      }
      return { ok: true };
    }

    if (subcommand === 'rollout') {
      const action = (args[0] ?? '').toLowerCase();
      if (action !== 'status' && action !== 'history') {
        return { ok: false, reason: `kubectl rollout '${action}' is blocked (read-only status/history only).` };
      }
      const target = args[1] ?? '';
      if (!/^deployment\/[a-z0-9-]+$/i.test(target)) {
        return { ok: false, reason: 'kubectl rollout requires deployment/<name> target.' };
      }
      return { ok: true };
    }

    return { ok: false, reason: `kubectl subcommand '${subcommand}' is outside the approved allowlist.` };
  }

  if (binary === 'systemctl') {
    if (subcommand !== 'status' || args.length !== 1 || !SAFE_SERVICE_UNIT.test(args[0])) {
      return { ok: false, reason: 'Only `systemctl status <unit>` is allowed.' };
    }
    return { ok: true };
  }

  return { ok: false, reason: `Command '${binary}' is outside the approved allowlist.` };
}

export function validateRemediationCommands(
  commands: string[],
  proposalType: string,
): CommandValidationResult {
  const reasons: string[] = [];
  let risk: RemediationRisk =
    proposalType === 'ROLLBACK'
      ? RemediationRisk.HIGH
      : proposalType === 'PATCH'
        ? RemediationRisk.MEDIUM
        : RemediationRisk.LOW;

  if (commands.length === 0) {
    return { allowed: true, risk_level: risk, reasons };
  }

  let allowed = true;
  for (const raw of commands) {
    if (typeof raw !== 'string') {
      allowed = false;
      risk = RemediationRisk.CRITICAL;
      reasons.push('Non-string command rejected.');
      continue;
    }

    if (FORBIDDEN_CONTROL_CHARS.test(raw) || raw.includes('\n') || raw.includes('\r')) {
      allowed = false;
      risk = RemediationRisk.CRITICAL;
      reasons.push('Blocked control character or newline injection in command.');
      continue;
    }

    const cmd = raw.trim();
    if (!cmd) continue;

    if (FORBIDDEN_SHELL_OPS.test(cmd)) {
      allowed = false;
      risk = RemediationRisk.CRITICAL;
      reasons.push('Blocked unsafe shell operator, redirection, substitution, or traversal in command.');
      continue;
    }

    if (/['"\\]/.test(cmd)) {
      allowed = false;
      risk = RemediationRisk.CRITICAL;
      reasons.push('Quotes and escape sequences are not permitted in structured command templates.');
      continue;
    }

    const parts = cmd.split(/\s+/);
    const check = validateTokenizedCommand(parts);
    if (!check.ok) {
      allowed = false;
      risk = RemediationRisk.CRITICAL;
      reasons.push(check.reason ?? 'Command rejected by strict argument validator.');
      continue;
    }
    if (check.note) reasons.push(check.note);
  }

  return { allowed, risk_level: risk, reasons };
}

export function issueApprovalToken(params: {
  orgId: string;
  incidentId?: string;
  remediationId: string;
  actorUid: string;
  ttlSeconds?: number;
}): { token: string; tokenId: string; tokenHash: string; expiresAt: string } {
  const tokenId = crypto.randomUUID();
  const expiresAtMs = Date.now() + (params.ttlSeconds ?? 900) * 1000;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const payload = Buffer.from(
    JSON.stringify({
      jti: tokenId,
      orgId: params.orgId,
      incidentId: params.incidentId ?? '',
      remediationId: params.remediationId,
      actorUid: params.actorUid,
      exp: expiresAtMs,
    }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getApprovalSigningSecret()).update(payload).digest('base64url');
  const token = `${payload}.${sig}`;
  return { token, tokenId, tokenHash: hashToken(token), expiresAt };
}

export function verifyApprovalToken(
  token: string,
  expected?: { orgId?: string; incidentId?: string; remediationId?: string; actorUid?: string },
): {
  valid: boolean;
  status?: number;
  reason?: string;
  jti?: string;
  orgId?: string;
  incidentId?: string;
  remediationId?: string;
  actorUid?: string;
  exp?: number;
} {
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false, status: 401, reason: 'Malformed approval token' };
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getApprovalSigningSecret())
    .update(payload)
    .digest('base64url');
  if (!timingSafeEqualHex(sig, expectedSig)) {
    return { valid: false, status: 401, reason: 'Invalid approval token signature' };
  }
  let parsed: {
    jti: string;
    orgId: string;
    incidentId?: string;
    remediationId: string;
    actorUid: string;
    exp: number;
  };
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, status: 401, reason: 'Malformed approval token payload' };
  }
  if (!parsed.jti || !parsed.orgId || !parsed.remediationId || !parsed.actorUid || typeof parsed.exp !== 'number') {
    return { valid: false, status: 401, reason: 'Incomplete approval token claims' };
  }
  if (Date.now() > parsed.exp) return { valid: false, status: 410, reason: 'Approval token expired' };
  if (USED_APPROVAL_TOKENS.has(parsed.jti)) {
    return { valid: false, status: 409, reason: 'Approval token already consumed' };
  }

  if (expected?.orgId && parsed.orgId !== expected.orgId) {
    return { valid: false, status: 403, reason: 'Approval token organization mismatch' };
  }
  if (expected?.incidentId && parsed.incidentId !== expected.incidentId) {
    return { valid: false, status: 403, reason: 'Approval token incident mismatch' };
  }
  if (expected?.remediationId && parsed.remediationId !== expected.remediationId) {
    return { valid: false, status: 403, reason: 'Approval token proposal mismatch' };
  }
  if (expected?.actorUid !== undefined && parsed.actorUid !== expected.actorUid) {
    return { valid: false, status: 403, reason: 'Approval token actor mismatch' };
  }

  return {
    valid: true,
    jti: parsed.jti,
    orgId: parsed.orgId,
    incidentId: parsed.incidentId,
    remediationId: parsed.remediationId,
    actorUid: parsed.actorUid,
    exp: parsed.exp,
  };
}

export function consumeApprovalToken(jti: string): void {
  USED_APPROVAL_TOKENS.add(jti);
}

// Bounded per-key sliding window rate limiter
export function createRateLimiter(maxRequests: number, windowMs: number, maxBuckets = 10_000) {
  const buckets = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now();
    if (buckets.size > maxBuckets) {
      for (const [k, hist] of buckets) {
        const recent = hist.filter((ts) => now - ts < windowMs);
        if (recent.length === 0) buckets.delete(k);
        else buckets.set(k, recent);
      }
      if (buckets.size > maxBuckets) {
        const oldest = buckets.keys().next().value;
        if (oldest) buckets.delete(oldest);
      }
    }
    const history = (buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      buckets.set(key, history);
      return false;
    }
    history.push(now);
    buckets.set(key, history);
    return true;
  };
}

// Hardened IP classification for SSRF defense
export function isBlockedIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');

  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice('::ffff:'.length);
    if (net.isIPv4(tail)) return isBlockedIpAddress(tail);
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const mappedV4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isBlockedIpAddress(mappedV4);
      }
    }
    return true;
  }

  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // Link-local / cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      a >= 224 // Multicast & reserved
    );
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // fc00::/7 (unique-local), fe80::/10 (link-local), ff00::/8 (multicast)
    if (/^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(ip)) return true;
    return false;
  }

  return false;
}

export function assertSafeOutboundUrl(
  rawUrl: string,
  allowedHosts: string[],
  options?: { allowHttp?: boolean; allowPrivate?: boolean },
): URL {
  const parsed = new URL(rawUrl);
  const allowHttp = options?.allowHttp === true;
  const allowPrivate = options?.allowPrivate === true;

  if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
    throw new Error('Only HTTPS integration URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded URL credentials are not permitted.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowPrivate) {
    if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      throw new Error('Private or loopback destination addresses are blocked.');
    }
    if ((net.isIPv4(hostname) || net.isIPv6(hostname)) && isBlockedIpAddress(hostname)) {
      throw new Error('Private or loopback destination addresses are blocked.');
    }
  }
  if (
    allowedHosts.length > 0 &&
    !allowedHosts.some((h) => hostname === h.toLowerCase() || hostname.endsWith(`.${h.toLowerCase()}`))
  ) {
    throw new Error(`Destination host '${hostname}' is not in the integration allowlist.`);
  }
  return parsed;
}

/**
 * Full DNS-resolving SSRF guard protecting against DNS rebinding and numeric/IPv6 bypasses.
 */
export async function assertSafeOutboundUrlAsync(
  rawUrl: string,
  allowedHosts: string[],
  options?: { allowHttp?: boolean; allowPrivate?: boolean },
): Promise<URL> {
  const parsed = assertSafeOutboundUrl(rawUrl, allowedHosts, options);
  if (options?.allowPrivate) return parsed;
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(hostname) || net.isIPv6(hostname)) {
    if (isBlockedIpAddress(hostname)) {
      throw new Error('Private or loopback destination addresses are blocked.');
    }
    return parsed;
  }
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (records.length === 0) {
    throw new Error(`Could not resolve destination host '${hostname}'.`);
  }
  for (const rec of records) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error(`Destination host '${hostname}' resolved to a blocked private/internal IP address.`);
    }
  }
  return parsed;
}

/**
 * Executes an outbound fetch while rejecting unsafe redirects at every hop.
 */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit,
  options: { allowedHosts: string[]; allowHttp?: boolean; allowPrivate?: boolean; maxRedirects?: number; timeoutMs?: number },
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 3;
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const safeUrl = await assertSafeOutboundUrlAsync(currentUrl, options.allowedHosts, {
      allowHttp: options.allowHttp,
      allowPrivate: options.allowPrivate,
    });
    const res = await fetch(safeUrl.toString(), {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 6000),
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return res;
      if (hop === maxRedirects) {
        throw new Error('Too many redirects during outbound request.');
      }
      currentUrl = new URL(location, safeUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Redirect limit exceeded.');
}

const SENSITIVE_KEY_RE = /token|secret|password|authorization|api_?key|cookie|credential|dsn|private_?key/i;

export function redactSensitiveText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:ic|whsec|ghp|gho|sntrys|glpat|sk|xoxb|xoxp|AKIA)[_-]?[A-Za-z0-9]{10,}\b/gi, '[REDACTED]')
    .replace(/https:\/\/hooks\.slack\.com\/services\/[^\s"']+/gi, 'https://hooks.slack.com/services/[REDACTED]');
}

export function redactForLog(value: unknown): unknown {
  if (typeof value === 'string') {
    if (
      value.startsWith('Bearer ') ||
      value.startsWith('ic_') ||
      value.startsWith('whsec_') ||
      value.startsWith('ghp_') ||
      value.startsWith('inv_')
    ) {
      return '[REDACTED]';
    }
    const clean = redactSensitiveText(value);
    return clean.length > 240 ? `${clean.slice(0, 240)}...` : clean;
  }
  if (Array.isArray(value)) return value.map(redactForLog);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : redactForLog(v);
    }
    return out;
  }
  return value;
}
