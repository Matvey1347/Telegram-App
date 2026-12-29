import { Client } from 'pg';
import { readCampaignHistory } from './telegram-ad-campaign-history';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';

const databaseUrl = resolveAdSalesTestDatabaseUrl(process.env);
const integration = databaseUrl ? describe : describe.skip;

integration('PostgreSQL advertiser campaign history', () => {
  it('resolves confirmed posts within scope and keeps hourly observations inside the publication window', async () => {
    const url = new URL(databaseUrl!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new Error('Campaign history regression requires local PostgreSQL');
    }
    const db = new Client({ connectionString: url.toString() });
    await db.connect();
    try {
      await db.query(`BEGIN;
        CREATE TEMP TABLE "TelegramChannel" (id text, "workspaceId" text);
        CREATE TEMP TABLE "TelegramAdSalePlacement" (id text, "workspaceId" text, "telegramAdSaleId" text, "telegramChannelId" text, "telegramPostId" text, "managedPostId" text, "publishedAt" timestamp, "deletedAt" timestamp);
        CREATE TEMP TABLE "TelegramManagedPost" (id text, "workspaceId" text, "telegramChannelId" text, status text, "telegramIdVerificationStatus" text, "telegramMessageIds" text[]);
        CREATE TEMP TABLE "TelegramPost" (id text, "workspaceId" text, "telegramChannelId" text, "telegramMessageId" text, text text, "formattedText" text, "hasMedia" bool, "mediaKind" text, "imageUrls" text[], "viewsCount" int);
        CREATE TEMP TABLE "TelegramPostMetricSnapshot" (id text, "telegramPostId" text, "collectedAt" timestamp, "viewsCount" int);
        INSERT INTO "TelegramChannel" VALUES ('channel','ws'), ('other-channel','ws');
        INSERT INTO "TelegramPost" VALUES
          ('post','ws','channel','42','Copy',null,false,null,'{}',9),
          ('other','ws','other-channel','42','Other channel',null,false,null,'{}',999),
          ('foreign','other','channel','52','Foreign',null,false,null,'{}',1000);
        INSERT INTO "TelegramManagedPost" VALUES
          ('verified','ws','channel','PUBLISHED','VERIFIED','{42}'),
          ('unverified','ws','channel','PUBLISHED','UNVERIFIED','{42}'),
          ('wrong','ws','channel','PUBLISHED','VERIFIED','{21}');
        INSERT INTO "TelegramAdSalePlacement" VALUES
          ('fallback','ws','sale','channel',null,'verified','2026-03-05 12:00','2026-03-05 14:30'),
          ('direct','ws','sale','channel','post',null,'2026-03-05 12:00',null),
          ('unverified','ws','sale','channel','post','unverified','2026-03-05 12:00',null),
          ('wrong','ws','sale','channel','post','wrong','2026-03-05 12:00',null),
          ('other-channel','ws','sale','channel','other',null,'2026-03-05 12:00',null),
          ('foreign','ws','sale','channel','foreign',null,'2026-03-05 12:00',null),
          ('missing','ws','sale','channel',null,null,'2026-03-05 12:00',null),
          ('draft','ws','sale','channel','post',null,null,null),
          ('other-sale','ws','other-sale','channel','post',null,'2026-03-05 12:00',null);
        INSERT INTO "TelegramPostMetricSnapshot" VALUES
          ('old','post','2026-03-05 11:59',50), ('zero','post','2026-03-05 12:15',0),
          ('superseded','post','2026-03-05 13:15',4), ('latest','post','2026-03-05 13:50',9),
          ('unknown','post','2026-03-05 14:00',null), ('deleted','post','2026-03-05 14:31',100),
          ('expired','post','2026-03-12 12:00:01',1000);`);

      const read = async (
        strings: TemplateStringsArray,
        ...values: string[]
      ) => {
        const sql = strings.reduce(
          (query, part, index) => query + (index ? `$${index}` : '') + part,
          '',
        );
        return (
          await db.query<
            Awaited<ReturnType<typeof readCampaignHistory>>[number]
          >(sql, values)
        ).rows;
      };
      const rows = await readCampaignHistory(
        { $queryRaw: read } as never,
        'ws',
        'sale',
      );
      expect(
        Object.fromEntries(
          rows.map(({ placementId, series }) => [
            placementId,
            series.map(({ views }) => views),
          ]),
        ),
      ).toEqual({
        fallback: [0, 9],
        direct: [0, 9, 100],
      });
      expect(
        rows.find(({ placementId }) => placementId === 'fallback')?.series[0],
      ).toEqual({
        at: '2026-03-05T12:15:00.000Z',
        views: 0,
      });
    } finally {
      await db.end();
    }
  });
});
