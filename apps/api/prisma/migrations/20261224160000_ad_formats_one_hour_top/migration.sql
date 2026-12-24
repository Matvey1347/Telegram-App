-- Owner's rule (2026-12-24): an ad always gets exactly one hour on top, so the
-- formats 2/48 and 3/72 become 1/48 and 1/72. Data only; prices and
-- "updatedAt" stay as they are.

-- (workspace, channel, name) is unique. Where the channel already has the new
-- name, both products stay with their own price, placements and snapshots; the
-- old one only goes off sale.
UPDATE "TelegramAdProduct" AS former
SET "isActive" = false
FROM "TelegramAdProduct" AS renamed
WHERE renamed."workspaceId" = former."workspaceId"
  AND renamed."telegramChannelId" = former."telegramChannelId"
  AND (former."name", renamed."name") IN (('2/48', '1/48'), ('3/72', '1/72'));

UPDATE "TelegramAdProduct" AS former
SET
  "name" = CASE former."name" WHEN '2/48' THEN '1/48' ELSE '1/72' END,
  "topDurationMinutes" = 60
WHERE former."name" IN ('2/48', '3/72')
  AND NOT EXISTS (
    SELECT 1
    FROM "TelegramAdProduct" AS renamed
    WHERE renamed."workspaceId" = former."workspaceId"
      AND renamed."telegramChannelId" = former."telegramChannelId"
      AND (former."name", renamed."name") IN (('2/48', '1/48'), ('3/72', '1/72'))
  );

-- Only ads that are still ahead get the new hour. The status alone does not
-- tell: a published or past placement can stay RESERVED, and it keeps the
-- hours it was sold with. "scheduledAt" holds UTC without a time zone.
UPDATE "TelegramAdSalePlacement" AS placement
SET "topDurationMinutesSnapshot" = 60
WHERE placement."status" NOT IN ('PUBLISHED', 'COMPLETED', 'CANCELLED')
  AND placement."publishedAt" IS NULL
  AND placement."telegramPostId" IS NULL
  AND placement."scheduledAt" > (now() AT TIME ZONE 'UTC')
  AND NOT EXISTS (
    SELECT 1
    FROM "TelegramManagedPost" AS post
    WHERE post."id" = placement."managedPostId"
      AND (post."status" IN ('PUBLISHING', 'PUBLISHED') OR post."publishedAt" IS NOT NULL)
  )
  AND (
    (placement."topDurationMinutesSnapshot" = 120 AND placement."feedDurationHoursSnapshot" = 48)
    OR (placement."topDurationMinutesSnapshot" = 180 AND placement."feedDurationHoursSnapshot" = 72)
  );

-- Message templates refer to formats by name.
UPDATE "TelegramChannelMessageTemplate"
SET
  "excludedProductNames" = ARRAY(
    SELECT CASE item."name" WHEN '2/48' THEN '1/48' WHEN '3/72' THEN '1/72' ELSE item."name" END
    FROM unnest("excludedProductNames") WITH ORDINALITY AS item("name", "position")
    GROUP BY 1
    ORDER BY min(item."position")
  ),
  "viewProductNames" = ARRAY(
    SELECT CASE item."name" WHEN '2/48' THEN '1/48' WHEN '3/72' THEN '1/72' ELSE item."name" END
    FROM unnest("viewProductNames") WITH ORDINALITY AS item("name", "position")
    GROUP BY 1
    ORDER BY min(item."position")
  )
WHERE "excludedProductNames" && ARRAY['2/48', '3/72']
  OR "viewProductNames" && ARRAY['2/48', '3/72'];

-- The right side of || wins, so a value already stored under the new name stays.
UPDATE "TelegramChannelMessageTemplate"
SET "productNameOverrides" =
  jsonb_strip_nulls(jsonb_build_object(
    '1/48', "productNameOverrides" -> '2/48',
    '1/72', "productNameOverrides" -> '3/72'
  )) || ("productNameOverrides" - '2/48' - '3/72')
WHERE jsonb_typeof("productNameOverrides") = 'object'
  AND "productNameOverrides" ?| ARRAY['2/48', '3/72'];

UPDATE "TelegramChannelMessageTemplate"
SET "bundleBasePriceOverrides" =
  jsonb_strip_nulls(jsonb_build_object(
    '1/48', "bundleBasePriceOverrides" -> '2/48',
    '1/72', "bundleBasePriceOverrides" -> '3/72'
  )) || ("bundleBasePriceOverrides" - '2/48' - '3/72')
WHERE jsonb_typeof("bundleBasePriceOverrides") = 'object'
  AND "bundleBasePriceOverrides" ?| ARRAY['2/48', '3/72'];
