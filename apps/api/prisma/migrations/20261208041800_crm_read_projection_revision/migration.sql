ALTER TABLE "TelegramCrmConversation" ADD COLUMN "readProjectionRevision" INTEGER NOT NULL DEFAULT 0;

CREATE FUNCTION "advanceCrmReadProjectionRevision"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."readProjectionRevision" := CASE WHEN OLD."readProjectionRevision" = 2147483647 THEN 0 ELSE OLD."readProjectionRevision" + 1 END;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "TelegramCrmConversation_read_projection_revision"
BEFORE UPDATE OF "unreadCount", "readState", "lastReadInboxTelegramMessageId", "unreadSnapshotPts", "unreadSnapshotTopMessageId"
ON "TelegramCrmConversation" FOR EACH ROW EXECUTE FUNCTION "advanceCrmReadProjectionRevision"();
