CREATE INDEX CONCURRENTLY "CrmConversationTag_workspace_conversation_tag_idx"
  ON "TelegramCrmConversationTagAssignment" ("workspaceId", "conversationId", "tagId");
