import { nexeloqIconFallback as nxIcon } from '@telegram-system/shared';
import { Injectable, Logger } from '@nestjs/common';
import { TelegramChannelSourceRole, TelegramSourceType } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import {
  TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  TELEGRAM_SYSTEM_BOT_SOURCE_ID,
  TelegramSourceAccessService,
  type TelegramSourcePermissions,
} from '@api/telegram/shared/imports/telegram-source-access.service';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import {
  removePlacementAccess,
  savePlacementChannels,
} from '@api/telegram/shared/imports/telegram-placement-channels';
import { TelegramSystemBotConfigService } from './telegram-system-bot-config.service';
import { compactSystemBotInlineKeyboard } from './telegram-system-bot-inline-keyboard';
import { formatSystemBotDate } from './telegram-system-bot-menu';
import { storedTelegramIconText } from '@api/telegram/shared/bot/telegram-bot-icon-source';
import { normalizeTelegramChannelId } from '@api/telegram/shared/imports/telegram-post-url';
import { TelegramBotInviteCreatorService } from '../telegram-channels/telegram-bot-invite-creator.service';

type MembershipUpdate = {
  /** Who changed the bot's rights. */
  from?: { id?: number | string };
  chat?: {
    id?: number | string;
    type?: string;
    title?: string;
    username?: string;
  };
  old_chat_member?: {
    status?: string;
    user?: { id?: number | string };
    [key: string]: unknown;
  };
  new_chat_member?: {
    status?: string;
    user?: { id?: number | string };
    [key: string]: unknown;
  };
};

@Injectable()
export class TelegramSystemBotChannelAccessService {
  private readonly logger = new Logger(
    TelegramSystemBotChannelAccessService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: TelegramBotApiClient,
    private readonly config: TelegramSystemBotConfigService,
    private readonly sourceAccess: TelegramSourceAccessService,
    private readonly botInviteCreator: TelegramBotInviteCreatorService,
  ) {}

