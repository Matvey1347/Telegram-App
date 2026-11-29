-- Reuse the already downloaded Telegram thumbnail for an exact user in the same workspace.
WITH latest AS (
  SELECT DISTINCT ON (peer.id)
    peer.id,
    peer."workspaceId",
    message."contentMetadata" #>> '{forwarded,avatarPresentation,url}' AS photo
  FROM "TelegramCrmPeer" AS peer
  JOIN "TelegramCrmMessage" AS message
    ON message."workspaceId" = peer."workspaceId"
    AND message."contentMetadata" #>> '{forwarded,peerId}' = peer."telegramUserId"
  WHERE peer."photoUrl" IS NULL
    AND message."contentMetadata" #>> '{forwarded,avatarPresentation,type}' = 'image'
    AND message."contentMetadata" #>> '{forwarded,avatarPresentation,url}'
      ~ '^data:image/webp;base64,[A-Za-z0-9+/]+={0,2}$'
    AND length(message."contentMetadata" #>> '{forwarded,avatarPresentation,url}') <= 4120
  ORDER BY peer.id, message."sentAt" DESC, message.id DESC
)
UPDATE "TelegramCrmPeer" AS peer
SET "photoUrl" = latest.photo
FROM latest
WHERE peer.id = latest.id
  AND peer."workspaceId" = latest."workspaceId"
  AND peer."photoUrl" IS NULL;
