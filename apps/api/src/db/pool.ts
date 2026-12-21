import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

export type DatabasePool = Pool;

export function createDatabasePool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  pool: Pool,
  text: string,
  params?: readonly unknown[],
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params ? [...params] : undefined);
}

export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Preserve original error if rollback also fails
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function checkDatabaseReadiness(
  pool: Pool,
  timeoutMs: number = 2000,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Readiness check timed out')), timeoutMs);
    });

    await Promise.race([pool.query('SELECT 1'), timeoutPromise]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}
