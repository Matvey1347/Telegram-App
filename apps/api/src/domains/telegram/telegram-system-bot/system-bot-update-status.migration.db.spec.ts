import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

const url =
  process.env.R357_DATABASE_URL ??
  (process.env.CI ? process.env.DATABASE_URL : undefined);
if (process.env.CI && !url) throw new Error('CI requires DATABASE_URL');
const integration = url ? describe : describe.skip;

integration('System Bot update status migration', () => {
  const schema = `zz_r357_${randomUUID().replaceAll('-', '')}`;
  let db: Client;

  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url!).hostname))
      throw new Error('R357_DATABASE_URL must point to a local database');
    db = new Client({ connectionString: url });
    await db.connect();
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(`SET search_path TO "${schema}"`);
    await db.query(
      'CREATE TABLE "TelegramSystemBotUpdateLog" (id text PRIMARY KEY, status text NOT NULL)',
    );
    await db.query(
      `INSERT INTO "TelegramSystemBotUpdateLog" VALUES ('existing', 'PROCESSING')`,
    );
    const migration = readFileSync(
      join(
        __dirname,
        '../../../../prisma/migrations/20261230210000_system_bot_update_status_check/migration.sql',
      ),
      'utf8',
    );
    await db.query(migration);
    const pending = await db.query(
      `SELECT convalidated FROM pg_constraint WHERE conname = 'TelegramSystemBotUpdateLog_status_check' AND conrelid = '"TelegramSystemBotUpdateLog"'::regclass`,
    );
    expect(pending.rows).toEqual([{ convalidated: false }]);
    const validation = readFileSync(
      join(
        __dirname,
        '../../../../prisma/migrations/20261230210001_validate_system_bot_update_status/migration.sql',
      ),
      'utf8',
    );
    await db.query(validation);
  });

  afterAll(async () => {
    if (db) {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.end();
    }
  });

  it('validates existing rows, accepts known statuses and rejects a typo', async () => {
    const constraint = await db.query(
      `SELECT convalidated FROM pg_constraint WHERE conname = 'TelegramSystemBotUpdateLog_status_check' AND conrelid = '"TelegramSystemBotUpdateLog"'::regclass`,
    );
    expect(constraint.rows).toEqual([{ convalidated: true }]);
    for (const status of ['PROCESSING', 'PROCESSED', 'FAILED']) {
      await db.query(
        'INSERT INTO "TelegramSystemBotUpdateLog" VALUES ($1, $2)',
        [status, status],
      );
    }
    await expect(
      db.query('INSERT INTO "TelegramSystemBotUpdateLog" VALUES ($1, $2)', [
        'typo',
        'PROCESING',
      ]),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
