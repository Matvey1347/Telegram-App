export const CRM_CONVERSATION_STATES = [
  "ACTIVE",
  "IGNORED",
  "ARCHIVED",
] as const;
export type CrmConversationState = (typeof CRM_CONVERSATION_STATES)[number];
