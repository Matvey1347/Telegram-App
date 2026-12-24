import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { codexHost } from './codex-cli';

/** Internal AI execution settings. Finance reads the same server key and applies its own subscription policy. */
@Injectable()
export class AiDeploymentConfig {
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly postingAutopilotEnabled: boolean;
  readonly usageSource: 'PRODUCTION' | 'LOCAL_UNSYNCED';
  private readonly apiKey: string | undefined;
  constructor(private readonly config: ConfigService) {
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
    this.apiKey =
      config.get<string>('INTERNAL_AI_OPENAI_API_KEY')?.trim() || undefined;
    this.configured = Boolean(this.apiKey);
    codexHost.localHome =
      config.get<string>('DATABASE_ENV') === 'local' &&
      this.usageSource !== 'PRODUCTION' &&
      process.getuid?.() !== 0
        ? config.get<string>('CODEX_LOCAL_HOME') || null
        : null;
  }
  /** Codex runs share the developer's user on this process. */
  get codexShared() {
    return codexHost.localHome !== null;
  }
  key() {
    return this.apiKey;
  }
  /** Where the Codex CLI is; the image installs it on PATH. */
  codexCli() {
    return {
      binary: this.config.get<string>('CODEX_CLI_PATH') || 'codex',
      searchPath: this.config.get<string>('PATH') ?? '',
    };
  }
}
