BEGIN ISOLATION LEVEL SERIALIZABLE;
SET LOCAL lock_timeout = '2s';
DO $$
DECLARE restored integer;
BEGIN
  UPDATE "TelegramManagedPost" p SET
    text=r.text, "telegramMessageIds"=r."telegramMessageIds",
    "telegramMessageUrls"=r."telegramMessageUrls", "telegramPostId"=r."telegramPostId",
    "telegramScheduledMessageIds"=r."telegramScheduledMessageIds",
    "telegramIdVerificationStatus"=r."telegramIdVerificationStatus",
    "telegramRemoteStatus"=r."telegramRemoteStatus", "telegramLinkSource"=r."telegramLinkSource",
    "telegramIdVerifiedAt"=r."telegramIdVerifiedAt", "scheduledAt"=r."scheduledAt",
    "deleteAt"=r."deleteAt", "deleteAfterHours"=r."deleteAfterHours",
    "publicationSlotId"=r."publicationSlotId", "plannerSlotId"=r."plannerSlotId",
    "lastTelegramSyncNote"=r."lastTelegramSyncNote"
  FROM r95_backup.approved_post_repair b,
    LATERAL jsonb_populate_record(NULL::"TelegramManagedPost", b.before_row) r
  WHERE p.id=b.id AND b.after_row=to_jsonb(p);
  GET DIAGNOSTICS restored=ROW_COUNT;
  IF restored<>18 THEN RAISE EXCEPTION 'R95_ROLLBACK_CONFLICT'; END IF;
END $$;
DROP TABLE r95_backup.approved_post_repair;
COMMIT;
