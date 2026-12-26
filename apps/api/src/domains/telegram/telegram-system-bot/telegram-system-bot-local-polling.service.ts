import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  TelegramBotApiClient,
  TelegramBotApiError,
} from '@api/telegram/shared/bot/telegram-bot-api.client';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { DEV_BOT_ID, localDevBot } from '../../../config/local-dev-bot';
import { TelegramSystemBotConfigService } from './telegram-system-bot-config.service';
import type { TelegramSystemBotUpdate } from './telegram-system-bot-handler.service';
import { TelegramSystemBotRuntimeService } from './telegram-system-bot-runtime.service';

/** Shorter than the 15 s deadline of the Bot API client. */
const LONG_POLL_SECONDS = 10;
const RETRY_MS = 15_000;

type DevBot = NonNullable<ReturnType<typeof localDevBot>>;

/**
 * Reads the dev bot's messages on the owner's local stand, which Telegram cannot reach with a webhook.
 * It never removes a webhook: while one is set, the messages go there and this process says it does not listen.
 * Only the owner's private messages are handled; the bot stays silent for everybody else.
 */
@Injectable()
export class TelegramSystemBotLocalPollingService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    TelegramSystemBotLocalPollingService.name,
  );
  private readonly stop = new AbortController();
  private offset: number | undefined;
  private lastProblem = '';

  constructor(
    private readonly config: TelegramSystemBotConfigService,
    private readonly api: TelegramBotApiClient,
    private readonly runtime: TelegramSystemBotRuntimeService,
  ) {}

  onModuleInit() {
    const bot = localDevBot();
    if (bot?.reads && bot.token === this.config.token) void this.run(bot);
  }

  onModuleDestroy() {
    this.runtime.polling = false;
    this.stop.abort();
  }

  private async run(bot: DevBot) {
    while (!this.stop.signal.aborted) {
      try {
        await this.listen(bot);
      } catch (error) {
        this.runtime.polling = false;
        if (this.stop.signal.aborted) return;
        if (error instanceof TelegramBotApiError && error.errorCode === 409) {
          // Trying again would take the messages back from the other reader, and so on in turns.
          this.report(
            'another server reads this bot; stop that one and restart this stand',
          );
          return;
        }
        this.report(sanitizeOperationalError(error));
      }
      await this.pause();
    }
  }

  /** Returns when a webhook takes the messages; throws when Telegram or the database does not answer. */
  private async listen(bot: DevBot) {
    const expected = this.config.username?.replace(/^@/, '').toLowerCase();
    const me = await this.api.getMe(bot.token);
    if (
      String(me.id) !== DEV_BOT_ID ||
      !expected ||
      me.username?.toLowerCase() !== expected
    ) {
      this.report('the token belongs to another bot than the configured one');
      return;
    }
    const info = await this.api.getWebhookInfo(bot.token);
    if (typeof info?.url === 'string' && info.url) {
      this.report('a webhook is set, so the messages go to another server');
      return;
    }
    while (!this.stop.signal.aborted) {
      const updates = await this.api.getUpdates<TelegramSystemBotUpdate>(
        bot.token,
        {
          // The first read answers at once and proves that this process is the reader.
          timeout: this.runtime.polling ? LONG_POLL_SECONDS : 0,
          ...(this.offset === undefined ? {} : { offset: this.offset }),
        },
        this.stop.signal,
      );
      if (this.stop.signal.aborted) return;
      this.runtime.polling = true;
      this.lastProblem = '';
      for (const update of updates) {
        // A failure is thrown before the message is confirmed, so Telegram gives it again;
        // the update log ends the attempts for a message the handler can never take.
        if (this.fromOwner(update, bot))
          await this.runtime.processUpdate(update);
        this.offset = Number(update.update_id) + 1;
      }
    }
  }

  private fromOwner(update: TelegramSystemBotUpdate, bot: DevBot) {
    const sender = update.message?.from ?? update.callback_query?.from;
    const chat = update.message?.chat ?? update.callback_query?.message?.chat;
    return (
      !update.my_chat_member &&
      chat?.type === 'private' &&
      bot.owns(sender?.id) &&
      String(chat.id) === String(sender?.id)
    );
  }

  private report(problem: string) {
    if (problem === this.lastProblem) return;
    this.lastProblem = problem;
    this.logger.warn(`Dev bot does not listen: ${problem}`);
  }

  private pause() {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.stop.signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, RETRY_MS);
      timer.unref();
      this.stop.signal.addEventListener('abort', done);
    });
  }
}
