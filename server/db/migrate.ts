import fs from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';

export function buildPgPool(maxOverride?: number): Pool {
  const url = process.env.DATABASE_URL?.trim();
  const max = maxOverride ?? Number(process.env.PG_POOL_MAX || 15);
  if (url) {
    return new Pool({
      connectionString: url,
      max,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: true } : false,
    });
  }
  return new Pool({
    host: process.env.SQL_HOST || '127.0.0.1',
    port: Number(process.env.SQL_PORT || 5432),
    user: process.env.SQL_USER || 'incident_commander',
    password: process.env.SQL_PASSWORD || '',
    database: process.env.SQL_DB_NAME || 'incident_commander',
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: true } : false,
  });
}

export async function runMigrations(pool: Pool, migrationsDir = path.resolve('db/migrations')): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const files = (await fs.readdir(migrationsDir))
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const exists = await client.query<{ version: string }>(
        'SELECT version FROM schema_migrations WHERE version = $1',
        [file],
      );
      if (exists.rowCount && exists.rowCount > 0) continue;

      const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
    return applied;
  } finally {
    client.release();
  }
}

// CLI execution: `npx tsx server/db/migrate.ts`
const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve('server/db/migrate.ts');
if (isDirect) {
  const pool = buildPgPool();
  runMigrations(pool)
    .then((applied) => {
      console.log(applied.length > 0 ? `Applied migrations: ${applied.join(', ')}` : 'Schema up to date.');
      return pool.end();
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      void pool.end().finally(() => process.exit(1));
    });
}
