-- Run with psql and ON_ERROR_STOP=1. The input variables contain the coordinator's
-- approved JSON arrays (pairs: channel, mid, keep, detach, telegram_date,
-- keep_slot, detach_slot; entities: id, channel). No automatic deployment.
BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';

CREATE TEMP TABLE r95_pairs ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset(:'pairs'::jsonb) AS p(
  channel text, mid text, keep text, detach text, telegram_date timestamp,
  keep_slot timestamp, detach_slot timestamp
);
CREATE TEMP TABLE r95_entities ON COMMIT DROP AS
SELECT * FROM jsonb_to_recordset(:'entities'::jsonb) AS e(id text, channel text);
CREATE TEMP TABLE r95_before (id text PRIMARY KEY, kind text, row jsonb) ON COMMIT DROP;
INSERT INTO r95_before
SELECT p.id, t.kind, to_jsonb(p)
FROM (
  SELECT keep AS id, channel, 'KEEP' AS kind FROM r95_pairs
  UNION ALL SELECT detach, channel, 'DETACH' FROM r95_pairs
  UNION ALL SELECT id, channel, 'ENTITY' FROM r95_entities
) t
JOIN "TelegramManagedPost" p ON p.id=t.id AND p."telegramChannelId"=t.channel
ORDER BY p.id FOR UPDATE OF p;

DO $$
BEGIN
  IF (SELECT count(*) FROM r95_pairs) <> 9 OR (SELECT count(*) FROM r95_entities) <> 9
     OR (SELECT count(*) FROM r95_before) <> 27 THEN
    RAISE EXCEPTION 'R95_APPROVAL_COUNT';
  END IF;
  IF EXISTS (
    SELECT 1 FROM r95_pairs q
    JOIN "TelegramManagedPost" k ON k.id=q.keep
    JOIN "TelegramManagedPost" d ON d.id=q.detach
    LEFT JOIN "TelegramPost" t ON t."telegramChannelId"=q.channel AND t."telegramMessageId"=q.mid
    WHERE k."workspaceId" <> d."workspaceId" OR q.mid IS NULL OR q.mid !~ '^[1-9][0-9]*$'
      OR k.status <> 'PUBLISHED' OR d.status <> 'PUBLISHED' OR d.origin = 'TELEGRAM'
      OR k."telegramMessageIds" <> ARRAY[q.mid] OR d."telegramMessageIds" <> ARRAY[q.mid]
      OR t."workspaceId" IS DISTINCT FROM k."workspaceId"
      OR t."postDate" IS DISTINCT FROM q.telegram_date
      OR q.keep_slot IS NULL OR q.detach_slot IS NULL
      OR q.telegram_date - q.keep_slot NOT BETWEEN interval '-1 second' AND interval '90 seconds'
      OR q.telegram_date - q.detach_slot BETWEEN interval '-1 second' AND interval '90 seconds'
      OR EXISTS (
        SELECT 1 FROM (VALUES (q.keep, q.keep_slot), (q.detach, q.detach_slot)) v(id, slot)
        WHERE (SELECT array_agg(DISTINCT r."scheduledAt") FROM "TelegramManagedPostRevision" r
          WHERE r."telegramManagedPostId"=v.id AND r.status='SCHEDULED'
            AND cardinality(r."telegramMessageIds")=0 AND r."scheduledAt" IS NOT NULL
        ) IS DISTINCT FROM ARRAY[v.slot]
      )
      OR EXISTS (SELECT 1 FROM "TelegramManagedPost" x
        WHERE x."telegramChannelId"=q.channel AND x."telegramMessageIds" @> ARRAY[q.mid]
          AND x.id NOT IN (q.keep,q.detach))
      OR EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" a WHERE a."managedPostId"=d.id)
      OR EXISTS (SELECT 1 FROM "MutualPromotionPostDelivery" v WHERE v."managedPostId"=d.id)
      OR EXISTS (SELECT 1 FROM "TelegramPostBatchDelivery" b WHERE b."managedPostId"=d.id)
      OR EXISTS (SELECT 1 FROM "TelegramManagedPost" x WHERE x.id<>d.id AND x.text LIKE '%tg-post:'||d.id||'%')
  ) OR EXISTS (
    SELECT 1 FROM r95_entities e JOIN "TelegramManagedPost" p ON p.id=e.id
    WHERE p.status <> 'PUBLISHED' OR p.origin <> 'TELEGRAM'
      OR p.text IS NULL OR p.text NOT LIKE '%&#x27;%'
  ) THEN
    RAISE EXCEPTION 'R95_STALE_EVIDENCE';
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS r95_backup;
CREATE TABLE r95_backup.approved_post_repair (
  id text PRIMARY KEY, kind text NOT NULL, before_row jsonb NOT NULL, after_row jsonb
);
INSERT INTO r95_backup.approved_post_repair (id,kind,before_row)
SELECT id,kind,row FROM r95_before WHERE kind <> 'KEEP';

UPDATE "TelegramManagedPost" p SET
  "telegramMessageIds"='{}', "telegramMessageUrls"='{}', "telegramPostId"=NULL,
  "telegramScheduledMessageIds"='{}', "telegramIdVerificationStatus"='MISSING',
  "telegramRemoteStatus"='MISSING', "telegramLinkSource"='MANUAL',
  "telegramIdVerifiedAt"=NULL, "scheduledAt"=NULL, "deleteAt"=NULL, "deleteAfterHours"=NULL,
  "publicationSlotId"=NULL, "plannerSlotId"=NULL,
  "lastTelegramSyncNote"='R95: detached duplicate Telegram message'
FROM r95_pairs q WHERE p.id=q.detach;

UPDATE "TelegramManagedPost" p SET text=replace(p.text,'&#x27;',chr(39))
FROM r95_entities e WHERE p.id=e.id;

UPDATE r95_backup.approved_post_repair b SET after_row=to_jsonb(p)
FROM "TelegramManagedPost" p WHERE p.id=b.id;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM r95_before b JOIN "TelegramManagedPost" p USING(id)
    WHERE b.kind='KEEP' AND b.row<>to_jsonb(p))
  OR (SELECT count(*) FROM r95_pairs q JOIN "TelegramManagedPost" p ON p.id=q.detach
    WHERE cardinality(p."telegramMessageIds")=0 AND p."deleteAt" IS NULL)<>9
  OR (SELECT count(*) FROM r95_before b JOIN "TelegramManagedPost" p USING(id)
    WHERE b.kind='ENTITY' AND p.text=replace(b.row->>'text','&#x27;',chr(39))
      AND b.row-'text'=to_jsonb(p)-'text')<>9 THEN
    RAISE EXCEPTION 'R95_POSTCONDITION';
  END IF;
END $$;
SELECT kind, count(*) FROM r95_before GROUP BY kind ORDER BY kind;
COMMIT;
