-- New history admissions use distinct active states invisible to the old worker.
-- Legacy records remain intact and are handled by explicit recovery.
ALTER TABLE "TelegramLeadHistoryJob" ADD COLUMN "bindingKey" VARCHAR(64);

ALTER TABLE "TelegramLeadHistoryJob"
  ADD CONSTRAINT "TelegramLeadHistoryJob_binding_protocol_check"
  CHECK (
    ("bindingKey" IS NULL AND status NOT IN ('RUNNING_FENCED', 'PAUSING_FENCED'))
    OR
    ("bindingKey" IS NOT NULL AND "bindingKey" ~ '^[0-9a-f]{64}$'
      AND status IN ('RUNNING_FENCED', 'PAUSING_FENCED', 'PAUSED', 'FAILED', 'COMPLETED'))
  );
