export const adHypothesisKeys = {
  all: ["ad-hypotheses"] as const,
  list: (filters: object, displayCurrency?: string) =>
    [...adHypothesisKeys.all, "list", filters, displayCurrency] as const,
  detail: (hypothesisId: string | undefined, displayCurrency?: string) =>
    [...adHypothesisKeys.all, "detail", hypothesisId, displayCurrency] as const,
};

export const adCampaignKeys = {
  root: ["ad-campaigns"] as const,
  list: () => ["ad-campaigns"] as const,
  detail: (campaignId: string, displayCurrency?: string) =>
    ["ad-campaigns", "detail", campaignId, displayCurrency] as const,
  page: (params: Readonly<Record<string, unknown>>) =>
    ["ad-campaigns", "list", params] as const,
  admissionViewAnalytics: (campaignId?: string) =>
    ["ad-campaign-admission-view-analytics", campaignId] as const,
  retention: (campaignId?: string) => ["ad-campaign-retention", campaignId] as const,
  placements: (campaignId: string, ...paging: number[]) =>
    ["ad-campaign-placements", campaignId, ...paging] as const,
  planPlacements: (planId: string, ...paging: number[]) =>
    ["cross-promotion-plan-placements", planId, ...paging] as const,
  inviteLinkWindows: (campaignId?: string) => ["ad-campaign-invite-windows", campaignId] as const,
  inviteLinkHistory: (campaignId?: string) =>
    ["campaign-invite-link-history", campaignId] as const,
};

export const mutualPromotionFolderKeys = {
  all: ["mutual-promotion-folders"] as const,
  inviteOptionsRoot: () =>
    ["mutual-promotion-folders", "invite-options"] as const,
  list: (params?: { page?: number; pageSize?: number; status?: string; displayCurrency?: string }) =>
    ["mutual-promotion-folders", "list", params ?? {}] as const,
  detail: (folderId: string, displayCurrency?: string) =>
    ["mutual-promotion-folders", "detail", folderId, ...(displayCurrency ? [displayCurrency] : [])] as const,
  inviteOptions: (input: {
    folderId?: string;
    channelIds: string[];
    startsAt?: string;
    endsAt: string;
    initial?: boolean;
  }) =>
    [
      ...mutualPromotionFolderKeys.inviteOptionsRoot(),
      input.folderId ?? null,
      input.channelIds,
      input.startsAt ?? null,
      input.endsAt,
      input.initial ?? false,
    ] as const,
};

export const botBillingKeys = {
  workspaceProviders: () => ["bot-billing", "workspace", "providers"] as const,
  root: (botId: string) => ["bot-billing", botId] as const,
  overview: (botId: string, environment = "PRODUCTION") =>
    ["bot-billing", botId, "overview", environment] as const,
  analytics: (botId: string) => ["bot-billing", botId, "analytics"] as const,
  plans: (botId: string) => ["bot-billing", botId, "plans"] as const,
  coupons: (botId: string) => ["bot-billing", botId, "coupons"] as const,
  subscribers: (botId: string, filters: Record<string, unknown>) =>
    ["bot-billing", botId, "subscribers", filters] as const,
  users: (botId: string, filters: Record<string, unknown>) =>
    ["bot-billing", botId, "users", filters] as const,
  providers: (botId: string) => ["bot-billing", botId, "providers"] as const,
  financeAi: (botId: string) => ["bot-billing", botId, "finance-ai"] as const,
  workspaceFinanceAi: () => ["bot-billing", "workspace", "finance-ai"] as const,
};

export const botAdsKeys = {
  placementPromos: (workspaceId: string, botId: string, environment: string) =>
    ["bot-ads", workspaceId, botId, environment, "placement-promos"] as const,
  channels: (workspaceId: string, botId: string, environment: string, kind: string) =>
    ["bot-ads", workspaceId, botId, environment, "channels", kind] as const,
  promos: (workspaceId: string, botId: string, environment: string) =>
    ["bot-ads", workspaceId, botId, environment, "promos"] as const,
  links: (workspaceId: string, botId: string, environment: string) =>
    ["bot-ads", workspaceId, botId, environment, "links"] as const,
};
