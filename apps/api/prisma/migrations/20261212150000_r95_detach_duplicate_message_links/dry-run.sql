-- Read-only: rows the migration would change, by kind.
SELECT kind, count(*) AS posts FROM (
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
  AND p."text" LIKE '%&#x27;%'
) t GROUP BY kind ORDER BY kind;
