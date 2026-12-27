import {
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { telegramTransportDisabled } from '../../../config/deployment-config';
import { TelegramSystemBotConfigService } from './telegram-system-bot-config.service';
import {
  TelegramSystemBotHandlerService,
  type TelegramSystemBotUpdate,
} from './telegram-system-bot-handler.service';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { SYSTEM_BOT_COMMANDS } from './telegram-system-bot-menu';
import { productionSystemBotId } from '../../../config/telegram-system-bot-id';
import { TelegramSystemBotInviteEventsService } from './telegram-system-bot-invite-events.service';

const SYSTEM_BOT_UPDATE_RECLAIM_AFTER_MS = 5 * 60_000;
const MAX_SYSTEM_BOT_UPDATE_ATTEMPTS = 3;
const PRODUCTION_API_HOST = 'api.nexeloq.com';
const SYSTEM_BOT_ALLOWED_UPDATES = [
  'message', 'callback_query', 'my_chat_member', 'chat_member', 'chat_join_request',
] as const;
const SYSTEM_BOT_COMMAND_LOCALES = ['en', 'ru', 'uk', 'pl'] as const;
const SYSTEM_BOT_PRIVATE_CHAT_SCOPE = {
  type: 'all_private_chats',
} as const;

type SystemBotUpdateResult = {
  status: 'SKIPPED' | 'DUPLICATE' | 'PROCESSED';
};

type ClaimedSystemBotUpdateResult = {
  status: 'DUPLICATE' | 'PROCESSED';
};

@Injectable()
export class TelegramSystemBotRuntimeService implements OnModuleInit {
  // A static registry covers every Nest service instance in this Node process
  // without adding a timer or database heartbeat for active handlers.
  private static readonly inFlightUpdates = new Map<
    string,
    Promise<ClaimedSystemBotUpdateResult>
  >();

  private readonly logger = new Logger(TelegramSystemBotRuntimeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: TelegramSystemBotConfigService,
    private readonly api: TelegramBotApiClient,
    private readonly handler: TelegramSystemBotHandlerService,
    @Optional() private readonly inviteEvents?: TelegramSystemBotInviteEventsService,
  ) {}

  /** Set by the local long polling after each successful read, cleared when it stops. */
  polling = false;
  private webhookReady = false;
  private webhookTypesPending = false;

  async onModuleInit() {
    if (telegramTransportDisabled()) {
      this.logger.log(
        'Telegram System Bot runtime is skipped: the Telegram transport is closed in this process.',
      );
      return;
    }
    const target = this.webhookTarget();
    if (!target) return;
    await this.configureMenu(target.token);
    await this.connectWebhook(target);
  }

  /** False only when a message sent to the bot surely does not reach this process. A setup that failed is tried again. */
  async receivesUpdates() {
    if (telegramTransportDisabled()) return this.polling;
    if (this.webhookReady) return true;
    const target = this.webhookTarget();
    return target ? this.connectWebhook(target) : false;
  }

  private webhookTarget() {
    const environment = this.config.environment;
    if (!environment) {
      this.logger.log(
        'Telegram System Bot is disabled: TELEGRAM_SYSTEM_BOT_ENVIRONMENT must explicitly select LOCAL or PRODUCTION.',
      );
      return null;
    }
    const token = this.config.token;
    const url = this.config.webhookUrl;
    const secret = this.config.expectedWebhookSecret();
    if (!token || !url || !secret) {
      this.logger.log(
        `Telegram System Bot ${environment} runtime is disabled: token, webhook URL, or webhook secret is not configured.`,
      );
      return null;
    }
    if (
      environment === 'LOCAL' &&
      new URL(url).hostname.replace(/\.+$/, '') === PRODUCTION_API_HOST
    ) {
      // Production answers for its own bot only, so every message to the dev bot would be lost there.
      this.logger.warn(
        `Telegram System Bot LOCAL webhook is not registered: API_PUBLIC_URL points at ${PRODUCTION_API_HOST}.`,
      );
      return null;
    }
    return { token, url, secret };
  }

  private async connectWebhook({
    token,
    url,
    secret,
  }: {
    token: string;
    url: string;
    secret: string;
  }) {
    let webhookInfo: Record<string, unknown> | null;
    try {
      webhookInfo = await this.api.getWebhookInfo(token);
    } catch (error) {
      this.logger.warn(
        `Telegram System Bot webhook could not be read: ${sanitizeOperationalError(error)}`,
      );
      // Unknown is not a refusal: the webhook is most likely set and works.
      return true;
    }
    const urlMatches = this.webhookUrl(webhookInfo) === url;
    try {
      const currentUpdates = webhookInfo?.allowed_updates;
      const updatesMatch = Array.isArray(currentUpdates) &&
        currentUpdates.length === SYSTEM_BOT_ALLOWED_UPDATES.length &&
        SYSTEM_BOT_ALLOWED_UPDATES.every((type) => currentUpdates.includes(type));
      this.webhookTypesPending = urlMatches && !updatesMatch;
      this.webhookReady =
        (urlMatches && updatesMatch) ||
        (await this.api.setWebhook(token, url, secret, SYSTEM_BOT_ALLOWED_UPDATES));
      if (this.webhookReady) this.webhookTypesPending = false;
    } catch (error) {
      this.logger.error(
        `Telegram System Bot webhook setup failed: ${sanitizeOperationalError(error)}`,
      );
    }
    return this.webhookReady || urlMatches;
  }

  private async configureMenu(token: string) {
    try {
      const commands = [...SYSTEM_BOT_COMMANDS];
      await Promise.all([
        this.api.setMyCommands(token, commands),
        this.api.setMyCommands(
          token,
          commands,
          undefined,
          SYSTEM_BOT_PRIVATE_CHAT_SCOPE,
        ),
        ...SYSTEM_BOT_COMMAND_LOCALES.flatMap((locale) => [
          this.api.setMyCommands(token, commands, locale),
          this.api.setMyCommands(
            token,
            commands,
            locale,
            SYSTEM_BOT_PRIVATE_CHAT_SCOPE,
          ),
        ]),
      ]);
      await this.api.setChatMenuButton(token, { type: 'commands' });
    } catch (error) {
      this.logger.warn(
        `Telegram System Bot command setup failed: ${sanitizeOperationalError(error)}`,
      );
    }
  }

  async handleWebhook(
    secret: string | undefined,
    update: TelegramSystemBotUpdate,
  ) {
    if (!this.config.configured) return { status: 'DISABLED' };
    if (!this.config.validatesWebhookSecret(secret))
      return { status: 'UNAUTHORIZED' };
    if (!this.webhookTypesPending) this.webhookReady = true;
    return this.processUpdate(update);
  }

  processUpdate(
    update: TelegramSystemBotUpdate,
  ): Promise<SystemBotUpdateResult> {
    if (update.update_id === undefined || update.update_id === null)
      return Promise.resolve({ status: 'SKIPPED' });
    if (update.my_chat_member) this.inviteEvents?.invalidate();
    if (update.chat_member || update.chat_join_request) {
      const botId = productionSystemBotId();
      if (this.config.environment !== 'PRODUCTION' || !botId || !this.inviteEvents)
        return Promise.resolve({ status: 'SKIPPED' });
      return this.inviteEvents.handle(update, botId).then((processed) => ({ status: processed ? 'PROCESSED' : 'SKIPPED' }));
    }
    const updateId = String(update.update_id);
    const environment = this.config.environment!;
    const inFlightKey = `${environment}\u0000${updateId}`;
    if (TelegramSystemBotRuntimeService.inFlightUpdates.has(inFlightKey)) {
      return Promise.reject(
        new ServiceUnavailableException('System bot update in progress'),
      );
    }

    const execution = this.processClaimedUpdate(update, environment, updateId);
    TelegramSystemBotRuntimeService.inFlightUpdates.set(inFlightKey, execution);
    return execution.finally(() => {
      if (update.my_chat_member) this.inviteEvents?.invalidate();
      if (
        TelegramSystemBotRuntimeService.inFlightUpdates.get(inFlightKey) ===
        execution
      ) {
        TelegramSystemBotRuntimeService.inFlightUpdates.delete(inFlightKey);
      }
    });
  }

  private async processClaimedUpdate(
    update: TelegramSystemBotUpdate,
    environment: NonNullable<TelegramSystemBotConfigService['environment']>,
    updateId: string,
  ): Promise<ClaimedSystemBotUpdateResult> {
    const updateType = update.message
      ? 'message'
      : update.callback_query
        ? 'callback_query'
        : update.my_chat_member
          ? 'my_chat_member'
          : 'other';
    let logId: string;
    let attemptStartedAt = new Date(Date.now());
    try {
      const log = await this.prisma.telegramSystemBotUpdateLog.create({
        data: {
          environment,
          updateId,
          updateType,
          updatedAt: attemptStartedAt,
        },
      });
      logId = log.id;
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        const existing =
          await this.prisma.telegramSystemBotUpdateLog.findUnique({
            where: {
              environment_updateId: {
                environment,
                updateId,
              },
            },
            select: { id: true, status: true, updatedAt: true, attempts: true },
          });
        if (!existing) throw error;
        const retryingFailed = existing.status === 'FAILED';
        if (existing.status !== 'PROCESSING' && !retryingFailed)
          return { status: 'DUPLICATE' };
        if (
          retryingFailed &&
          existing.attempts >= MAX_SYSTEM_BOT_UPDATE_ATTEMPTS
        )
          return { status: 'DUPLICATE' };
        const reclaimStartedAt = new Date(Date.now());
        if (
          !retryingFailed &&
          existing.updatedAt.getTime() >=
            reclaimStartedAt.getTime() - SYSTEM_BOT_UPDATE_RECLAIM_AFTER_MS
        ) {
          // The first delivery is still running: 5xx makes Telegram redeliver.
          throw new ServiceUnavailableException(
            'System bot update in progress',
          );
        }
        attemptStartedAt = reclaimStartedAt;
        // `updatedAt` is the attempt generation: reclaim and both terminal
        // writes must still own the exact generation they observed or created.
        const reclaimed =
          await this.prisma.telegramSystemBotUpdateLog.updateMany({
            where: {
              id: existing.id,
              status: existing.status,
              updatedAt: existing.updatedAt,
              ...(retryingFailed
                ? { attempts: { lt: MAX_SYSTEM_BOT_UPDATE_ATTEMPTS } }
                : {}),
            },
            data: {
              processedAt: null,
              error: null,
              updatedAt: attemptStartedAt,
              ...(retryingFailed
                ? { status: 'PROCESSING', attempts: { increment: 1 } }
                : {}),
            },
          });
        if (reclaimed.count !== 1) {
          // Another worker owns the new attempt: redeliver later.
          throw new ServiceUnavailableException(
            'System bot update in progress',
          );
        }
        logId = existing.id;
      } else {
        throw error;
      }
    }
    try {
      await this.handler.handle(update);
    } catch (error) {
      await this.prisma.telegramSystemBotUpdateLog.updateMany({
        where: {
          id: logId,
          status: 'PROCESSING',
          updatedAt: attemptStartedAt,
        },
        data: {
          status: 'FAILED',
          error: sanitizeOperationalError(error, 'System bot handler failed'),
        },
      });
      throw error;
    }
    const finalized = await this.prisma.telegramSystemBotUpdateLog.updateMany({
      where: {
        id: logId,
        status: 'PROCESSING',
        updatedAt: attemptStartedAt,
      },
      data: { status: 'PROCESSED', processedAt: new Date() },
    });
    return {
      status: finalized.count === 1 ? 'PROCESSED' : 'DUPLICATE',
    };
  }

  private isUniqueViolation(error: unknown) {
    return Boolean(
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002',
    );
  }

  private webhookUrl(info: Record<string, unknown> | null) {
    const url = info?.url;
    return typeof url === 'string' ? url : null;
  }
}
