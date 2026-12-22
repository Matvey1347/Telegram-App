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
/** The workspace's ChatGPT subscription for posting. ERROR: the login no longer works. */
export type AiSubscriptionView = {
  status: AiConnectionStatus;
  /** Masked account name and plan. */
  hint: string | null;
  lastCheckedAt: string | null;
  /** Set while OpenAI reports the plan's usage limit. */
  limitedUntil: string | null;
  useForText: boolean;
  useForImages: boolean;
  /** What a request does when the subscription cannot do it: use the API key, or stop. */
  fallbackToApi: boolean;
};
export type AiSubscriptionSettings = Partial<
  Pick<AiSubscriptionView, "useForText" | "useForImages" | "fallbackToApi"> & { enabled: boolean }
>;
export type AiSubscriptionLogin = {
  status: "NONE" | "WAITING" | "CONNECTED" | "FAILED" | "EXPIRED";
  /** OpenAI page and one-time code, only while waiting. */
  url: string | null;
  code: string | null;
  expiresAt: string | null;
};
export type AiProviderConnections = {
  workspaceId: string;
  canManage: boolean;
  connections: AiProviderConnectionView[];
  subscription: AiSubscriptionView;
};
