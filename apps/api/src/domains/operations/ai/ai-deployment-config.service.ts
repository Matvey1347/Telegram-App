import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Internal AI execution settings. Finance reads the same server key and applies its own subscription policy. */
@Injectable()
export class AiDeploymentConfig {
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly postingAutopilotEnabled: boolean;
  readonly postingCappedBatchEnabled: boolean;
  readonly usageSource: 'PRODUCTION' | 'LOCAL_UNSYNCED';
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
    this.apiKey =
      config.get<string>('INTERNAL_AI_OPENAI_API_KEY')?.trim() || undefined;
    this.configured = Boolean(this.apiKey);
  }
  key() {
    return this.apiKey;
  }
}
