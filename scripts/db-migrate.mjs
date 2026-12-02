import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const databaseUrl = process.env.DATABASE_OWNER_URL;
if (!databaseUrl) {
  console.error('DATABASE_OWNER_URL is required to run migrations');
  process.exit(1);
}

const direction = process.argv[2] === 'down' ? 'down' : 'up';

await runner({
  databaseUrl,
  dir: path.join(rootDir, 'db', 'migrations'),
  direction,
  migrationsTable: 'pgmigrations',
  singleTransaction: true,
  verbose: true,
});

