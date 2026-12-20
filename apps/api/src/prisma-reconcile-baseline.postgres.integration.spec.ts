import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { Client } from 'pg';

const adminUrl = process.env.BASELINE_TEST_DATABASE_URL;
const integration = adminUrl ? describe : describe.skip;
const apiDir = resolve(__dirname, '..');
const targetWorkspaceId = 'cmptsyujx0001flritxdrq84b';

integration('Clean install resume after interruption (PostgreSQL)', () => {
  const created: string[] = [];
  let admin: Client;

  const urlFor = (name: string) => {
    const url = new URL(adminUrl!);
    url.pathname = `/${name}`;
    url.searchParams.set('schema', 'public');
    return url.toString();
  };
  const run = (args: string[], url: string, env: object = {}) =>
    spawnSync('pnpm', args, {
      cwd: apiDir,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url, ...env },
    });
  const reconcile = (url: string, env: object = {}) =>
    run(['exec', 'node', 'scripts/prisma-reconcile-baseline.mjs'], url, env);
  const interrupted = (
    url: string,
    seam = 'PRISMA_BASELINE_TEST_ABORT_AFTER_RESOLVE',
  ) => {
    const result = reconcile(url, { [seam]: '1' });
    expect(result.status).toBe(1);
  };
  const newDatabase = async () => {
    const name = `zz_r345_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    await admin.query(`CREATE DATABASE "${name}"`);
    created.push(name);
    return urlFor(name);
  };
  const query = async (url: string, sql: string) => {
    const client = new Client({ connectionString: url });
    await client.connect();
    try {
      return await client.query(sql);
    } finally {
      await client.end();
    }
  };

  beforeAll(async () => {
    const host = new URL(adminUrl!).hostname;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host))
      throw new Error(
        'Baseline integration tests require a localhost database',
      );
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
  });
  afterAll(async () => {
    for (const name of created)
      await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin?.end();
  });

  it('resumes the skipped migration, then status and diff are clean', async () => {
    const url = await newDatabase();
    interrupted(url);

    const resumed = reconcile(url);
    expect(resumed.status).toBe(0);
    expect(
      (await query(url, `SELECT to_regclass('_baseline_fresh_install') AS t`))
        .rows[0].t,
    ).toBeNull();

    expect(run(['exec', 'prisma', 'migrate', 'deploy'], url).status).toBe(0);
    expect(run(['exec', 'prisma', 'migrate', 'status'], url).status).toBe(0);
    const diff = run(
      [
        'exec',
        'prisma',
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      url,
    );
    expect(diff.status).toBe(0);
  }, 300_000);

  it('resumes when interrupted after the baseline ran but before it was recorded', async () => {
    const url = await newDatabase();
    interrupted(url, 'PRISMA_BASELINE_TEST_ABORT_AFTER_EXECUTE');

    expect(reconcile(url).status).toBe(0);
    expect(run(['exec', 'prisma', 'migrate', 'deploy'], url).status).toBe(0);
    expect(run(['exec', 'prisma', 'migrate', 'status'], url).status).toBe(0);
  }, 300_000);

  it('does not skip the migration when the real target workspace exists', async () => {
    const url = await newDatabase();
    interrupted(url);
    await query(
      url,
      `INSERT INTO "Workspace" ("id","name","updatedAt") VALUES ('${targetWorkspaceId}','ZZ-345 control',NOW())`,
    );

    expect(reconcile(url).status).toBe(0);
    expect(run(['exec', 'prisma', 'migrate', 'deploy'], url).status).toBe(0);
    const access = await query(
      url,
      `SELECT enabled FROM "TelegramBotApplicationWorkspaceAccess" WHERE "workspaceId"='${targetWorkspaceId}' AND "applicationType"='FINANCE'`,
    );
    expect(access.rows).toEqual([{ enabled: true }]);
  }, 300_000);
});
