import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';

/**
 * Real-PostgreSQL regression for R347 (database-05). Runs only when
 * R347_DATABASE_URL points to a disposable LOCAL database; skipped otherwise.
 */
const url = process.env.R347_DATABASE_URL;
const run = url ? describe : describe.skip;
const migrations = join(__dirname, '../../../../prisma/migrations');
const sql = (dir: string) =>
  readFileSync(join(migrations, dir, 'migration.sql'), 'utf8');
const INSERT = (id: string, ws: string, user: string) =>
  `INSERT INTO "TelegramAdSaleDraft"
   (id,"workspaceId","createdByUserId",title,payload,"createdAt","updatedAt")
   VALUES ('${id}','${ws}','${user}','t','{"v":1}',now(),now())`;

run('ad sale drafts FK (real Postgres)', () => {
  const schema = `zz_r347_${Date.now()}`;
  let db: Client;

  beforeAll(async () => {
    db = new Client({ connectionString: url });
    await db.connect();
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.query(`SET search_path TO "${schema}"`);
    await db.query(`CREATE TABLE "Workspace" (id TEXT PRIMARY KEY)`);
    await db.query(`CREATE TABLE "User" (id TEXT PRIMARY KEY)`);
    await db.query(`INSERT INTO "Workspace" VALUES ('w1'),('w2')`);
    await db.query(`INSERT INTO "User" VALUES ('u1')`);
    await db.query(sql('20261007100000_add_telegram_ad_sale_drafts'));
    await db.query(sql('20261220130000_ad_sale_draft_unique_author'));
    // orphans: unknown workspace, unknown author
    await db.query(INSERT('d-ok1', 'w1', 'u1'));
    await db.query(INSERT('d-ok2', 'w2', 'u1'));
    await db.query(INSERT('d-orphan-ws', 'gone', 'u1'));
    await db.query(INSERT('d-orphan-user', 'w1', 'ghost'));
    await db.query(sql('20261220140000_ad_sale_draft_workspace_fk'));
  });

  afterAll(async () => {
    await db?.query(`DROP SCHEMA "${schema}" CASCADE`);
    await db?.end();
  });

  it('archives orphans with payload and keeps valid drafts', async () => {
    const kept = await db.query(
      `SELECT id FROM "TelegramAdSaleDraft" ORDER BY id`,
    );
    expect(kept.rows.map((r) => r.id)).toEqual(['d-ok1', 'd-ok2']);
    const archived = await db.query(
      `SELECT id, payload FROM "TelegramAdSaleDraftConflict" ORDER BY id`,
    );
    expect(archived.rows.map((r) => r.id)).toEqual([
      'd-orphan-user',
      'd-orphan-ws',
    ]);
    expect(archived.rows[0].payload).toEqual({ v: 1 });
  });

  it('rejects an unknown workspaceId or author', async () => {
    await expect(db.query(INSERT('x1', 'nope', 'u1'))).rejects.toThrow(
      /foreign key/,
    );
    await expect(db.query(INSERT('x2', 'w1', 'nope'))).rejects.toThrow(
      /foreign key/,
    );
  });

  it('deleting one workspace keeps the other workspace drafts', async () => {
    await db.query(`DELETE FROM "Workspace" WHERE id='w1'`);
    const rows = await db.query(`SELECT id FROM "TelegramAdSaleDraft"`);
    expect(rows.rows.map((r) => r.id)).toEqual(['d-ok2']);
  });

  it('deleting the author deletes their drafts', async () => {
    await db.query(`DELETE FROM "User" WHERE id='u1'`);
    const rows = await db.query(`SELECT id FROM "TelegramAdSaleDraft"`);
    expect(rows.rows).toEqual([]);
  });
});
