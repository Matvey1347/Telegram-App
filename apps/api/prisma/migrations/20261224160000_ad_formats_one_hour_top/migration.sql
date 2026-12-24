-- Owner's rule (2026-12-24): an ad always gets exactly one hour on top, so the
-- formats 2/48 and 3/72 become 1/48 and 1/72. Data only; prices and
-- "updatedAt" stay as they are. All or nothing.
-- One time only: after this, 2/48 is an explicit choice in a sale (the format
-- 1/48 with 120 minutes on the placement). The ads to change are found by the
-- products that still have an old name and its hours now. This leaves no such
-- product behind, so running it again does not touch a sale made in between.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE "r9849_former" ON COMMIT DROP AS
SELECT "id", "name"
FROM "TelegramAdProduct"
WHERE ("name", "topDurationMinutes") IN (('2/48', 120), ('3/72', 180));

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

-- Only ads that are still ahead get the new hour, and only those sold in one of
-- the old formats itself: a custom format, or a placement without a format,
-- keeps its hours. Everything that is out, or may be on its way out, keeps the
-- hours it was sold with; the status alone does not tell, a published or past
-- placement can stay RESERVED.
-- This runs last and never waits for a publication: ads due within 15 minutes
-- are left alone and rows that are being written are skipped. Time columns hold
-- UTC without a time zone.
WITH ahead AS (
  SELECT placement."id"
  FROM "TelegramAdSalePlacement" AS placement
  JOIN "r9849_former" AS former ON former."id" = placement."telegramAdProductId"
  JOIN "TelegramAdSale" AS sale ON sale."id" = placement."telegramAdSaleId"
  LEFT JOIN "TelegramManagedPost" AS post ON post."id" = placement."managedPostId"
  WHERE (
      (
        former."name" = '2/48'
        AND placement."topDurationMinutesSnapshot" = 120
        AND placement."feedDurationHoursSnapshot" = 48
      )
      OR (
        former."name" = '3/72'
        AND placement."topDurationMinutesSnapshot" = 180
        AND placement."feedDurationHoursSnapshot" = 72
      )
    )
    AND NOT placement."isPermanentSnapshot"
    AND placement."status" IN ('DRAFT', 'RESERVED', 'SCHEDULED')
    AND sale."status" IN ('DRAFT', 'RESERVED', 'CONFIRMED', 'IN_PROGRESS')
    AND placement."publishedAt" IS NULL
    AND placement."telegramPostId" IS NULL
    AND placement."deletedAt" IS NULL
    AND placement."completedAt" IS NULL
    AND placement."scheduledAt" > (now() AT TIME ZONE 'UTC') + interval '15 minutes'
    AND (
      post."id" IS NULL
      OR (
        post."status" IN ('DRAFT', 'SCHEDULED')
        AND post."telegramRemoteStatus" IN ('NONE', 'SCHEDULED')
        AND post."publishedAt" IS NULL
        AND post."telegramPostId" IS NULL
        AND cardinality(post."telegramMessageIds") = 0
        AND (
          post."scheduledAt" IS NULL
          OR post."scheduledAt" > (now() AT TIME ZONE 'UTC') + interval '15 minutes'
        )
        AND (
          post."deliveryClaimOwner" IS NULL
          OR post."deliveryClaimExpiresAt" <= (now() AT TIME ZONE 'UTC')
        )
        AND NOT EXISTS (
          SELECT 1
          FROM "TelegramManagedPostSendOperation" AS operation
          WHERE operation."postId" = post."id"
            AND operation."status" IN ('STARTED', 'ACKED', 'UNKNOWN')
        )
      )
    )
  FOR NO KEY UPDATE OF placement SKIP LOCKED
)
UPDATE "TelegramAdSalePlacement" AS placement
SET "topDurationMinutesSnapshot" = 60
FROM ahead
WHERE placement."id" = ahead."id";

COMMIT;
