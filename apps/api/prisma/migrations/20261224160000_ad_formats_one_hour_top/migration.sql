-- Owner's rule (2026-12-24): an ad always gets exactly one hour on top, so the
-- formats 2/48 and 3/72 become 1/48 and 1/72. Data only; prices and
-- "updatedAt" stay as they are. All or nothing.
-- Ads that are already sold keep the hours they were sold with: no placement is
-- changed here. After this, 2/48 is an explicit choice in a sale (the format
-- 1/48 with 120 minutes on the placement).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- (workspace, channel, name) is unique. Where the channel already has the new
-- name, both products stay with their own price, placements and snapshots; the
-- old one goes off sale and gets the one hour.
UPDATE "TelegramAdProduct" AS former
SET "isActive" = false, "topDurationMinutes" = 60
FROM "TelegramAdProduct" AS renamed
WHERE (former."isActive" OR former."topDurationMinutes" IS DISTINCT FROM 60)
  AND renamed."workspaceId" = former."workspaceId"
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

-- Message templates refer to formats by name. A product that still has an old
-- name here stands next to a separate new one, so a template that covers its
-- channel keeps the old name: its price and label must not move to the other
-- product.
WITH template_names AS (
  SELECT template."id", array_agg(pair."former") AS "names"
  FROM "TelegramChannelMessageTemplate" AS template
  CROSS JOIN (VALUES ('2/48'), ('3/72')) AS pair("former")
  WHERE (
      pair."former" = ANY(template."excludedProductNames" || template."viewProductNames")
      OR template."productNameOverrides" ? pair."former"
      OR template."bundleBasePriceOverrides" ? pair."former"
    )
    AND NOT EXISTS (
      SELECT 1
      FROM "TelegramAdProduct" AS separate
      WHERE separate."workspaceId" = template."workspaceId"
        AND separate."name" = pair."former"
        AND CASE template."scopeMode"
          WHEN 'NETWORK' THEN template."networkId" IS NULL OR EXISTS (
            SELECT 1
            FROM "TelegramChannelNetworkMember" AS member
            WHERE member."networkId" = template."networkId"
              AND member."telegramChannelId" = separate."telegramChannelId"
          )
          ELSE separate."telegramChannelId" = ANY(template."channelIds")
        END
    )
  GROUP BY template."id"
)
UPDATE "TelegramChannelMessageTemplate" AS template
SET
  "excludedProductNames" = ARRAY(
    SELECT CASE WHEN item."name" = ANY(template_names."names")
      THEN CASE item."name" WHEN '2/48' THEN '1/48' ELSE '1/72' END
      ELSE item."name" END
    FROM unnest(template."excludedProductNames") WITH ORDINALITY AS item("name", "position")
    GROUP BY 1
    ORDER BY min(item."position")
  ),
  "viewProductNames" = ARRAY(
    SELECT CASE WHEN item."name" = ANY(template_names."names")
      THEN CASE item."name" WHEN '2/48' THEN '1/48' ELSE '1/72' END
      ELSE item."name" END
    FROM unnest(template."viewProductNames") WITH ORDINALITY AS item("name", "position")
    GROUP BY 1
    ORDER BY min(item."position")
  ),
  -- The right side of || wins, so a value already stored under the new name stays.
  "productNameOverrides" = CASE jsonb_typeof(template."productNameOverrides")
    WHEN 'object' THEN jsonb_strip_nulls(jsonb_build_object(
      '1/48', CASE WHEN '2/48' = ANY(template_names."names") THEN template."productNameOverrides" -> '2/48' END,
      '1/72', CASE WHEN '3/72' = ANY(template_names."names") THEN template."productNameOverrides" -> '3/72' END
    )) || (template."productNameOverrides" - template_names."names")
    ELSE template."productNameOverrides"
  END,
  "bundleBasePriceOverrides" = CASE jsonb_typeof(template."bundleBasePriceOverrides")
    WHEN 'object' THEN jsonb_strip_nulls(jsonb_build_object(
      '1/48', CASE WHEN '2/48' = ANY(template_names."names") THEN template."bundleBasePriceOverrides" -> '2/48' END,
      '1/72', CASE WHEN '3/72' = ANY(template_names."names") THEN template."bundleBasePriceOverrides" -> '3/72' END
    )) || (template."bundleBasePriceOverrides" - template_names."names")
    ELSE template."bundleBasePriceOverrides"
  END
FROM template_names
WHERE template."id" = template_names."id";

COMMIT;
