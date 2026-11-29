INSERT INTO "TelegramAdvertiserTag" ("id", "workspaceId", "name", "color", "position", "updatedAt")
SELECT 'crm_audience_' || md5(workspace.id || ':' || audience.name),
       workspace.id, audience.name, audience.color, audience.position, now()
FROM "Workspace" AS workspace
CROSS JOIN (VALUES ('внеш', '#38bdf8', 40), ('внут', '#a78bfa', 41)) AS audience(name, color, position)
ON CONFLICT ("workspaceId", "name") DO NOTHING;

WITH folder_audiences AS (
  SELECT DISTINCT membership."workspaceId", conversation."contactId",
    CASE regexp_replace(lower(folder.name), '[^а-яёіїєґ]', '', 'g')
      WHEN 'внеш' THEN 'внеш'
      WHEN 'внешний' THEN 'внеш'
      WHEN 'внешние' THEN 'внеш'
      WHEN 'зовнішні' THEN 'внеш'
      WHEN 'внут' THEN 'внут'
      WHEN 'внутр' THEN 'внут'
      WHEN 'внутренний' THEN 'внут'
      WHEN 'внутренние' THEN 'внут'
      WHEN 'внутрішні' THEN 'внут'
    END AS name
  FROM "TelegramCrmConversationFolder" AS membership
  JOIN "TelegramCrmFolder" AS folder
    ON folder.id = membership."folderId"
    AND folder."workspaceId" = membership."workspaceId"
    AND folder."mtprotoAccountId" = membership."mtprotoAccountId"
    AND folder."isActive"
  JOIN "TelegramCrmConversation" AS conversation
    ON conversation.id = membership."conversationId"
    AND conversation."workspaceId" = membership."workspaceId"
    AND conversation."mtprotoAccountId" = membership."mtprotoAccountId"
  WHERE conversation."contactId" IS NOT NULL
)
INSERT INTO "TelegramAdvertiserTagAssignment" ("advertiserId", "tagId", "workspaceId")
SELECT source."contactId", tag.id, source."workspaceId"
FROM folder_audiences AS source
JOIN "TelegramAdvertiserTag" AS tag
  ON tag."workspaceId" = source."workspaceId"
  AND tag.name = source.name
  AND tag."systemKey" IS NULL
ON CONFLICT ("advertiserId", "tagId") DO NOTHING;