  async list(chatId: string, workspaceId: string) {
    const channels = await this.prisma.telegramChannel.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        adminLinks: { some: {} },
      },
      orderBy: [{ isActive: 'desc' }, { title: 'asc' }],
      take: 100,
      select: {
        id: true,
        title: true,
        username: true,
        photoUrl: true,
        presentationIcon: { select: { emoji: true } },
        isActive: true,
        currentSubscribersCount: true,
      },
    });
    return this.api.sendMessage(this.config.token!, {
      chat_id: chatId,
      text: channels.length
        ? `${nxIcon('channel')} Own channels: ${channels.length}\nChoose a channel for details.`
        : `${nxIcon('channel')} No own channels in this workspace.`,
      reply_markup: {
        inline_keyboard: compactSystemBotInlineKeyboard(
          channels.map((channel) => ({
            text: `${channel.isActive ? nxIcon('active') : nxIcon('inactive')} ${storedTelegramIconText(channel.presentationIcon?.emoji, nxIcon('channel'))} ${channel.title}`,
            callback_data: `channel:view:${channel.id}`,
          })),
          { columns: 2, limit: 100 },
        ),
      },
    });
  }

  async detail(
    chatId: string,
    workspaceId: string,
    channelId: string,
    timezone: string,
  ) {
    const channel = await this.requireChannel(workspaceId, channelId);
    const text = [
      `${storedTelegramIconText(channel.presentationIcon?.emoji, nxIcon('channel'))} ${channel.title}`,
      channel.username ? `@${channel.username.replace(/^@/, '')}` : null,
      channel.telegramChatId ? `ID: ${channel.telegramChatId}` : null,
      `Status: ${channel.isActive ? 'active' : 'inactive'}`,
      `Access: ${channel.accessMode}`,
      channel.currentSubscribersCount != null
        ? `${nxIcon('users')} ${channel.currentSubscribersCount.toLocaleString()} subscribers`
        : null,
      `${nxIcon('clock')} Last sync: ${formatSystemBotDate(channel.lastPublicSyncedAt, timezone)}`,
    ]
      .filter(Boolean)
      .join('\n');
    const payload = {
      chat_id: chatId,
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: `${nxIcon('bot')} Check bot access`,
              callback_data: `channel:access:${channel.id}`,
            },
            {
              text: `${nxIcon('sync')} Sync`,
              callback_data: `channel:sync:${channel.id}`,
            },
          ],
        ],
      },
    };
    return channel.photoUrl
      ? this.api.sendPhoto(this.config.token!, {
          ...payload,
          photo: channel.photoUrl,
          caption: text,
        })
      : this.api.sendMessage(this.config.token!, { ...payload, text });
  }

  async auditAndSend(chatId: string, workspaceId: string, channelId: string) {
    const channel = await this.requireChannel(workspaceId, channelId);
    const chatReference = this.chatReference(channel);
    const results = await Promise.all(
      this.config.auditCredentials().map(async (credential) => {
        if (!credential.token)
          return {
            environment: credential.environment,
            error: 'not configured',
          };
        try {
          const bot = await this.api.getMe(credential.token);
          const raw = await this.api.getChatMember(
            credential.token,
            chatReference,
            String(bot.id),
          );
          const access = this.sourceAccess.normalizeBotPermissions(raw);
          if (credential.selected) {
            await this.persistAccess(channel, access, raw);
          }
          return {
            environment: credential.environment,
            username: bot.username || credential.username,
            ...access,
          };
        } catch (error) {
          return {
            environment: credential.environment,
            error: sanitizeOperationalError(error, 'access check failed'),
          };
        }
      }),
    );
    return this.api.sendMessage(this.config.token!, {
      chat_id: chatId,
      text: [
        `${nxIcon('bot')} Bot access: ${channel.title}`,
        ...results.map((result) => {
          if ('error' in result)
            return `${result.environment}: ${nxIcon('error')} ${result.error}`;
          return `${result.environment}${result.username ? ` (@${result.username})` : ''}: ${result.role}\n${this.permissionText(result.permissions)}`;
        }),
      ].join('\n\n'),
    });
  }

  async handleMyChatMember(update: MembershipUpdate) {
    const token = this.config.token;
    if (!token || update.chat?.type !== 'channel' || !update.chat.id) return;
    const bot = await this.api.getMe(token);
    if (String(update.new_chat_member?.user?.id) !== String(bot.id)) return;
    const oldAccess = this.sourceAccess.normalizeBotPermissions(
      update.old_chat_member,
    );
    const newAccess = this.sourceAccess.normalizeBotPermissions(
      update.new_chat_member,
    );
    const rawChatId = String(update.chat.id);
    const normalizedChatId = normalizeTelegramChannelId(rawChatId);
    const channels = await this.prisma.telegramChannel.findMany({
      where: {
        archivedAt: null,
        OR: [
          { telegramChatId: rawChatId },
          ...(normalizedChatId && normalizedChatId !== rawChatId
            ? [{ telegramChatId: normalizedChatId }]
            : []),
          ...(update.chat.username
            ? [{ username: update.chat.username.replace(/^@/, '') }]
            : []),
        ],
      },
      select: { id: true, workspaceId: true, title: true },
    });
    for (const channel of channels) {
      if (this.config.environment === 'PRODUCTION') {
        this.botInviteCreator.invalidate(channel.workspaceId, channel.id);
      }
      await this.persistAccess(
        channel,
        newAccess,
        update.new_chat_member || {},
      );
    }
    const newlyAdmin =
      this.isAdmin(newAccess.role) && !this.isAdmin(oldAccess.role);
    if (newlyAdmin)
      for (const channel of channels) {
        await this.notifyWorkspace(channel, newAccess.permissions);
      }
    // Never fails the update: Telegram would deliver it again, and an old event
    // would write over newer rights in our own channels, which publishing uses.
    await this.savePlacementAccess(
      update,
      newAccess,
      channels.map((channel) => channel.workspaceId),
    ).catch((error) =>
      this.logger.warn(
        `Placement channel rights were not saved: ${sanitizeOperationalError(error)}`,
      ),
    );
  }

  /**
   * The bot's rights in a channel that is not ours. It belongs to the workspace
   * of the person who made the bot an administrator, and to every workspace
   * whose own account administers the channel already.
   */
  private async savePlacementAccess(
    update: MembershipUpdate,
    access: {
      role: TelegramChannelSourceRole;
      permissions: TelegramSourcePermissions;
    },
    ownIn: string[],
  ) {
    const telegramChatId = normalizeTelegramChannelId(String(update.chat?.id));
    if (!telegramChatId) return;
    const source = { sourceId: this.sourceId(), sourceType: 'BOT' as const };
    const known = await this.prisma.telegramPlacementChannel.findMany({
      where: { telegramChatId },
      select: { workspaceId: true },
    });
    const workspaces = new Set(known.map((row) => row.workspaceId));
    if (!this.isAdmin(access.role)) {
      for (const workspaceId of workspaces)
        await removePlacementAccess(this.prisma, {
          ...source,
          workspaceId,
          telegramChatId,
        });
      return;
    }
    const person = update.from?.id
      ? await this.prisma.telegramSystemBotConnection.findFirst({
          where: {
            telegramUserId: String(update.from.id),
            enabled: true,
            disconnectedAt: null,
          },
          select: {
            currentWorkspaceId: true,
            user: {
              select: { memberships: { select: { workspaceId: true } } },
            },
          },
        })
      : null;
    const current = person?.user.memberships.find(
      (membership) => membership.workspaceId === person.currentWorkspaceId,
    );
    if (current) workspaces.add(current.workspaceId);
    for (const workspaceId of ownIn) workspaces.delete(workspaceId);
    for (const workspaceId of workspaces)
      await savePlacementChannels(this.prisma, {
        ...source,
        workspaceId,
        complete: false,
        checkedAt: new Date(),
        channels: [
          {
            id: telegramChatId,
            title: update.chat?.title || 'Untitled',
            username: update.chat?.username,
            canManageInviteLinks: access.permissions.canManageInviteLinks,
          },
        ],
      });
  }

  private sourceId() {
    return this.config.environment === 'PRODUCTION'
      ? TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID
      : TELEGRAM_SYSTEM_BOT_SOURCE_ID;
  }

  private async requireChannel(workspaceId: string, channelId: string) {
    return this.prisma.telegramChannel.findFirstOrThrow({
      where: { id: channelId, workspaceId, archivedAt: null },
      select: {
        id: true,
        workspaceId: true,
        title: true,
        username: true,
        telegramChatId: true,
        accessMode: true,
        photoUrl: true,
        presentationIcon: { select: { emoji: true } },
        isActive: true,
        currentSubscribersCount: true,
        lastPublicSyncedAt: true,
      },
    });
  }

  private chatReference(channel: {
    telegramChatId: string | null;
    username: string | null;
  }) {
    if (channel.telegramChatId) return channel.telegramChatId;
    if (channel.username) return `@${channel.username.replace(/^@/, '')}`;
    throw new Error('Channel has no Telegram identifier');
  }

  private persistAccess(
    channel: { id: string; workspaceId: string },
    access: {
      role: TelegramChannelSourceRole;
      permissions: TelegramSourcePermissions;
    },
    raw: Record<string, unknown>,
  ) {
    return this.sourceAccess.upsertAccess({
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      sourceId: this.sourceId(),
      sourceType: TelegramSourceType.BOT,
      role: access.role,
      permissions: access.permissions,
      rawPermissions: raw,
    });
  }

  private isAdmin(role: TelegramChannelSourceRole) {
    return (
      role === TelegramChannelSourceRole.ADMIN ||
      role === TelegramChannelSourceRole.OWNER
    );
  }

  private permissionText(permissions: TelegramSourcePermissions) {
    const values = [
      ['post', permissions.canPostMessages],
      ['edit', permissions.canEditMessages],
      ['delete', permissions.canDeleteMessages],
      ['invite', permissions.canInviteUsers],
      ['invite links', permissions.canManageInviteLinks],
    ];
    return values
      .map(([name, allowed]) => `${allowed ? nxIcon('successful') : nxIcon('failed')} ${name}`)
      .join(' · ');
  }

  private async notifyWorkspace(
    channel: { workspaceId: string; title: string },
    permissions: TelegramSourcePermissions,
  ) {
    const connections = await this.prisma.telegramSystemBotConnection.findMany({
      where: {
        enabled: true,
        disconnectedAt: null,
        user: { memberships: { some: { workspaceId: channel.workspaceId } } },
      },
      select: { telegramChatId: true },
    });
    await Promise.all(
      connections.map((connection) =>
        this.api
          .sendMessage(this.config.token!, {
            chat_id: connection.telegramChatId,
            text: `${nxIcon('successful')} System Bot is now an administrator in ${channel.title}.\n${this.permissionText(permissions)}`,
          })
          .catch((error) =>
            this.logger.warn(
              `Could not notify a System Bot connection: ${sanitizeOperationalError(error)}`,
            ),
          ),
      ),
    );
  }
}
