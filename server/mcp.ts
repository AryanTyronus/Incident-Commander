import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { startInvestigation } from './agents.ts';
import { analyzeIncident } from './analysis.ts';
import { hasRole } from './auth.ts';
import { evaluateUsageQuota } from './commercial.ts';
import { getRepository } from './repository.ts';
import { isValidGitCommitHash, issueApprovalToken } from './security.ts';
import {
  ApprovalStatus,
  IncidentSeverity,
  IncidentSource,
  IncidentStatus,
  InvalidTransitionError,
  RemediationStatus,
  SourceType,
} from './types.ts';

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

const ListIncidentsArgs = z.object({
  limit: z.number().int().min(1).max(100).optional().default(25),
});

const CreateIncidentArgs = z.object({
  title: z.string().trim().min(1).max(200),
  service: z.string().trim().min(1).max(120),
  environment: z.enum(['production', 'staging', 'development']).optional().default('production'),
  severity: z.enum(['SEV1', 'SEV2', 'SEV3', 'SEV4']).optional().default(IncidentSeverity.SEV2),
  description: z.string().max(4000).optional().default(''),
  logs: z.string().max(50_000).optional(),
  stack_traces: z.array(z.string().max(10_000)).max(20).optional().default([]),
});

const AddEvidenceArgs = z.object({
  incident_id: z.string().trim().min(1).max(128),
  source_type: z.enum(['LOG', 'STACK_TRACE', 'GIT_COMMIT', 'GIT_DIFF', 'RUNBOOK', 'POSTMORTEM']),
  source_reference: z.string().trim().min(1).max(240),
  content: z.string().min(1).max(100_000),
  timestamp: z.string().datetime().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

const IncidentIdArgs = z.object({
  incident_id: z.string().trim().min(1).max(128),
});

const ApproveRemediationArgs = z.object({
  remediation_id: z.string().trim().min(1).max(128),
  reason: z.string().trim().max(500).optional(),
});

const RejectRemediationArgs = z.object({
  remediation_id: z.string().trim().min(1).max(128),
  reason: z.string().trim().max(500).optional(),
});

export const MCP_TOOLS = [
  {
    name: 'list_incidents',
    description: 'List incidents belonging to the authenticated organization. Role: VIEWER+.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max incidents to return (1-100)' },
      },
    },
  },
  {
    name: 'create_incident',
    description:
      'Create a new incident with optional initial log lines and stack traces (each log and stack trace is persisted as evidence returned by get_evidence). Role: ENGINEER+.',
    inputSchema: {
      type: 'object',
      required: ['title', 'service'],
      properties: {
        title: { type: 'string' },
        service: { type: 'string' },
        environment: { type: 'string', enum: ['production', 'staging', 'development'] },
        severity: { type: 'string', enum: ['SEV1', 'SEV2', 'SEV3', 'SEV4'] },
        description: { type: 'string' },
        logs: { type: 'string' },
        stack_traces: { type: 'array', items: { type: 'string' } },
      },
    },
  },
  {
    name: 'add_evidence',
    description:
      'Attach forensic evidence (LOG, STACK_TRACE, GIT_COMMIT, GIT_DIFF, RUNBOOK, or POSTMORTEM) to an existing incident with provenance metadata and content-hash deduplication. Role: ENGINEER+.',
    inputSchema: {
      type: 'object',
      required: ['incident_id', 'source_type', 'source_reference', 'content'],
      properties: {
        incident_id: { type: 'string' },
        source_type: {
          type: 'string',
          enum: ['LOG', 'STACK_TRACE', 'GIT_COMMIT', 'GIT_DIFF', 'RUNBOOK', 'POSTMORTEM'],
        },
        source_reference: {
          type: 'string',
          description: 'Source path, file reference, or hexadecimal git commit SHA.',
        },
        content: { type: 'string', description: 'Raw evidence content (max 100,000 chars).' },
        timestamp: { type: 'string', description: 'Optional ISO-8601 UTC timestamp.' },
        metadata: { type: 'object', description: 'Optional structured metadata (e.g., commit_hash, files_changed).' },
      },
    },
  },
  {
    name: 'start_investigation',
    description: 'Start the multi-agent investigation engine (log_triage, git_forensics, runbook) for an incident. Role: ENGINEER+.',
    inputSchema: {
      type: 'object',
      required: ['incident_id'],
      properties: { incident_id: { type: 'string' } },
    },
  },
  {
    name: 'get_investigation',
    description: 'Fetch current investigation stage, agent runs, evidence-linked findings, and deployment-to-error timeline for an incident. Role: VIEWER+.',
    inputSchema: {
      type: 'object',
      required: ['incident_id'],
      properties: { incident_id: { type: 'string' } },
    },
  },
  {
    name: 'get_evidence',
    description: 'Retrieve evidence provenance items and IDs (LOG, STACK_TRACE, GIT_COMMIT, GIT_DIFF, RUNBOOK, POSTMORTEM) collected for an incident. Role: VIEWER+.',
    inputSchema: {
      type: 'object',
      required: ['incident_id'],
      properties: { incident_id: { type: 'string' } },
    },
  },
  {
    name: 'analyze_rca',
    description: 'Run deterministic contradiction detection, evidence-linked hypothesis scoring, ruled-out hypothesis reporting, deployment timeline synthesis, and remediation safety planning. Role: ENGINEER+.',
    inputSchema: {
      type: 'object',
      required: ['incident_id'],
      properties: { incident_id: { type: 'string' } },
    },
  },
  {
    name: 'get_remediation',
    description: 'List idempotent remediation proposals, reversibility, snapshot requirements, strategy reasoning, verification guidance, and approval statuses for an incident. Role: VIEWER+.',
    inputSchema: {
      type: 'object',
      required: ['incident_id'],
      properties: { incident_id: { type: 'string' } },
    },
  },
  {
    name: 'approve_remediation',
    description:
      'Record a human approval decision for a safety-validated remediation proposal and issue an actor-bound single-use approval token. Never auto-executes production commands (execution_enabled is always false). Role: ENGINEER+.',
    inputSchema: {
      type: 'object',
      required: ['remediation_id'],
      properties: {
        remediation_id: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
  {
    name: 'reject_remediation',
    description: 'Record a human rejection decision for a remediation proposal with an optional reason. Role: ENGINEER+.',
    inputSchema: {
      type: 'object',
      required: ['remediation_id'],
      properties: {
        remediation_id: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
];

function rpcOk(res: Response, id: string | number | null, result: unknown): void {
  res.json({ jsonrpc: '2.0', id, result });
}

function rpcErr(res: Response, id: string | number | null, code: number, message: string): void {
  res.status(code === -32600 ? 400 : 200).json({
    jsonrpc: '2.0',
    id,
    error: { code, message },
  });
}

function negotiateProtocolVersion(requested: unknown): string {
  if (typeof requested === 'string') {
    const trimmed = requested.trim();
    if ((SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(trimmed)) {
      return trimmed;
    }
  }
  return DEFAULT_PROTOCOL_VERSION;
}

/**
 * Stateless Streamable HTTP (POST-only) MCP JSON-RPC 2.0 handler.
 * Does not implement SSE/GET streams or stateful Mcp-Session-Id sessions.
 */
export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const auth = req.auth;
  if (!auth) {
    res.status(401).json({ error: 'UNAUTHORIZED', detail: 'Authentication required for MCP.' });
    return;
  }

  const body = (req.body ?? {}) as JsonRpcRequest;
  const isNotification = body.id === undefined;
  const id = isNotification ? null : (body.id ?? null);

  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string' || !body.method.trim()) {
    rpcErr(res, id, -32600, 'Invalid JSON-RPC 2.0 request.');
    return;
  }

  // Per JSON-RPC 2.0 spec, ANY valid notification (request omitting `id`) MUST NOT receive a response body.
  if (isNotification) {
    res.status(204).end();
    return;
  }

  if (body.method === 'ping') {
    rpcOk(res, id, {});
    return;
  }

  if (body.method === 'initialize') {
    const negotiated = negotiateProtocolVersion(body.params?.protocolVersion);
    rpcOk(res, id, {
      protocolVersion: negotiated,
      serverInfo: {
        name: 'incident-commander-mcp',
        version: '1.1.0',
      },
      capabilities: {
        tools: {},
      },
    });
    return;
  }

  if (body.method === 'tools/list') {
    rpcOk(res, id, { tools: MCP_TOOLS });
    return;
  }

  if (body.method !== 'tools/call') {
    rpcErr(res, id, -32601, 'Unsupported MCP method.');
    return;
  }

  const repo = getRepository();
  const params = body.params ?? {};
  const toolName = typeof params.name === 'string' ? params.name : '';
  const rawArgs = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;

  try {
    switch (toolName) {
      case 'list_incidents': {
        const parsed = ListIncidentsArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'Invalid arguments.');
          return;
        }
        const data = await repo.listIncidents(auth.orgId, parsed.data.limit, 0);
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, { content: [{ type: 'text', text: JSON.stringify(data) }] });
        return;
      }

      case 'create_incident': {
        if (!hasRole(auth.role, ['ENGINEER', 'ADMIN', 'OWNER'])) {
          rpcErr(res, id, -32001, 'Insufficient role to create incidents.');
          return;
        }
        const parsed = CreateIncidentArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'Invalid arguments.');
          return;
        }
        const args = parsed.data;
        const now = new Date().toISOString();
        const incident = await repo.createIncident({
          org_id: auth.orgId,
          project_id: null,
          created_by: auth.uid,
          source: IncidentSource.MANUAL,
          title: args.title,
          service: args.service,
          environment: args.environment,
          severity: args.severity,
          status: IncidentStatus.RECEIVED,
          description: args.description,
          stack_traces: args.stack_traces,
          raw_payload: { channel: 'mcp' },
        });
        if (args.logs && args.logs.trim()) {
          await repo.addEvidence({
            id: randomUUID(),
            org_id: auth.orgId,
            incident_id: incident.id,
            source_type: SourceType.LOG,
            source_reference: `${args.service}/mcp-input.log`,
            content: args.logs,
            timestamp: now,
            metadata: { channel: 'mcp' },
            created_at: now,
          });
        }
        // H-1: Persist each submitted stack trace as STACK_TRACE evidence so get_evidence
        // returns it and git_forensics correlates against it.
        for (let i = 0; i < args.stack_traces.length; i += 1) {
          const trace = args.stack_traces[i];
          if (!trace || !trace.trim()) continue;
          await repo.addEvidence({
            id: randomUUID(),
            org_id: auth.orgId,
            incident_id: incident.id,
            source_type: SourceType.STACK_TRACE,
            source_reference: `${args.service}/mcp-stacktrace-${i + 1}.txt`,
            content: trace,
            timestamp: now,
            metadata: { channel: 'mcp', trace_index: i },
            created_at: now,
          });
        }
        await repo.publishEvent({
          org_id: auth.orgId,
          incident_id: incident.id,
          event_type: 'INCIDENT_CREATED',
          payload: { channel: 'mcp', title: incident.title, severity: incident.severity },
        });
        await repo.logAudit({
          org_id: auth.orgId,
          actor_uid: auth.uid,
          actor_email: auth.email,
          action: 'incident.created_via_mcp',
          resource_type: 'incident',
          resource_id: incident.id,
          metadata: { title: incident.title, service: incident.service },
        });
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, { content: [{ type: 'text', text: JSON.stringify(incident) }] });
        return;
      }

      case 'add_evidence': {
        if (!hasRole(auth.role, ['ENGINEER', 'ADMIN', 'OWNER'])) {
          rpcErr(res, id, -32001, 'Insufficient role to add evidence.');
          return;
        }
        const parsed = AddEvidenceArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'Invalid evidence arguments.');
          return;
        }
        const args = parsed.data;
        const inc = await repo.getIncident(args.incident_id, auth.orgId);
        if (!inc) {
          rpcErr(res, id, -32004, 'Incident not found in organization.');
          return;
        }
        const now = new Date().toISOString();
        const metadata: Record<string, unknown> = { ...args.metadata, channel: 'mcp' };
        if (metadata.commit_hash !== undefined && !isValidGitCommitHash(metadata.commit_hash)) {
          rpcErr(res, id, -32602, 'Invalid commit_hash metadata: expected a 7-40 character hexadecimal git SHA.');
          return;
        }
        if (
          (args.source_type === SourceType.GIT_COMMIT || args.source_type === SourceType.GIT_DIFF) &&
          !metadata.commit_hash &&
          isValidGitCommitHash(args.source_reference)
        ) {
          metadata.commit_hash = args.source_reference;
        }
        const { record: evidence, inserted } = await repo.addEvidence({
          id: randomUUID(),
          org_id: auth.orgId,
          incident_id: inc.id,
          source_type: args.source_type,
          source_reference: args.source_reference,
          content: args.content,
          timestamp: args.timestamp ?? now,
          metadata,
          created_at: now,
        });
        if (inserted) {
          await repo.publishEvent({
            org_id: auth.orgId,
            incident_id: inc.id,
            event_type: 'EVIDENCE_ADDED',
            payload: {
              channel: 'mcp',
              source_type: evidence.source_type,
              source_reference: evidence.source_reference,
              evidence_id: evidence.id,
            },
          });
        }
        await repo.logAudit({
          org_id: auth.orgId,
          actor_uid: auth.uid,
          actor_email: auth.email,
          action: 'evidence.added_via_mcp',
          resource_type: 'evidence',
          resource_id: evidence.id,
          metadata: {
            incident_id: inc.id,
            source_type: evidence.source_type,
            source_reference: evidence.source_reference,
            deduplicated: !inserted,
          },
        });
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, {
          content: [{ type: 'text', text: JSON.stringify({ evidence, deduplicated: !inserted }) }],
        });
        return;
      }

      case 'start_investigation': {
        if (!hasRole(auth.role, ['ENGINEER', 'ADMIN', 'OWNER'])) {
          rpcErr(res, id, -32001, 'Insufficient role to start investigations.');
          return;
        }
        const parsed = IncidentIdArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'incident_id is required.');
          return;
        }
        const incidentId = parsed.data.incident_id;
        const inc = await repo.getIncident(incidentId, auth.orgId);
        if (!inc) {
          rpcErr(res, id, -32004, 'Incident not found in organization.');
          return;
        }
        if (inc.status === IncidentStatus.RESOLVED || inc.status === IncidentStatus.CLOSED) {
          rpcErr(res, id, -32009, `Cannot investigate incident in status '${inc.status}'. Reopen it first.`);
          return;
        }
        const org = await repo.getOrganization(auth.orgId);
        const usage = await repo.getUsage(auth.orgId);
        const quota = evaluateUsageQuota(org?.plan ?? 'FREE', usage);
        if (!quota.allowed) {
          rpcErr(res, id, -32002, quota.warning ?? 'Investigation quota exceeded.');
          return;
        }
        const started = await startInvestigation(incidentId, auth.orgId);
        if (!started.ok) {
          const code = started.status === 404 ? -32004 : started.status === 409 ? -32009 : -32000;
          rpcErr(res, id, code, started.detail);
          return;
        }
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                incident_id: incidentId,
                job_id: started.jobId,
                status: started.stage,
                warning: quota.warning,
              }),
            },
          ],
        });
        return;
      }

      case 'get_investigation': {
        const parsed = IncidentIdArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'incident_id is required.');
          return;
        }
        const record = await repo.getInvestigation(parsed.data.incident_id, auth.orgId);
        if (!record) {
          rpcErr(res, id, -32004, 'Investigation not found.');
          return;
        }
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, { content: [{ type: 'text', text: JSON.stringify(record) }] });
        return;
      }

      case 'get_evidence': {
        const parsed = IncidentIdArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'incident_id is required.');
          return;
        }
        if (!(await repo.getIncident(parsed.data.incident_id, auth.orgId))) {
          rpcErr(res, id, -32004, 'Incident not found in organization.');
          return;
        }
        const evidence = await repo.listEvidence(parsed.data.incident_id, auth.orgId);
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, { content: [{ type: 'text', text: JSON.stringify({ evidence, total: evidence.length }) }] });
        return;
      }

      case 'analyze_rca': {
        if (!hasRole(auth.role, ['ENGINEER', 'ADMIN', 'OWNER'])) {
          rpcErr(res, id, -32001, 'Insufficient role to analyze RCA.');
          return;
        }
        const parsed = IncidentIdArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'incident_id is required.');
          return;
        }
        if (!(await repo.getIncident(parsed.data.incident_id, auth.orgId))) {
          rpcErr(res, id, -32004, 'Incident not found in organization.');
          return;
        }
        const result = await analyzeIncident(parsed.data.incident_id, auth.orgId);
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, { content: [{ type: 'text', text: JSON.stringify(result) }] });
        return;
      }

      case 'get_remediation': {
        const parsed = IncidentIdArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'incident_id is required.');
          return;
        }
        if (!(await repo.getIncident(parsed.data.incident_id, auth.orgId))) {
          rpcErr(res, id, -32004, 'Incident not found in organization.');
          return;
        }
        const proposals = await repo.listRemediations(parsed.data.incident_id, auth.orgId);
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, { content: [{ type: 'text', text: JSON.stringify({ proposals, total: proposals.length }) }] });
        return;
      }

      case 'approve_remediation': {
        if (!hasRole(auth.role, ['ENGINEER', 'ADMIN', 'OWNER'])) {
          rpcErr(res, id, -32001, 'Insufficient role to approve remediation.');
          return;
        }
        const parsed = ApproveRemediationArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'remediation_id is required.');
          return;
        }
        const remediationId = parsed.data.remediation_id;
        const proposal = await repo.getRemediation(remediationId, auth.orgId);
        if (!proposal) {
          rpcErr(res, id, -32004, 'Remediation approval not found.');
          return;
        }
        const issued = issueApprovalToken({
          orgId: auth.orgId,
          incidentId: proposal.incident_id,
          remediationId,
          actorUid: auth.uid,
        });
        const now = new Date().toISOString();
        const decided = await repo.decideApproval({
          orgId: auth.orgId,
          remediationId,
          status: ApprovalStatus.APPROVED,
          remediationStatus: RemediationStatus.APPROVED,
          approvedBy: auth.email,
          approvedByUid: auth.uid,
          decisionReason: parsed.data.reason ?? null,
          tokenRecord: {
            jti: issued.tokenId,
            org_id: auth.orgId,
            incident_id: proposal.incident_id,
            remediation_id: remediationId,
            actor_uid: auth.uid,
            token_hash: issued.tokenHash,
            expires_at: issued.expiresAt,
            consumed_at: null,
            consumed_by_uid: null,
            created_at: now,
          },
        });
        if (!decided.ok) {
          const code = decided.status === 404 ? -32004 : decided.status === 403 ? -32003 : -32009;
          rpcErr(res, id, code, decided.reason);
          return;
        }
        await repo.publishEvent({
          org_id: auth.orgId,
          incident_id: proposal.incident_id,
          event_type: 'REMEDIATION_APPROVED',
          payload: {
            remediation_id: remediationId,
            approved_by: auth.email,
            approval_token_id: issued.tokenId,
            channel: 'mcp',
          },
        });
        await repo.logAudit({
          org_id: auth.orgId,
          actor_uid: auth.uid,
          actor_email: auth.email,
          action: 'remediation.approved_via_mcp',
          resource_type: 'remediation',
          resource_id: remediationId,
          metadata: {
            incident_id: proposal.incident_id,
            approval_token_id: issued.tokenId,
            execution_enabled: false,
          },
        });
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                approval_id: decided.approval.id,
                remediation_id: remediationId,
                status: decided.approval.status,
                approved_by: auth.email,
                approval_token: issued.token,
                approval_token_id: issued.tokenId,
                approval_token_expires_at: issued.expiresAt,
                execution_enabled: false,
                message: 'Decision recorded with actor-bound single-use approval token. No command was executed.',
              }),
            },
          ],
        });
        return;
      }

      case 'reject_remediation': {
        if (!hasRole(auth.role, ['ENGINEER', 'ADMIN', 'OWNER'])) {
          rpcErr(res, id, -32001, 'Insufficient role to reject remediation.');
          return;
        }
        const parsed = RejectRemediationArgs.safeParse(rawArgs);
        if (!parsed.success) {
          rpcErr(res, id, -32602, parsed.error.issues[0]?.message ?? 'remediation_id is required.');
          return;
        }
        const remediationId = parsed.data.remediation_id;
        const proposal = await repo.getRemediation(remediationId, auth.orgId);
        if (!proposal) {
          rpcErr(res, id, -32004, 'Remediation approval not found.');
          return;
        }
        const decided = await repo.decideApproval({
          orgId: auth.orgId,
          remediationId,
          status: ApprovalStatus.REJECTED,
          remediationStatus: RemediationStatus.REJECTED,
          approvedBy: auth.email,
          approvedByUid: auth.uid,
          decisionReason: parsed.data.reason ?? null,
        });
        if (!decided.ok) {
          const code = decided.status === 404 ? -32004 : -32009;
          rpcErr(res, id, code, decided.reason);
          return;
        }
        await repo.publishEvent({
          org_id: auth.orgId,
          incident_id: proposal.incident_id,
          event_type: 'REMEDIATION_REJECTED',
          payload: {
            remediation_id: remediationId,
            rejected_by: auth.email,
            reason: parsed.data.reason ?? null,
            channel: 'mcp',
          },
        });
        await repo.logAudit({
          org_id: auth.orgId,
          actor_uid: auth.uid,
          actor_email: auth.email,
          action: 'remediation.rejected_via_mcp',
          resource_type: 'remediation',
          resource_id: remediationId,
          metadata: { incident_id: proposal.incident_id, reason: parsed.data.reason ?? null },
        });
        await repo.recordUsage(auth.orgId, { tool_calls: 1 });
        rpcOk(res, id, {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                approval_id: decided.approval.id,
                remediation_id: remediationId,
                status: decided.approval.status,
                approved_by: auth.email,
                decision_reason: decided.approval.decision_reason,
                decided_at: decided.approval.decided_at,
                message: 'Remediation rejected.',
              }),
            },
          ],
        });
        return;
      }

      default:
        rpcErr(res, id, -32601, 'Unknown MCP tool.');
    }
  } catch (err) {
    if (err instanceof InvalidTransitionError) {
      rpcErr(res, id, -32009, err.message);
      return;
    }
    console.error('MCP execution error:', err instanceof Error ? err.message : String(err));
    rpcErr(res, id, -32000, 'MCP tool execution failed.');
  }
}
