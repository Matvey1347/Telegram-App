INSERT INTO "TelegramAdvertiserTag" ("id", "workspaceId", "name", "color", "position", "updatedAt")
SELECT 'crm_local_' || md5(w."id" || category.name), w."id", category.name, category.color, category.position, now()
FROM "Workspace" w
CROSS JOIN (VALUES ('внеш', '#38bdf8', 40), ('внут', '#a78bfa', 41)) AS category(name, color, position)
ON CONFLICT ("workspaceId", "name") DO NOTHING;

WITH previous_memberships AS (
  SELECT a."workspaceId", a."advertiserId", t."name"
  FROM "TelegramAdvertiserTagAssignment" a
  JOIN "TelegramAdvertiserTag" t ON t."id" = a."tagId" AND t."workspaceId" = a."workspaceId"
  WHERE t."systemKey" LIKE 'TELEGRAM_FOLDER:%'
  UNION
  SELECT c."workspaceId", c."contactId", f."name"
  FROM "TelegramCrmConversationFolder" m
  JOIN "TelegramCrmConversation" c ON c."id" = m."conversationId" AND c."workspaceId" = m."workspaceId"
  JOIN "TelegramCrmFolder" f ON f."id" = m."folderId" AND f."workspaceId" = m."workspaceId"
  WHERE c."contactId" IS NOT NULL AND f."isActive"
), classified AS (
  SELECT "workspaceId", "advertiserId", CASE
    WHEN lower("name") ~ '(^|[^а-яё])внеш(ний|ние|няя|нее)?([^а-яё]|$)' THEN 'внеш'
    WHEN lower("name") ~ '(^|[^а-яё])внут(ренний|ренние|ренняя|реннее)?([^а-яё]|$)' THEN 'внут'
  END AS tag
  FROM previous_memberships
)
INSERT INTO "TelegramAdvertiserTagAssignment" ("advertiserId", "tagId", "workspaceId")
SELECT c."advertiserId", t."id", c."workspaceId"
FROM classified c
JOIN "TelegramAdvertiser" a ON a."id" = c."advertiserId" AND a."workspaceId" = c."workspaceId"
JOIN "TelegramAdvertiserTag" t ON t."workspaceId" = c."workspaceId" AND t."name" = c.tag AND t."systemKey" IS NULL
ON CONFLICT ("advertiserId", "tagId") DO NOTHING;
