-- psql -X -v ON_ERROR_STOP=1 -f scripts/db/r95-managed-post-repair.test.sql
-- Use a disposable database with the application schema.
SELECT current_database() LIKE 'r95_test_%' AS disposable \gset
\if :disposable
\else
  \quit 1
\endif
CREATE TEMP TABLE "TelegramManagedPost" AS TABLE public."TelegramManagedPost" WITH NO DATA;
CREATE TEMP TABLE "TelegramManagedPostRevision" AS TABLE public."TelegramManagedPostRevision" WITH NO DATA;
CREATE TEMP TABLE "TelegramPost" AS TABLE public."TelegramPost" WITH NO DATA;
CREATE TEMP TABLE "TelegramAdSalePlacement" AS TABLE public."TelegramAdSalePlacement" WITH NO DATA;
CREATE TEMP TABLE "MutualPromotionPostDelivery" AS TABLE public."MutualPromotionPostDelivery" WITH NO DATA;
CREATE TEMP TABLE "TelegramPostBatchDelivery" AS TABLE public."TelegramPostBatchDelivery" WITH NO DATA;

CREATE TEMP TABLE fixture AS
SELECT n::text mid, 'keeper-'||n AS keep, 'detached-'||n AS detach, 'channel'::text channel,
       timestamp '2026-01-01 10:00' + n*interval '1 minute' AS telegram_date,
       30+n AS keep_delay
FROM generate_series(1,9) n;
SELECT jsonb_agg(to_jsonb(f)||jsonb_build_object(
  'keep_slot',telegram_date-keep_delay*interval '1 second',
  'detach_slot',telegram_date-interval '3 hours')) AS pairs FROM fixture f \gset
SELECT jsonb_agg(jsonb_build_object('id','entity-'||mid,'channel',channel)) AS entities FROM fixture \gset

INSERT INTO "TelegramManagedPost" (id,"workspaceId","telegramChannelId",status,origin,
  "telegramRemoteStatus","telegramIdVerificationStatus","telegramMessageIds","deleteAt","createdAt",text)
SELECT v.id,'workspace',f.channel,'PUBLISHED',v.origin::"TelegramManagedPostOrigin",'PUBLISHED',
  'VERIFIED',ARRAY[v.mid],f.telegram_date+interval '1 day',v.created,'A&#x27;s caption'
FROM fixture f CROSS JOIN LATERAL (VALUES
  (f.keep,f.mid,'SYSTEM',f.telegram_date),
  (f.detach,f.mid,'SYSTEM',f.telegram_date+CASE WHEN f.mid IN ('1','2') THEN interval '-1 day' ELSE interval '1 day' END),
  ('entity-'||f.mid,'1'||f.mid,'TELEGRAM',f.telegram_date)
) v(id,mid,origin,created);

INSERT INTO "TelegramManagedPostRevision" ("telegramManagedPostId",status,"scheduledAt","telegramMessageIds")
SELECT v.id,'SCHEDULED',telegram_date-v.delay,'{}'
FROM fixture f CROSS JOIN LATERAL (VALUES
  (f.keep,keep_delay*interval '1 second'), (f.detach,interval '3 hours')
) v(id,delay);
INSERT INTO "TelegramPost" (id,"workspaceId","telegramChannelId","telegramMessageId","postDate")
SELECT 'remote-'||mid,'workspace',channel,mid,telegram_date FROM fixture;
CREATE TEMP TABLE expected AS SELECT * FROM "TelegramManagedPost";

\ir r95-managed-post-repair.sql
DO $$
BEGIN
  IF (SELECT count(*) FROM fixture f JOIN expected k ON k.id=f.keep
          JOIN expected d ON d.id=f.detach WHERE d."createdAt"<k."createdAt")<>2
  OR EXISTS (SELECT 1 FROM fixture f JOIN "TelegramManagedPost" k ON k.id=f.keep
          JOIN "TelegramManagedPost" d ON d.id=f.detach
          WHERE k."telegramMessageIds"<>ARRAY[f.mid] OR d."telegramMessageIds"<>'{}') THEN
    RAISE EXCEPTION 'R95_REGRESSION';
  END IF;
END $$;
\ir r95-managed-post-rollback.sql
DO $$
BEGIN
  IF EXISTS ((SELECT * FROM "TelegramManagedPost" EXCEPT SELECT * FROM expected)
      UNION ALL (SELECT * FROM expected EXCEPT SELECT * FROM "TelegramManagedPost")) THEN
    RAISE EXCEPTION 'R95_ROLLBACK_REGRESSION';
  END IF;
END $$;
