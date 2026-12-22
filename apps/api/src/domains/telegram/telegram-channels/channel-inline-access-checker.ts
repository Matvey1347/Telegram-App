import { BadRequestException } from '@nestjs/common';
import { TelegramSourceType } from '@prisma/client';
import {
  TelegramBotApiClient,
  TelegramBotApiError,
} from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';

export class ChannelInlineAccessChecker {
  constructor(
    private readonly botApiClient: TelegramBotApiClient,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly botChatId: (channel: {
      username: string | null;
      telegramChatId: string | null;
    }) => string | null,
    private readonly botTokenForSource: (
      workspaceId: string,
      sourceId: string,
    ) => Promise<string>,
  ) {}

  async refreshBotPublishingAccess(
    workspaceId: string,
    channel: {
      id: string;
      title?: string | null;
      username: string | null;
      telegramChatId: string | null;
    },
    token: string | null,
    sourceId: string,
    botLabel: string,
  ) {
    const channelLabel =
      channel.title?.trim() || channel.username || channel.id;
    if (!token) throw new BadRequestException(`${botLabel} is not configured`);
    const bot = await this.botApiClient.getMe(token);
    if (!bot.id) throw new BadRequestException('System bot is unavailable');
    const chatId = this.botChatId(channel);
    if (!chatId)
      throw new BadRequestException('Channel has no Telegram chat id');
    let member: Record<string, unknown>;
    try {
      member = await this.botApiClient.getChatMember(
        token,
        chatId,
        String(bot.id),
      );
    } catch (error) {
      if (error instanceof TelegramBotApiError) {
        throw new BadRequestException(
          `The ${botLabel} is not an administrator of channel “${channelLabel}”. Add it in Telegram and grant permission to post messages, then check again.`,
        );
      }
      throw error;
    }
    const normalized = this.sourceAccessService.normalizeBotPermissions(member);
    if (!normalized.permissions.canPostMessages) {
      throw new BadRequestException(
        `The ${botLabel} cannot post messages in channel “${channelLabel}”. Grant it permission to post messages in Telegram, then check again.`,
      );
    }
    await this.sourceAccessService.upsertAccess({
      workspaceId,
      channelId: channel.id,
      sourceId,
      sourceType: TelegramSourceType.BOT,
      role: normalized.role,
      permissions: normalized.permissions,
      rawPermissions: member,
    });
  }

  async checkBotPublishingAccess(
    workspaceId: string,
    sourceId: string,
    channel: { username: string | null; telegramChatId: string | null },
  ) {
    const chatId = this.botChatId(channel);
    if (!chatId) return false;
    const token = await this.botTokenForSource(workspaceId, sourceId);
    const bot = await this.botApiClient.getMe(token);
    if (!bot.id) return false;
    const member = await this.botApiClient.getChatMember(
      token,
      chatId,
      String(bot.id),
    );
    return this.sourceAccessService.normalizeBotPermissions(member).permissions
      .canPostMessages;
  }
}
