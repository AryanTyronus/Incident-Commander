import type { Pool } from 'pg';

export interface RetentionResult {
  expiredIncidents: number;
  expiredWebhookReplays: number;
  expiredApprovalTokens: number;
  expiredInvitations: number;
  prunedAuditLogs: number;
}

/**
 * Enforces configured per-organization retention_days and purges expired security tokens.
 * Designed to run safely from a scheduled cron/worker without blocking requests.
 */
export async function runPostgresRetentionCleanup(pool: Pool): Promise<RetentionResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Delete resolved/closed/failed incidents past their org retention window (cascades to evidence, events, findings, etc.)
    const incRes = await client.query(`
      DELETE FROM incidents i
      USING organizations o
      WHERE i.org_id = o.id
        AND i.status IN ('RESOLVED', 'CLOSED', 'FAILED')
        AND i.updated_at < NOW() - (o.retention_days || ' days')::INTERVAL
    `);

    // Delete expired webhook replay nonces
    const whRes = await client.query(`DELETE FROM webhook_replays WHERE expires_at < NOW()`);

    // Delete expired approval tokens older than 24h past expiry
    const tokRes = await client.query(
      `DELETE FROM approval_tokens WHERE expires_at < NOW() - INTERVAL '24 hours'`,
    );

    // Mark stale pending invitations as EXPIRED and delete old closed/expired invites
    await client.query(
      `UPDATE invitations SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at < NOW()`,
    );
    const invRes = await client.query(
      `DELETE FROM invitations WHERE status IN ('EXPIRED', 'REVOKED') AND expires_at < NOW() - INTERVAL '30 days'`,
    );

    // Bound audit logs per organization to retention_days
    const auditRes = await client.query(`
      DELETE FROM audit_logs a
      USING organizations o
      WHERE a.org_id = o.id
        AND a.created_at < NOW() - (o.retention_days || ' days')::INTERVAL
    `);

    await client.query('COMMIT');
    return {
      expiredIncidents: incRes.rowCount ?? 0,
      expiredWebhookReplays: whRes.rowCount ?? 0,
      expiredApprovalTokens: tokRes.rowCount ?? 0,
      expiredInvitations: invRes.rowCount ?? 0,
      prunedAuditLogs: auditRes.rowCount ?? 0,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
