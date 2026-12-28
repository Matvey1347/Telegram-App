import { BadRequestException, Injectable } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramBotApiError } from '@api/telegram/shared/bot/telegram-bot-api.types';
import { inviteCreationUnknown } from '@api/telegram/shared/invites/telegram-invite-creation-unknown';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import {
  TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  TelegramSourceAccessService,
} from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramSystemBotConfigService } from '../telegram-system-bot/telegram-system-bot-config.service';

type Channel = {
  id: string;
  telegramChatId: string | null;
  username: string | null;
};
type Options = {
  title: string;
  requestNeeded?: boolean;
  expiresAt?: Date;
  usageLimit?: number;
  monthlyFeeStars?: number;
};

@Injectable()
export class TelegramBotInviteCreatorService {
  private readonly permissionsCache = new Map<
    string,
    { expiresAt: number; canCreate: boolean; unavailableCode?: 'permission' | 'botMissing' | 'checkFailed' }
  >();
  private permissionsGeneration = 0;
  constructor(
    private readonly api: TelegramBotApiClient,
    private readonly config: TelegramSystemBotConfigService,
    private readonly access: TelegramSourceAccessService,
  ) {}

  invalidate(workspaceId: string, channelId: string) {
    this.permissionsGeneration += 1;
    this.permissionsCache.delete(`${workspaceId}:${channelId}`);
  }

  async account(workspaceId: string, channel: Channel) {
    const key = `${workspaceId}:${channel.id}`;
    let cached = this.permissionsCache.get(key);
    if (!cached || cached.expiresAt <= Date.now()) {
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const generation = this.permissionsGeneration;
          const checked = await this.check(workspaceId, channel, generation);
          cached = {
            canCreate: checked.canCreate,
            expiresAt: Date.now() + 30_000,
            unavailableCode: checked.botMissing ? 'botMissing' : 'permission',
          };
          if (generation !== this.permissionsGeneration) continue;
          if (this.permissionsCache.size >= 500) {
            for (const oldest of this.permissionsCache.keys()) {
              this.permissionsCache.delete(oldest);
              break;
            }
          }
          this.permissionsCache.set(key, cached);
          break;
        }
      } catch (error) {
        const missing = error instanceof TelegramBotApiError && error.explicitRejected &&
          (error.errorCode === 400 || error.errorCode === 403) &&
          /chat not found|bot (?:was kicked|is not a member)/i.test(error.message);
        cached = { canCreate: false, expiresAt: 0, unavailableCode: missing ? 'botMissing' : 'checkFailed' };
      }
    }
    cached ??= { canCreate: false, expiresAt: 0 };
    return {
      sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
      displayName: 'Nexeloq',
      avatarUrl: null,
      role: 'ADMIN' as const,
      canCreate: cached.canCreate,
      ...(!cached.canCreate
        ? {
            unavailableCode: cached.unavailableCode ?? 'permission',
            unavailableReason: cached.unavailableCode === 'botMissing'
              ? 'Add Nexeloq as a channel administrator with permission to add users.'
              : cached.unavailableCode === 'checkFailed'
                ? 'Could not check Nexeloq permissions. Try again.'
                : 'Give Nexeloq the Add Users permission in the channel.',
          }
        : {}),
    };
  }

  private async check(
    workspaceId: string,
    channel: Channel,
    generation = this.permissionsGeneration,
  ) {
    const token = this.config.productionToken;
    const id = normalizeTelegramChannelId(channel.telegramChatId);
    const chatId = id
      ? `-100${id}`
      : channel.username
        ? `@${channel.username.replace(/^@/, '')}`
        : null;
    if (!token || !chatId)
      throw new BadRequestException('Nexeloq or the channel is unavailable.');
    const bot = await this.api.getMe(token);
    const raw = await this.api.getChatMember(token, chatId, String(bot.id));
    const normalized = this.access.normalizeBotPermissions(raw);
    if (generation === this.permissionsGeneration)
      await this.access.upsertAccessIfChanged({
        workspaceId,
        channelId: channel.id,
        sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
        sourceType: TelegramSourceType.BOT,
        role: normalized.role,
        permissions: normalized.permissions,
        rawPermissions: raw,
      });
    return {
      token,
      chatId,
      bot,
      botMissing: raw.status === 'left' || raw.status === 'kicked',
      canCreate:
        raw.status === 'creator' ||
        (raw.status === 'administrator' && raw.can_invite_users === true),
    };
  }

  async create(workspaceId: string, channel: Channel, input: Options) {
    if (input.monthlyFeeStars)
      throw new BadRequestException(
        'Paid invite links are unavailable for Nexeloq.',
      );
    if (input.requestNeeded !== false && input.usageLimit) {
      throw new BadRequestException(
        'A link with join requests cannot have a member limit.',
      );
    }
    const { token, chatId, bot, canCreate } = await this.check(
      workspaceId,
      channel,
    );
    this.invalidate(workspaceId, channel.id);
    if (!canCreate) {
      throw new BadRequestException(
        'Give Nexeloq the Add Users permission in the channel.',
      );
    }
    const requestNeeded = input.requestNeeded !== false;
    let link: { invite_link: string };
    try {
      link = await this.api.createChatInviteLink(token, {
        chat_id: chatId,
        name: Array.from(input.title).slice(0, 32).join(''),
        creates_join_request: requestNeeded,
        ...(input.expiresAt
          ? { expire_date: Math.floor(input.expiresAt.getTime() / 1000) }
          : {}),
        ...(!requestNeeded && input.usageLimit
          ? { member_limit: input.usageLimit }
          : {}),
      });
      if (!link?.invite_link) throw inviteCreationUnknown();
    } catch (error) {
      if (error instanceof TelegramBotApiError && error.explicitRejected) {
        throw new BadRequestException(error.message);
      }
      throw inviteCreationUnknown();
    }
    return {
      url: link.invite_link,
      title: input.title,
      telegramCreatorUserId: String(bot.id),
      creatorUsername: bot.username ?? null,
      creatorFirstName: 'Nexeloq',
      creatorLastName: null,
      creatorPhotoUrl: null,
      createdAt: new Date(),
      startDate: null,
      expireDate: input.expiresAt ?? null,
      usageLimit: requestNeeded ? null : (input.usageLimit ?? null),
      usage: 0,
      requested: 0,
      usageObserved: false,
      requestedObserved: false,
      requestNeeded,
      permanent: false,
      revoked: false,
    };
  }
}
