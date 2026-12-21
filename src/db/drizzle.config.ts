import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const connectionString = process.env['DATABASE_URL']?.trim();
const sqlHost = process.env['SQL_HOST'];
const sqlPort = process.env['SQL_PORT'] ? Number(process.env['SQL_PORT']) : 5432;
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'] || process.env['SQL_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'] || process.env['SQL_PASSWORD'];
const sslMode = (process.env['PG_SSL'] || '').trim().toLowerCase();
const useSsl =
  sslMode === 'true' ||
  sslMode === '1' ||
  sslMode === 'require' ||
  Boolean(connectionString && /sslmode=require/i.test(connectionString));

if (!connectionString) {
  if (!sqlHost) throw new Error('Set DATABASE_URL or SQL_HOST in your .env file.');
  if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in your .env file.');
  if (!user) throw new Error('SQL_ADMIN_USER or SQL_USER must be set in your .env file.');
  if (!password) throw new Error('SQL_ADMIN_PASSWORD or SQL_PASSWORD must be set in your .env file.');
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: connectionString
    ? {
        url: connectionString,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      }
    : {
        host: sqlHost!,
        port: sqlPort,
        user: user!,
        password: password!,
        database: sqlDbName!,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      },
  verbose: true,
});
