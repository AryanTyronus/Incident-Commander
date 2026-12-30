import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };
import { getRepository } from './repository.ts';
import type { AuthContext, OrgRole } from './types.ts';

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      requestId?: string;
      rawBody?: string;
    }
  }
}

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID?.trim() || firebaseConfig.projectId,
    });

const adminAuth = getAuth(adminApp);

const isProduction = process.env.NODE_ENV === 'production';
export const REQUIRE_EMAIL_VERIFICATION =
  process.env.REQUIRE_EMAIL_VERIFICATION !== undefined
    ? process.env.REQUIRE_EMAIL_VERIFICATION === 'true'
    : isProduction;

const ROLE_WEIGHT: Record<OrgRole, number> = {
  VIEWER: 1,
  ENGINEER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function hasRole(actual: OrgRole, allowed: OrgRole[]): boolean {
  if (allowed.includes(actual)) return true;
  const minRequired = Math.min(...allowed.map((r) => ROLE_WEIGHT[r]));
  return ROLE_WEIGHT[actual] >= minRequired;
}

export type AuthVerifyResult =
  | { ok: true; context: AuthContext }
  | { ok: false; status: 401 | 403; code: string; detail: string };

export async function verifyBearerTokenDetailed(
  token: string,
  requestedOrgId?: string,
  options?: { allowUnverifiedEmail?: boolean },
): Promise<AuthVerifyResult> {
  const clean = token.trim();
  if (!clean) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Valid Bearer ID token or API key is required.',
    };
  }

  const repo = getRepository();

  // 1. Organization-scoped API keys for MCP / Agent Skill / CI integrations
  if (clean.startsWith('ic_')) {
    const keyRecord = await repo.lookupApiKey(clean);
    if (!keyRecord) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_API_KEY',
        detail: 'API key is invalid, expired, or has been revoked.',
      };
    }
    if (requestedOrgId && requestedOrgId !== keyRecord.org_id) {
      return {
        ok: false,
        status: 403,
        code: 'ORG_MISMATCH',
        detail: 'API key is not scoped to the requested organization.',
      };
    }
    return {
      ok: true,
      context: {
        uid: `apikey:${keyRecord.id}`,
        email: `api-key+${keyRecord.prefix}@org.local`,
        displayName: keyRecord.label,
        emailVerified: true,
        orgId: keyRecord.org_id,
        role: keyRecord.role,
        authType: 'api_key',
      },
    };
  }

  // 2. Firebase ID token verification (projectId-only init, no IAM required)
  try {
    const decoded = await adminAuth.verifyIdToken(clean);
    const uid = decoded.uid;
    const email = decoded.email ?? `${uid}@unknown.local`;
    const displayName =
      (typeof decoded.name === 'string' && decoded.name.trim()) ||
      email.split('@')[0] ||
      'Operator';
    const emailVerified = Boolean(decoded.email_verified);

    if (REQUIRE_EMAIL_VERIFICATION && !emailVerified && !options?.allowUnverifiedEmail) {
      return {
        ok: false,
        status: 403,
        code: 'EMAIL_NOT_VERIFIED',
        detail: 'Please verify your email address before accessing organization resources.',
      };
    }

    if (requestedOrgId) {
      const membership = await repo.getMember(requestedOrgId, uid);
      if (!membership) {
        return {
          ok: false,
          status: 403,
          code: 'ORG_MEMBERSHIP_REQUIRED',
          detail: 'You are not a member of the requested organization.',
        };
      }
      return {
        ok: true,
        context: {
          uid,
          email,
          displayName,
          emailVerified,
          orgId: requestedOrgId,
          role: membership.role,
          authType: 'firebase',
        },
      };
    }

    const { org, role } = await repo.ensureUserDefaultOrg({
      uid,
      email,
      displayName,
      emailVerified,
    });

    return {
      ok: true,
      context: {
        uid,
        email,
        displayName,
        emailVerified,
        orgId: org.id,
        role,
        authType: 'firebase',
      },
    };
  } catch {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_TOKEN',
      detail: 'Authentication token is invalid or expired.',
    };
  }
}

export async function verifyBearerToken(
  token: string,
  requestedOrgId?: string,
): Promise<AuthContext | null> {
  const result = await verifyBearerTokenDetailed(token, requestedOrgId);
  return result.ok ? result.context : null;
}

export async function resolveAuthContextDetailed(
  req: Request,
  options?: { allowUnverifiedEmail?: boolean },
): Promise<AuthVerifyResult> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      code: 'UNAUTHORIZED',
      detail: 'Valid Bearer ID token or API key is required.',
    };
  }
  const token = header.slice('Bearer '.length).trim();
  const requestedOrgId =
    typeof req.headers['x-org-id'] === 'string' && req.headers['x-org-id'].trim()
      ? req.headers['x-org-id'].trim()
      : undefined;
  return verifyBearerTokenDetailed(token, requestedOrgId, options);
}

export async function resolveAuthContext(req: Request): Promise<AuthContext | null> {
  const res = await resolveAuthContextDetailed(req);
  return res.ok ? res.context : null;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const result = await resolveAuthContextDetailed(req);
  if (!result.ok) {
    res.status(result.status).json({
      error: result.code,
      detail: result.detail,
      request_id: req.requestId,
    });
    return;
  }
  req.auth = result.context;
  next();
}

export function requireRole(...allowedRoles: OrgRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'UNAUTHORIZED', detail: 'Authentication required.' });
      return;
    }
    if (!hasRole(req.auth.role, allowedRoles)) {
      res.status(403).json({
        error: 'FORBIDDEN',
        detail: `Requires one of roles: ${allowedRoles.join(', ')}`,
      });
      return;
    }
    next();
  };
}

export async function authenticateWsToken(
  token: string | null,
  requestedOrgId?: string,
): Promise<AuthContext | null> {
  if (!token) return null;
  return verifyBearerToken(token, requestedOrgId);
}
