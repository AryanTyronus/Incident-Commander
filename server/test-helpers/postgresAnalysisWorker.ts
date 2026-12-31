import { Pool } from 'pg';
import { analyzeIncident } from '../analysis.ts';
import { PostgresStore } from '../db/postgresStore.ts';
import { setRepository } from '../repository.ts';

const workerData = JSON.parse(process.argv[2] ?? '{}') as {
  databaseUrl: string;
  orgId: string;
  incidentId: string;
  pauseAfterSnapshot: boolean;
};

class WorkerStore extends PostgresStore {
  private pausedForSnapshot = false;

  override async listEvidence(incidentId: string, orgId: string) {
    const evidence = await super.listEvidence(incidentId, orgId);
    if (workerData.pauseAfterSnapshot && !this.pausedForSnapshot) {
      this.pausedForSnapshot = true;
      process.send?.({ type: 'snapshot', evidenceIds: evidence.map((record) => record.id) });
      await new Promise<void>((resolve) => {
        const continueAfterSnapshot = (message: { type?: string }) => {
          if (message.type !== 'continue') return;
          process.off('message', continueAfterSnapshot);
          resolve();
        };
        process.on('message', continueAfterSnapshot);
      });
    }
    return evidence;
  }
}

async function main() {
  const pool = new Pool({ connectionString: workerData.databaseUrl, max: 2 });
  const lockPool = new Pool({ connectionString: workerData.databaseUrl, max: 4 });
  const repository = new WorkerStore(pool, lockPool);
  setRepository(repository);
  process.send?.({ type: 'ready' });
  try {
    const result = await analyzeIncident(workerData.incidentId, workerData.orgId);
    process.send?.({
      type: 'result',
      rcaId: result.rca.id,
      proposals: result.remediation_proposals.map((proposal) => ({
        id: proposal.id,
        type: proposal.type,
        status: proposal.status,
      })),
      approvals: result.approvals.map((approval) => ({ id: approval.id, remediation_id: approval.remediation_id, status: approval.status })),
    });
  } catch (error) {
    process.send?.({ type: 'error', error: error instanceof Error ? error.stack ?? error.message : String(error) });
  } finally {
    await repository.close();
    if (process.connected) process.disconnect();
  }
}

void main();
