-- R95: detach managed posts that share a Telegram message with another post of
-- the same channel, drop the placeholder message id '0', and decode `&#x27;` in
-- published imports.
--
-- Safety: nothing here talks to Telegram.
-- * Survivor: among posts sharing a message the one that really holds it keeps
--   it: remote PUBLISHED first, then VERIFIED, then the oldest (createdAt, id).
-- * The others stay PUBLISHED (never DRAFT: DRAFT posts enter the autopilot
--   draft pool and could be re-published) with empty message links and
--   verification MISSING, exactly like the '0' placeholder rows. Their
--   schedule, `deleteAt`/`deleteAfterHours` (which would delete the shared
--   message), publication/planner slot and `telegramPostId` (the analytics
--   record of the shared message, which would be counted twice) are cleared.
-- * Duplicates of origin TELEGRAM (imports) are skipped: an explicit
--   reconciliation would delete an import record that has no message. They are
--   left for a separate task.
-- * Posts with dependants (`tg-post:<id>` references), ad placements, VP or
--   batch deliveries are skipped for manual review.
-- Previous values go to r95_backup.post_link, a separate schema so that
-- `prisma migrate diff` (public only) keeps matching schema.prisma.
-- rollback.sql restores them; dry-run.sql lists the affected rows read-only.

CREATE SCHEMA IF NOT EXISTS r95_backup;

CREATE TABLE IF NOT EXISTS r95_backup.post_link (
  "postId" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "text" TEXT,
  "scheduledAt" TIMESTAMP(3),
  "deleteAt" TIMESTAMP(3),
  "deleteAfterHours" INTEGER,
  "telegramMessageIds" TEXT[] NOT NULL,
  "telegramMessageUrls" TEXT[] NOT NULL,
  "telegramScheduledMessageIds" TEXT[] NOT NULL,
  "telegramIdVerificationStatus" TEXT NOT NULL,
  "publicationSlotId" TEXT,
  "plannerSlotId" TEXT,
  "telegramPostId" TEXT,
  "lastTelegramSyncNote" TEXT,
  "backedUpAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Not ON COMMIT DROP: Prisma runs each statement in autocommit, which would drop
-- the table immediately.
CREATE TEMP TABLE r95_targets AS
WITH shared AS (
  SELECT p.id, m.mid,
    row_number() OVER (
      PARTITION BY p."telegramChannelId", m.mid
      ORDER BY (p."telegramRemoteStatus" = 'PUBLISHED') DESC,
        (p."telegramIdVerificationStatus" = 'VERIFIED') DESC,
        p."createdAt", p.id
    ) AS rn
  FROM "TelegramManagedPost" p
  CROSS JOIN LATERAL unnest(p."telegramMessageIds") AS m(mid)
  WHERE m.mid <> '0'
), later AS (SELECT DISTINCT id FROM shared WHERE rn > 1)
SELECT p.id, 'DUPLICATE_LINK' AS kind
FROM "TelegramManagedPost" p
JOIN later l ON l.id = p.id
WHERE p."origin" <> 'TELEGRAM'
  AND NOT EXISTS (SELECT 1 FROM "TelegramAdSalePlacement" a WHERE a."managedPostId" = p.id)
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

INSERT INTO r95_backup.post_link (
  "postId", "kind", "text", "scheduledAt", "deleteAt", "deleteAfterHours",
  "telegramMessageIds", "telegramMessageUrls", "telegramScheduledMessageIds",
  "telegramIdVerificationStatus", "publicationSlotId", "plannerSlotId",
  "telegramPostId", "lastTelegramSyncNote"
)
SELECT DISTINCT ON (p.id) p.id, t.kind, p."text", p."scheduledAt", p."deleteAt",
  p."deleteAfterHours", p."telegramMessageIds", p."telegramMessageUrls",
  p."telegramScheduledMessageIds", p."telegramIdVerificationStatus"::TEXT,
  p."publicationSlotId", p."plannerSlotId", p."telegramPostId", p."lastTelegramSyncNote"
FROM r95_targets t JOIN "TelegramManagedPost" p ON p.id = t.id
ORDER BY p.id, t.kind
ON CONFLICT ("postId") DO NOTHING;

UPDATE "TelegramManagedPost" p SET
  "scheduledAt" = NULL, "deleteAt" = NULL, "deleteAfterHours" = NULL,
  "telegramMessageIds" = '{}', "telegramMessageUrls" = '{}',
  "telegramScheduledMessageIds" = '{}', "telegramIdVerificationStatus" = 'MISSING',
  "publicationSlotId" = NULL, "plannerSlotId" = NULL, "telegramPostId" = NULL,
  "lastTelegramSyncNote" = 'R95: duplicate of another post sharing its Telegram message'
FROM r95_targets t WHERE t.id = p.id AND t.kind = 'DUPLICATE_LINK';

UPDATE "TelegramManagedPost" p SET
  "telegramMessageIds" = '{}', "telegramMessageUrls" = '{}',
  "telegramIdVerificationStatus" = 'MISSING', "deleteAt" = NULL
FROM r95_targets t WHERE t.id = p.id AND t.kind = 'PLACEHOLDER_ID';

UPDATE "TelegramManagedPost" p SET "text" = replace(p."text", '&#x27;', '''')
FROM r95_targets t WHERE t.id = p.id AND t.kind = 'HTML_ENTITY';

DROP TABLE r95_targets;
