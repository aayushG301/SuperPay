import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { runner } from 'node-pg-migrate';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');

export interface TestInfra {
  pgContainer: StartedPostgreSqlContainer;
  redisContainer: StartedRedisContainer;
  ownerUrl: string;
  appUrl: string;
  redisUrl: string;
  ownerPool: pg.Pool;
  appPool: pg.Pool;
  stop: () => Promise<void>;
}

export async function startTestInfra(): Promise<TestInfra> {
  const [pgContainer, redisContainer] = await Promise.all([
    new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('superpay')
      .withUsername('postgres')
      .withPassword('postgres_test_pw')
      .start(),
    new RedisContainer('redis:7-alpine').start(),
  ]);

  const host = pgContainer.getHost();
  const port = pgContainer.getPort();
  const superUrl = pgContainer.getConnectionUri();

  const superClient = new pg.Client({ connectionString: superUrl });
  await superClient.connect();
  try {
    const rolesSql = fs.readFileSync(path.join(rootDir, 'db', 'roles.sql'), 'utf8');
    await superClient.query(rolesSql);
  } finally {
    await superClient.end();
  }

  const ownerUrl = `postgres://superpay_owner:superpay_owner_pass@${host}:${port}/superpay`;
  const appUrl = `postgres://superpay_app:superpay_app_pass@${host}:${port}/superpay`;
  const redisUrl = `redis://${redisContainer.getHost()}:${redisContainer.getPort()}`;

  await runner({
    databaseUrl: ownerUrl,
    dir: path.join(rootDir, 'db', 'migrations'),
    direction: 'up',
    migrationsTable: 'pgmigrations',
    singleTransaction: true,
    verbose: false,
  });

  pg.types.setTypeParser(pg.types.builtins.INT8, (v: string) => Number(v));

  const ownerPool = new pg.Pool({ connectionString: ownerUrl, max: 10 });
  const appPool = new pg.Pool({ connectionString: appUrl, max: 30 });

  return {
    pgContainer,
    redisContainer,
    ownerUrl,
    appUrl,
    redisUrl,
    ownerPool,
    appPool,
    stop: async () => {
      await Promise.allSettled([ownerPool.end(), appPool.end()]);
      await Promise.allSettled([pgContainer.stop(), redisContainer.stop()]);
    },
  };
}
