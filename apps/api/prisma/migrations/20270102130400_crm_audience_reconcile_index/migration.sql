CREATE INDEX CONCURRENTLY "TelegramCrmConversation_audience_reconcile_idx"
  ON "TelegramCrmConversation" ("audienceReconcileRetryAt", "id") WHERE "audienceReconcilePending";
