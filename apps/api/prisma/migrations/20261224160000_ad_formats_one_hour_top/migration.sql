-- Owner's rule (2026-12-24): an ad always gets exactly one hour on top, so the
-- formats 2/48 and 3/72 become 1/48 and 1/72. Data only; prices and
-- "updatedAt" stay as they are.

-- A channel can already have the new name, and (workspace, channel, name) is
-- unique. Keep the product that is on sale (the new name when both are), move
-- the placements and price snapshots of the other one to it, then drop the other.
CREATE TEMP TABLE "_AdFormatMerge" AS
SELECT
  CASE WHEN former."isActive" AND NOT renamed."isActive" THEN former."id" ELSE renamed."id" END AS "keepId",
  CASE WHEN former."isActive" AND NOT renamed."isActive" THEN renamed."id" ELSE former."id" END AS "dropId"
FROM "TelegramAdProduct" AS former
JOIN "TelegramAdProduct" AS renamed
  ON renamed."workspaceId" = former."workspaceId"
  AND renamed."telegramChannelId" = former."telegramChannelId"
  AND (former."name", renamed."name") IN (('2/48', '1/48'), ('3/72', '1/72'));

UPDATE "TelegramAdSalePlacement" AS placement
SET "telegramAdProductId" = merge."keepId"
FROM "_AdFormatMerge" AS merge
WHERE placement."telegramAdProductId" = merge."dropId";

UPDATE "TelegramAdPriceSnapshot" AS snapshot
SET "telegramAdProductId" = merge."keepId"
FROM "_AdFormatMerge" AS merge
WHERE snapshot."telegramAdProductId" = merge."dropId";

DELETE FROM "TelegramAdProduct" AS product
USING "_AdFormatMerge" AS merge
WHERE product."id" = merge."dropId";

DROP TABLE "_AdFormatMerge";

UPDATE "TelegramAdProduct"
SET
  "name" = CASE "name" WHEN '2/48' THEN '1/48' WHEN '3/72' THEN '1/72' ELSE "name" END,
  "topDurationMinutes" = 60
WHERE "name" IN ('2/48', '3/72')
  OR ("name" IN ('1/48', '1/72') AND "topDurationMinutes" IS DISTINCT FROM 60);

-- Finished deals keep the hours they were agreed with.
UPDATE "TelegramAdSalePlacement"
SET "topDurationMinutesSnapshot" = 60
WHERE "status" NOT IN ('COMPLETED', 'CANCELLED')
  AND (
    ("topDurationMinutesSnapshot" = 120 AND "feedDurationHoursSnapshot" = 48)
    OR ("topDurationMinutesSnapshot" = 180 AND "feedDurationHoursSnapshot" = 72)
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
