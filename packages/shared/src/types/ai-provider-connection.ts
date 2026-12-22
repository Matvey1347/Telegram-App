export const AI_API_KEY_KINDS = ["OPENAI_API"] as const;
export type AiApiKeyKind = (typeof AI_API_KEY_KINDS)[number];
/** ERROR: the provider refused the saved key; the server key is used where there is one. */
export type AiConnectionStatus = "NOT_CONNECTED" | "CONNECTED" | "DISABLED" | "ERROR";
export type AiProviderConnectionView = {
  kind: AiApiKeyKind;
  status: AiConnectionStatus;
  /** Masked key ending; the key itself never leaves the server. */
  hint: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  /** Requests still work without this connection, on the server key. */
  serverKeyAvailable: boolean;
};
export type AiProviderConnections = {
  workspaceId: string;
  canManage: boolean;
  connections: AiProviderConnectionView[];
};
