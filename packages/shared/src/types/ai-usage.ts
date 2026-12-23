import type { ResolvedEmoji } from "./resolved-emoji";
import type { AiCategory, AiProvider } from "./ai-configuration";
export const AI_OPERATION_STATUSES = ["RUNNING", "SUCCEEDED", "FAILED", "UNKNOWN", "RECONCILED"] as const;
/** MANUAL: drafts a person ordered for the channel queue. TEST: settings checks and analysis. */
export const AI_POSTING_MODES = ["MANUAL", "AUTOMATIC", "TEST"] as const;
export type AiPostingMode = (typeof AI_POSTING_MODES)[number];
/** Spend breakdown: receipts of a local stand are LOCAL whatever mode they ran in. */
export type AiPostingUsageMode = AiPostingMode | "LOCAL" | "OTHER";
export type AiOperationStatus = (typeof AI_OPERATION_STATUSES)[number];
export type AiPricingStatus = "PRICED" | "UNKNOWN" | "UNPRICED" | "NOT_SENT" | "MANUAL";
export type AiUsageFilter = {
  from?: string; to?: string; category?: AiCategory; model?: string; provider?: AiProvider;
  unresolved?: boolean;
  status?: AiOperationStatus; scope?: "ALL" | "SALES"; workspaceId?: string;
};
export type AiTokenUsage = {
  inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null;
  cacheWriteTokens: number | null; reasoningTokens: number | null; totalTokens: number | null;
};
export type AiOperationView = AiTokenUsage & {
  id: string; operationId: string; workspaceId: string; category: AiCategory; provider: AiProvider;
  model: string; providerModel: string | null; createdAt: string; finishedAt: string | null;
  status: AiOperationStatus; pricingStatus: AiPricingStatus; actualCost: string | null;
  reservedCost: string; currency: "USD"; webSearchCalls?: number | null; durationMs: number | null; audioDurationSeconds?: string | null; errorCategory: string | null;
  pricingVersion: string | null; pricingEffectiveAt: string | null; businessObjectId: string | null;
  aiPostingChannelId: string | null; aiPostingTestRunId: string | null;
  aiPostingAutopilotRunId: string | null; aiPostingPublicationIndex: number | null;
  aiPostingAttempt: number | null; aiPostingMode: AiPostingMode | null;
  aiPostingManagedPostId: string | null;
};
export type AiUsageTotals = {
  requests: number; errors: number; knownCost: string; pricedRequests: number; unpricedRequests: number;
  unknownUsageRequests: number; averageKnownCost: string | null;
  inputTokens: string; outputTokens: string; cachedInputTokens: string; cacheWriteTokens: string;
  reasoningTokens: string; totalTokens: string;
};
export type AiBudgetBalance = {
  scope: "WORKSPACE" | AiCategory; period: "DAY" | "MONTH"; periodStart: string; periodEnd: string;
  limit: string | null; spent: string; reserved: string; remaining: string | null; warning: boolean; exhausted: boolean;
};
type AiPostingUsage = Pick<AiUsageTotals, "requests" | "knownCost" | "unpricedRequests"> & {
  mode: AiPostingUsageMode;
};
export type AiUsageDashboard = {
  workspaceId: string; currency: "USD"; from: string; to: string; asOf: string;
  summary: { today: AiUsageTotals; sevenDays: AiUsageTotals; thirtyDays: AiUsageTotals; month: AiUsageTotals; selected: AiUsageTotals };
  timeline: Array<{ date: string } & AiUsageTotals>;
  /** FINANCE_BOT is the consumer Finance bot's own receipts; it has no workspace category config or budget. */
  byFeature: Array<{ category: AiCategory | "FINANCE_BOT" } & AiUsageTotals>;
  byModel: Array<{ model: string; provider: AiProvider } & AiUsageTotals>;
  byProduct?: Array<{ product: "CHANNELS" | "FINANCE_BOT" | "OTHER"; requests: number; knownCost: string; unpricedRequests: number }>;
  /** "chatgpt" cost is an API-tariff equivalent covered by the subscription, not money charged. */
  byProvider?: Array<{ provider: AiProvider; requests: number; knownCost: string; unpricedRequests: number }>;
  byExecution?: Array<{ source: "LOCAL" | "PRODUCTION"; requests: number; knownCost: string }>;
  /** Includes channel AI usage recorded before channel attribution was available. */
  byPostingMode?: AiPostingUsage[];
  byPostingChannel?: Array<AiPostingUsage & { channelId: string; title: string; iconPresentation?: ResolvedEmoji | null }>;
  budgets: AiBudgetBalance[]; pendingRequests: number; unresolvedRequests: number;
  /** Money held in the selected period for requests whose price the provider never confirmed; not in knownCost. */
  unconfirmed?: { requests: number; reservedCost: string };
};
export type AiOperationsPage = { items: AiOperationView[]; nextCursor: string | null; hasMore: boolean };

/** Operation history only; aggregate cubes retain canonical financial categories. */
export type AiOperationsFilter = AiUsageFilter & { businessScope?: "ALL" | "CANDIDATE_FIRST_OFFER" };
