ALTER TYPE "TelegramManualSyncSection" ADD VALUE 'PUBLIC_INFO_AND_STATS';

ALTER TABLE "TelegramManualSyncTarget"
    ADD COLUMN "operationSection" "TelegramManualSyncSection";
UPDATE "TelegramManualSyncTarget" SET "operationSection" = section;
ALTER TABLE "TelegramManualSyncTarget"
    ALTER COLUMN "operationSection" SET NOT NULL,
    DROP CONSTRAINT "TelegramManualSyncTarget_operation_section_fkey",
    ADD CONSTRAINT "TelegramManualSyncTarget_operation_section_fkey"
      FOREIGN KEY ("operationId", "operationSection") REFERENCES "TelegramManualSyncOperation"("id", "section") ON DELETE CASCADE ON UPDATE RESTRICT,
    ADD CONSTRAINT "TelegramManualSyncTarget_section_membership_check" CHECK (
      section::text IN ('PUBLIC_INFO', 'BROADCAST_STATS') AND
      ("operationSection" = section OR "operationSection"::text = 'PUBLIC_INFO_AND_STATS')
    );

DROP INDEX "TelegramManualSyncTarget_operation_channel_key";
CREATE UNIQUE INDEX "TelegramManualSyncTarget_operation_channel_section_key"
    ON "TelegramManualSyncTarget" ("operationId", "channelId", section);

-- Older single-section admission writers omit the new parent section.
CREATE FUNCTION "set_manual_sync_parent_section"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."operationSection" IS NULL THEN
        NEW."operationSection" := NEW.section;
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER "TelegramManualSyncTarget_set_parent_section"
    BEFORE INSERT ON "TelegramManualSyncTarget" FOR EACH ROW
    EXECUTE FUNCTION "set_manual_sync_parent_section"();
