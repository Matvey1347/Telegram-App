import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { telegramSystemBotLocalPolling } from '../../../config/deployment-config';
import { TelegramSystemBotConfigService } from './telegram-system-bot-config.service';
import type { TelegramSystemBotUpdate } from './telegram-system-bot-handler.service';
import { TelegramSystemBotRuntimeService } from './telegram-system-bot-runtime.service';

/** Shorter than the 15 s deadline of the Bot API client. */
const LONG_POLL_SECONDS = 10;
const RETRY_MS = 15_000;

/**
 * Reads the dev bot's messages on the owner's local stand, which Telegram cannot reach with a webhook.
 * It never removes a webhook: while one is set, the messages go there and this process says it does not listen.
 */
@Injectable()
export class TelegramSystemBotLocalPollingService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    TelegramSystemBotLocalPollingService.name,
  );
  private stopped = false;
  private offset: number | undefined;
  private wake: (() => void) | null = null;
  private lastProblem = '';

  constructor(
    private readonly config: TelegramSystemBotConfigService,
    private readonly api: TelegramBotApiClient,
    private readonly runtime: TelegramSystemBotRuntimeService,
  ) {}

  onModuleInit() {
    const { environment, token } = this.config;
    if (!telegramSystemBotLocalPolling() || environment !== 'LOCAL' || !token)
      return;
    void this.run(token);
  }

  onModuleDestroy() {
    this.stopped = true;
    this.runtime.polling = false;
    this.wake?.();
  }

  private async run(token: string) {
    while (!this.stopped) {
      try {
        await this.listen(token);
      } catch (error) {
        this.report(sanitizeOperationalError(error));
      }
      this.runtime.polling = false;
      if (!this.stopped) await this.pause();
    }
  }

  private async listen(token: string) {
    const info = await this.api.getWebhookInfo(token);
    if (typeof info?.url === 'string' && info.url) {
      this.report('a webhook is set, so the messages go to another server');
      return;
    }
    while (!this.stopped) {
      this.runtime.polling = true;
      const updates = await this.api.getUpdates<TelegramSystemBotUpdate>(
        token,
        {
          timeout: LONG_POLL_SECONDS,
          ...(this.offset === undefined ? {} : { offset: this.offset }),
        },
      );
      this.lastProblem = '';
      for (const update of updates) {
        if (this.stopped) return;
        await this.runtime.processUpdate(update).catch((error: unknown) => {
          this.logger.warn(
            `Dev bot message was not handled: ${sanitizeOperationalError(error)}`,
          );
        });
        this.offset = Number(update.update_id) + 1;
      }
    }
  }

  private report(problem: string) {
    if (problem === this.lastProblem) return;
    this.lastProblem = problem;
    this.logger.warn(`Dev bot does not listen: ${problem}`);
  }

  private pause() {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, RETRY_MS);
      timer.unref();
      this.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}
