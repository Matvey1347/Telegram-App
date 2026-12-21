import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type AutopilotBatchBudgetPolicy, validAutopilotBatchId } from './ai-autopilot-batch-budget';

function readApprovedBatch(raw: string | undefined) {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null;
    if (!value || typeof value.workspaceId !== 'string' || !value.workspaceId ||
        !validAutopilotBatchId(value.batchId) || !Array.isArray(value.channelIds) ||
        value.channelIds.length !== 3 || new Set(value.channelIds).size !== 3 ||
        !value.channelIds.every((id: unknown) => typeof id === 'string' && id.length > 0) ||
        typeof value.expiresAt !== 'string' || !value.expiresAt.endsWith('Z'))
      return null;
    const expiresAt = Date.parse(value.expiresAt);
    if (!Number.isFinite(expiresAt)) return null;
    return { workspaceId: value.workspaceId, batchId: value.batchId, channelIds: value.channelIds, expiresAt };
  } catch {
    return null;
  }
}

/** Internal AI execution settings. Finance reads the same server key and applies its own subscription policy. */
@Injectable()
export class AiDeploymentConfig {
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly postingAutopilotEnabled: boolean;
  readonly postingCappedBatchEnabled: boolean;
  readonly usageSource: 'PRODUCTION' | 'LOCAL_UNSYNCED';
  private readonly approvedBatch: ReturnType<typeof readApprovedBatch>;
  private readonly apiKey: string | undefined;
  constructor(config: ConfigService) {
    this.enabled = config.get<string>('INTERNAL_AI_ENABLED') === 'true';
    const runtimeEnvironment =
      config.get<string>('NODE_ENV')?.trim().toLowerCase() ?? '';
    const railwayEnvironment =
      config.get<string>('RAILWAY_ENVIRONMENT_NAME')?.trim().toLowerCase() ?? '';
    this.usageSource =
      runtimeEnvironment === 'production' || railwayEnvironment === 'production'
        ? 'PRODUCTION'
        : 'LOCAL_UNSYNCED';
    this.postingAutopilotEnabled =
      this.usageSource === 'PRODUCTION' ||
      config.get<string>('INTERNAL_AI_LOCAL_AUTOPILOT') === 'true';
    this.postingCappedBatchEnabled = config.get<string>('INTERNAL_AI_CAPPED_BATCH_ENABLED') === 'true';
    this.approvedBatch = readApprovedBatch(config.get<string>('INTERNAL_AI_APPROVED_18_DOLLAR_BATCH'));
    this.apiKey =
      config.get<string>('INTERNAL_AI_OPENAI_API_KEY')?.trim() || undefined;
    this.configured = Boolean(this.apiKey);
  }
  cappedBatchApproval(workspaceId: string, batchId: string, channelId: string, now: Date): AutopilotBatchBudgetPolicy | 'DENIED' {
    const approval = this.approvedBatch;
    if (approval?.workspaceId !== workspaceId || approval.batchId !== batchId)
      return 'STANDARD';
    return +now < approval.expiresAt && approval.channelIds.includes(channelId) ? 'APPROVED_18_USD' : 'DENIED';
  }

  key() {
    return this.apiKey;
  }
}
