import { randomUUID } from 'node:crypto';
import { getRepository } from './repository.ts';
import { IncidentSeverity, IncidentSource, IncidentStatus, SourceType } from './types.ts';
import type { IncidentRecord } from './types.ts';

const STACK_TRACE_CONTENT =
  'Traceback (most recent call last):\n' +
  '  File "payment/validator.py", line 42, in validate_payment\n' +
  "    raise PaymentValidationException(f'Invalid amount: {amount}')\n" +
  'payment.exceptions.PaymentValidationException: Invalid amount: -50.00';

const LOG_LINES = [
  '2026-08-21T10:01:00Z ERROR [payment-service] PaymentValidationException: Invalid amount: -50.00',
  '2026-08-21T10:01:01Z ERROR [payment-service] PaymentValidationException: Invalid amount: -100.00',
  '2026-08-21T10:01:02Z ERROR [payment-service] PaymentValidationException: Invalid amount: -25.50',
  '2026-08-21T10:01:03Z ERROR [payment-service] PaymentValidationException: Invalid amount: -200.00',
  '2026-08-21T10:01:04Z ERROR [payment-service] PaymentValidationException: Invalid amount: -75.00',
  '2026-08-21T10:01:05Z ERROR [payment-service] PaymentValidationException: Invalid amount: -150.00',
  '2026-08-21T10:01:06Z ERROR [payment-service] PaymentValidationException: Invalid amount: -30.00',
  '2026-08-21T10:01:07Z ERROR [payment-service] PaymentValidationException: Invalid amount: -500.00',
  '2026-08-21T10:01:08Z ERROR [payment-service] PaymentValidationException: Invalid amount: -125.00',
  '2026-08-21T10:01:09Z ERROR [payment-service] PaymentValidationException: Invalid amount: -45.00',
];

const GIT_COMMIT_CONTENT =
  'commit a1b2c3d4e5f6\n' +
  'Author: deploy-bot <deploy@company.com>\n' +
  'Date:   2026-08-21T09:30:00Z\n\n' +
  '    Deploy v2.1.0\n\n' +
  ' M payment/validator.py\n' +
  ' M payment/config.py\n';

const GIT_DIFF_CONTENT =
  'diff --git a/payment/validator.py b/payment/validator.py\n' +
  'index 1234567..abcdefg 100644\n' +
  '--- a/payment/validator.py\n' +
  '+++ b/payment/validator.py\n' +
  '@@ -39,7 +39,7 @@\n' +
  ' def validate_payment(amount: float) -> bool:\n' +
  '     """Validate payment amount."""\n' +
  '-    if amount <= 0:\n' +
  '+    if amount < 0:\n' +
  '         raise PaymentValidationException(f"Invalid amount: {amount}")\n' +
  '     return True\n';

export async function createDemoIncident(
  orgId: string,
  createdBy: string,
  projectId?: string | null,
): Promise<IncidentRecord> {
  const repo = getRepository();
  const now = new Date().toISOString();
  const incident = await repo.createIncident({
    org_id: orgId,
    project_id: projectId ?? null,
    created_by: createdBy,
    source: IncidentSource.MANUAL,
    title: 'Payment service outage - validation regression',
    severity: IncidentSeverity.SEV1,
    service: 'payment-service',
    environment: 'production',
    status: IncidentStatus.RECEIVED,
    description: 'Negative payment amounts passing validation after boundary check regression',
    stack_traces: [STACK_TRACE_CONTENT],
    raw_payload: {
      demo: true,
      log_path: 'fixtures/logs/incident.log',
      repo_path: 'fixtures/repos/demo-service',
    },
    created_at: now,
    updated_at: now,
  });

  const evidenceItems = [
    {
      source_type: SourceType.LOG,
      source_reference: 'payment-service/logs/app.log',
      content: LOG_LINES.join('\n'),
      timestamp: '2026-08-21T10:01:00Z',
      metadata: { log_lines: 10, error_type: 'PaymentValidationException' },
    },
    {
      source_type: SourceType.STACK_TRACE,
      source_reference: 'payment-service/stacktraces/latest.txt',
      content: STACK_TRACE_CONTENT,
      timestamp: '2026-08-21T10:01:02Z',
      metadata: {
        exception: 'PaymentValidationException',
        line: 42,
        file: 'validator.py',
      },
    },
    {
      source_type: SourceType.GIT_COMMIT,
      source_reference: 'a1b2c3d4e5f6',
      content: GIT_COMMIT_CONTENT,
      timestamp: '2026-08-21T09:30:00Z',
      metadata: {
        commit_hash: 'a1b2c3d4e5f6',
        version: 'v2.1.0',
        files: ['payment/validator.py', 'payment/config.py'],
      },
    },
    {
      source_type: SourceType.GIT_DIFF,
      source_reference: 'a1b2c3d4e5f6',
      content: GIT_DIFF_CONTENT,
      timestamp: '2026-08-21T09:30:00Z',
      metadata: {
        commit_hash: 'a1b2c3d4e5f6',
        files_changed: ['payment/validator.py'],
      },
    },
  ];

  for (const item of evidenceItems) {
    await repo.addEvidence({
      id: randomUUID(),
      org_id: orgId,
      incident_id: incident.id,
      source_type: item.source_type,
      source_reference: item.source_reference,
      content: item.content,
      timestamp: item.timestamp,
      metadata: item.metadata,
      created_at: now,
    });
  }

  await repo.publishEvent({
    org_id: orgId,
    incident_id: incident.id,
    event_type: 'INCIDENT_CREATED',
    payload: {
      title: incident.title,
      severity: incident.severity,
      service: incident.service,
      environment: incident.environment,
    },
  });

  return incident;
}
