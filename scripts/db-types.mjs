import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const databaseUrl = process.env.DATABASE_OWNER_URL;
if (!databaseUrl) {
  console.error('DATABASE_OWNER_URL is required to generate Kysely types');
  process.exit(1);
}

const outFile = path.join(rootDir, 'apps', 'api', 'src', 'db', 'generated.ts');
const bin = path.join(
  rootDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'kysely-codegen.cmd' : 'kysely-codegen',
);

execFileSync(
  bin,
  [
    '--url',
    databaseUrl,
    '--dialect',
    'postgres',
    '--out-file',
    outFile,
    '--numeric-parser',
    'number',
  ],
  { stdio: 'inherit', shell: process.platform === 'win32' },
);
