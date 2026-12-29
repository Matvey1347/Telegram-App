import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { TelegramAdSalesDraftsService } from './telegram-ad-sales-drafts.service';

/**
 * Real-PostgreSQL regression for R346. Runs only when R346_DATABASE_URL points
 * to a disposable LOCAL database (see task 346 acceptance); skipped otherwise.
 */
const url = process.env.R346_DATABASE_URL;
const run = url ? describe : describe.skip;
const migrations = join(__dirname, '../../../../prisma/migrations');
const sql = (dir: string) =>
  readFileSync(join(migrations, dir, 'migration.sql'), 'utf8');

run('ad sale drafts uniqueness (real Postgres)', () => {
  const schema = `zz_r346_${Date.now()}`;
  let admin: Client;
  let prisma: PrismaClient;

  beforeAll(async () => {
    admin = new Client({ connectionString: url });
    await admin.connect();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.query(`SET search_path TO "${schema}"`);
    await admin.query(sql('20261007100000_add_telegram_ad_sale_drafts'));
    await admin.query(`INSERT INTO "TelegramAdSaleDraft"
      (id,"workspaceId","createdByUserId",title,payload,"createdAt","updatedAt") VALUES
      ('d-old','w1','u1','old','{"v":1}','2026-01-01','2026-01-01'),
      ('d-new','w1','u1','new','{"v":2}','2026-01-02','2026-01-03'),
      ('d-other','w1','u2','other','{"v":3}','2026-01-02','2026-01-03')`);
    await admin.query(sql('20261220130000_ad_sale_draft_unique_author'));
    const adapter = new PrismaPg({ connectionString: url }, { schema });
    prisma = testPrismaClient({ adapter });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await admin?.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin?.end();
  });

  it('keeps the newest duplicate and archives the older payload', async () => {
    const kept = await admin.query(
      `SELECT id FROM "TelegramAdSaleDraft" ORDER BY id`,
    );
    expect(kept.rows.map((r) => r.id)).toEqual(['d-new', 'd-other']);
    const archived = await admin.query(
      `SELECT id, payload FROM "TelegramAdSaleDraftConflict"`,
    );
    expect(archived.rows).toEqual([{ id: 'd-old', payload: { v: 1 } }]);
  });

  it('parallel first saves leave one row; delete does not revive an old draft', async () => {
    const service = new TelegramAdSalesDraftsService(
      prisma as never,
      { resolveWorkspaceIdForUser: () => Promise.resolve('w9') } as never,
    );
    const saves = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        service.create('u9', { title: `tab${i}`, payload: { i } }),
      ),
    );
    expect(new Set(saves.map((s) => s.id)).size).toBe(1);
    const count = await admin.query(
      `SELECT count(*)::int AS n FROM "TelegramAdSaleDraft" WHERE "createdByUserId"='u9'`,
    );
    expect(count.rows[0].n).toBe(1);
    await service.delete('u9', saves[0].id);
    expect(await service.list('u9')).toEqual([]);
  });
});
