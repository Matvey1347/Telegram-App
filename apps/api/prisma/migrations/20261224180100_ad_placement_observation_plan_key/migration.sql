-- One saved post per exchange plan, channel and message.
CREATE UNIQUE INDEX CONCURRENTLY "AdPlacementObservation_plan_message_key"
  ON "AdPlacementObservation"("workspaceId", "crossPromotionPlanId", "observedChannelTgId", "observedMessageId");
