import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { runner } from 'node-pg-migrate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const databaseUrl = process.env.DATABASE_OWNER_URL;
if (!databaseUrl) {
  console.error('DATABASE_OWNER_URL is required to reset database');
  process.exit(1);
}

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  await client.query(`
    DROP SCHEMA IF EXISTS public CASCADE;
    CREATE SCHEMA public AUTHORIZATION superpay_owner;
    REVOKE ALL ON SCHEMA public FROM PUBLIC;
    GRANT USAGE, CREATE ON SCHEMA public TO superpay_owner;
    GRANT USAGE ON SCHEMA public TO superpay_app;
  `);
} finally {
  await client.end();
}

await runner({
  databaseUrl,
  dir: path.join(rootDir, 'db', 'migrations'),
  direction: 'up',
  migrationsTable: 'pgmigrations',
  singleTransaction: true,
  verbose: true,
});

