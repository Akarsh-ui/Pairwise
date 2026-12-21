import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export function buildPostgresConfig(): PoolConfig {
  const connectionString = process.env['DATABASE_URL']?.trim();
  const sslMode = (process.env['PG_SSL'] || '').trim().toLowerCase();
  const useSsl =
    sslMode === 'true' ||
    sslMode === '1' ||
    sslMode === 'require' ||
    Boolean(connectionString && /sslmode=require/i.test(connectionString));

  const ssl = useSsl ? { rejectUnauthorized: false } : undefined;

  if (connectionString) {
    return {
      connectionString,
      ...(ssl ? { ssl } : {}),
      connectionTimeoutMillis: 15000,
    };
  }

  return {
    host: process.env['SQL_HOST'],
    port: process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : undefined,
    user: process.env['SQL_USER'],
    password: process.env['SQL_PASSWORD'],
    database: process.env['SQL_DB_NAME'],
    ...(ssl ? { ssl } : {}),
    connectionTimeoutMillis: 15000,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      ...buildPostgresConfig(),
      max: 10,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
