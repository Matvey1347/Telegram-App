-- R95: detach managed posts that share a Telegram message with an older post
-- of the same channel, drop the placeholder message id '0', and decode
-- `&#x27;` in published imports.
--
-- Safety: nothing here talks to Telegram. The shared message belongs to the
-- oldest post (by createdAt), which is left untouched. A later post is moved
-- to DRAFT with its links, schedule and `deleteAt` cleared: DRAFT is never
-- scheduled or published by itself, and clearing `deleteAt`/`deleteAfterHours`
-- stops its auto-delete from removing the message the older post still shows.
-- Posts with dependants (`tg-post:<id>` references), ad placements, VP or batch
-- deliveries are skipped and left for manual review. Previous values are kept
-- in "R95PostLinkBackup"; rollback.sql restores them. dry-run.sql lists the
-- affected rows without writing.

CREATE TABLE IF NOT EXISTS "R95PostLinkBackup" (
  "postId" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "status" "TelegramManagedPostStatus" NOT NULL,
  "text" TEXT,
  "scheduledAt" TIMESTAMP(3),
  "deleteAt" TIMESTAMP(3),
  "deleteAfterHours" INTEGER,
  "telegramMessageIds" TEXT[] NOT NULL,
  "telegramMessageUrls" TEXT[] NOT NULL,
  "telegramScheduledMessageIds" TEXT[] NOT NULL,
  "telegramIdVerificationStatus" "TelegramManagedPostIdVerificationStatus" NOT NULL,
  "telegramRemoteStatus" "TelegramManagedPostRemoteStatus" NOT NULL,
  "backedUpAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TEMP TABLE r95_targets ON COMMIT DROP AS
WITH shared AS (
  SELECT p.id, m.mid,
    row_number() OVER (
      PARTITION BY p."telegramChannelId", m.mid ORDER BY p."createdAt", p.id
    ) AS rn
  FROM "TelegramManagedPost" p
  CROSS JOIN LATERAL unnest(p."telegramMessageIds") AS m(mid)
  WHERE m.mid <> '0'
), later AS (SELECT DISTINCT id FROM shared WHERE rn > 1)
SELECT p.id, 'DUPLICATE_LINK' AS kind
FROM "TelegramManagedPost" p
JOIN later l ON l.id = p.id
WHERE NOT EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" a WHERE a."managedPostId" = p.id)
  AND NOT EXISTS (SELECT 1 FROM "MutualPromotionPostDelivery" d WHERE d."managedPostId" = p.id)
  AND NOT EXISTS (SELECT 1 FROM "TelegramPostBatchDelivery" d WHERE d."managedPostId" = p.id)
  AND NOT EXISTS (
    SELECT 1 FROM "TelegramManagedPost" q
    WHERE q.id <> p.id AND q."text" LIKE '%tg-post:' || p.id || '%'
  )
UNION ALL
SELECT p.id, 'PLACEHOLDER_ID'
FROM "TelegramManagedPost" p
WHERE p."telegramMessageIds" = ARRAY['0']::TEXT[]
UNION ALL
SELECT p.id, 'HTML_ENTITY'
FROM "TelegramManagedPost" p
WHERE p."status" = 'PUBLISHED' AND p."origin" = 'TELEGRAM'
  AND p."text" LIKE '%&#x27;%';

INSERT INTO "R95PostLinkBackup" (
  "postId", "kind", "status", "text", "scheduledAt", "deleteAt", "deleteAfterHours",
  "telegramMessageIds", "telegramMessageUrls", "telegramScheduledMessageIds",
  "telegramIdVerificationStatus", "telegramRemoteStatus"
)
SELECT DISTINCT ON (p.id) p.id, t.kind, p."status", p."text", p."scheduledAt",
  p."deleteAt", p."deleteAfterHours", p."telegramMessageIds", p."telegramMessageUrls",
  p."telegramScheduledMessageIds", p."telegramIdVerificationStatus", p."telegramRemoteStatus"
FROM r95_targets t JOIN "TelegramManagedPost" p ON p.id = t.id
ORDER BY p.id, t.kind
ON CONFLICT ("postId") DO NOTHING;

UPDATE "TelegramManagedPost" p SET
  "status" = 'DRAFT', "scheduledAt" = NULL, "deleteAt" = NULL,
  "deleteAfterHours" = NULL, "telegramMessageIds" = '{}',
  "telegramMessageUrls" = '{}', "telegramScheduledMessageIds" = '{}',
  "telegramIdVerificationStatus" = 'UNVERIFIED', "telegramRemoteStatus" = 'NONE',
  "lastTelegramSyncNote" = 'R95: duplicate of an older post sharing its Telegram message'
FROM r95_targets t WHERE t.id = p.id AND t.kind = 'DUPLICATE_LINK';

UPDATE "TelegramManagedPost" p SET
  "telegramMessageIds" = '{}', "telegramMessageUrls" = '{}',
  "telegramIdVerificationStatus" = 'MISSING', "deleteAt" = NULL
FROM r95_targets t WHERE t.id = p.id AND t.kind = 'PLACEHOLDER_ID';

UPDATE "TelegramManagedPost" p SET "text" = replace(p."text", '&#x27;', '''')
FROM r95_targets t WHERE t.id = p.id AND t.kind = 'HTML_ENTITY';
