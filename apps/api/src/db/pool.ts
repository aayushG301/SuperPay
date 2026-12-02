import pg from 'pg';
import { Kysely, PostgresDialect } from 'kysely';
import { env } from '../config/env.js';

// Parse PostgreSQL int8 (OID 20) as safe JS integers
pg.types.setTypeParser(pg.types.builtins.INT8, (value: string) => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`int8 overflow for value: ${value}`);
  }
  return parsed;
});

// Parse PostgreSQL date (OID 1082) as YYYY-MM-DD string to avoid local timezone drift
pg.types.setTypeParser(pg.types.builtins.DATE, (value: string) => value);

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Database {}

export function createPool(connectionString: string = env.DATABASE_URL): pg.Pool {
  return new pg.Pool({
    connectionString,
    max: 20,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });
}

export const pool = createPool();

export const db = new Kysely<Database>({
  dialect: new PostgresDialect({ pool }),
});

