import type { AiOperation, Prisma } from '@prisma/client';
import type { AiOperationView } from '@telegram-system/shared';

export const aiOperationPresentationSelect = {
  id: true,
  operationId: true,
  workspaceId: true,
  category: true,
  provider: true,
  model: true,
  providerModel: true,
  createdAt: true,
  finishedAt: true,
  status: true,
  deadlineAt: true,
  pricingStatus: true,
  actualCost: true,
  reservedCost: true,
  inputTokens: true,
  outputTokens: true,
  cachedInputTokens: true,
  cacheWriteTokens: true,
  reasoningTokens: true,
  totalTokens: true,
  webSearchCalls: true,
  durationMs: true,
  audioDurationSeconds: true,
  errorCategory: true,
  pricingVersion: true,
  pricingEffectiveAt: true,
  businessObjectId: true,
  aiPostingChannelId: true,
  aiPostingTestRunId: true,
  aiPostingAutopilotRunId: true,
  aiPostingPublicationIndex: true,
  aiPostingAttempt: true,
  aiPostingMode: true,
  aiPostingManagedPostId: true,
} satisfies Prisma.AiOperationSelect;
export type AiOperationPresentationRow = Pick<
  AiOperation,
  keyof typeof aiOperationPresentationSelect
>;

/** Public ledger projection. Prompts, actor identifiers and provider metadata stay private. */
export function mapAiOperationView(
  row: AiOperationPresentationRow,
  now = new Date(),
): AiOperationView {
  return {
    id: row.id,
    operationId: row.operationId,
    workspaceId: row.workspaceId,
    category: row.category as AiOperationView['category'],
    provider: row.provider as AiOperationView['provider'],
    model: row.model,
    providerModel: row.providerModel,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    status:
      row.status === 'RUNNING' && row.deadlineAt <= now
        ? 'UNKNOWN'
        : (row.status as AiOperationView['status']),
    pricingStatus: row.pricingStatus as AiOperationView['pricingStatus'],
    actualCost: row.actualCost?.toFixed(12) ?? null,
    reservedCost: row.reservedCost.toFixed(12),
    currency: 'USD',
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cachedInputTokens: row.cachedInputTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    reasoningTokens: row.reasoningTokens,
    totalTokens: row.totalTokens,
    webSearchCalls: row.webSearchCalls ?? null,
    durationMs: row.durationMs,
    audioDurationSeconds: row.audioDurationSeconds?.toString() ?? null,
    errorCategory: row.errorCategory,
    pricingVersion: row.pricingVersion,
    pricingEffectiveAt: row.pricingEffectiveAt?.toISOString() ?? null,
    businessObjectId: row.businessObjectId,
    aiPostingChannelId: row.aiPostingChannelId,
    aiPostingTestRunId: row.aiPostingTestRunId,
    aiPostingAutopilotRunId: row.aiPostingAutopilotRunId,
    aiPostingPublicationIndex: row.aiPostingPublicationIndex,
    aiPostingAttempt: row.aiPostingAttempt,
    aiPostingMode:
      row.aiPostingMode === 'TEST' || row.aiPostingMode === 'AUTOMATIC'
        ? row.aiPostingMode
        : null,
    aiPostingManagedPostId: row.aiPostingManagedPostId,
  };
}
