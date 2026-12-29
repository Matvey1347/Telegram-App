import { invalidateSystemBotAccess } from '../invites/telegram-system-bot-access-generation';
import { Injectable } from '@nestjs/common';
import { analyticsSourcesReadModel } from './telegram-analytics-sources.read-model';
import {
  normalizeBotPermissions,
  normalizeMtprotoPermissions,
} from './telegram-source-permissions';
import { publicationSourceSelectionReadModel } from './telegram-publication-source-selection.read-model';
import {
  telegramAccountDisplayName,
  telegramBotDisplayName,
} from './telegram-source-display-name';
import {
  Prisma,
  TelegramChannelDataType,
  TelegramChannelSourceRole,
  TelegramDataSourceStatus,
  TelegramSourceType,
  TelegramUserAccountStatus,
} from '@prisma/client';
import { PrismaService } from '@api/prisma/prisma.service';
import type { TelegramPublishingCapabilities } from '@telegram-system/shared';

import {
  BOT_API_CAPTION_LIMIT,
  BOT_API_MESSAGE_LIMIT,
  TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  TELEGRAM_SYSTEM_BOT_SOURCE_ID,
  builtInSystemBotDisplayName,
  isBuiltInSystemBotSource,
  type AccessInput,
  type AttributionInput,
  type TelegramSourcePermissions,
} from './telegram-source-access.types';
export {
  TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  TELEGRAM_SYSTEM_BOT_SOURCE_ID,
  type TelegramSourcePermissions,
};

@Injectable()
export class TelegramSourceAccessService {
  constructor(private readonly prisma: PrismaService) {}

  emptyPermissions(): TelegramSourcePermissions {
    return {
      canPostMessages: false,
      canEditMessages: false,
      canDeleteMessages: false,
      canInviteUsers: false,
      canManageInviteLinks: false,
      canViewStats: false,
    };
  }

  normalizeMtprotoPermissions(raw: Record<string, unknown> | null | undefined) {
    return normalizeMtprotoPermissions(raw);
  }

  normalizeBotPermissions(raw: Record<string, unknown> | null | undefined) {
    return normalizeBotPermissions(raw);
  }

  canBeUsedForAnalytics(
    permissions: TelegramSourcePermissions,
    role: TelegramChannelSourceRole,
  ) {
    return (
      role === TelegramChannelSourceRole.OWNER ||
      role === TelegramChannelSourceRole.ADMIN ||
      permissions.canPostMessages ||
      permissions.canEditMessages ||
      permissions.canDeleteMessages ||
      permissions.canManageInviteLinks ||
      permissions.canViewStats
    );
  }

  async upsertAccess(
    input: AccessInput,
    tx: Pick<PrismaService, 'telegramChannelSourceAccess'> = this.prisma,
    checkedAt = new Date(),
  ) {
    const saved = await tx.telegramChannelSourceAccess.upsert({
      where: {
        channelId_sourceId_sourceType: {
          channelId: input.channelId,
          sourceId: input.sourceId,
          sourceType: input.sourceType,
        },
      },
      create: {
        workspaceId: input.workspaceId,
        channelId: input.channelId,
        sourceId: input.sourceId,
        sourceType: input.sourceType,
        role: input.role,
        ...input.permissions,
        rawPermissions: input.rawPermissions as Prisma.InputJsonValue,
        lastCheckedAt: checkedAt,
      },
      update: {
        role: input.role,
        ...input.permissions,
        rawPermissions: input.rawPermissions as Prisma.InputJsonValue,
        lastCheckedAt: checkedAt,
      },
    });
    if (input.sourceId === TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID) invalidateSystemBotAccess();
    return saved;
  }

  async upsertAccessIfChanged(input: AccessInput, checkedAt = new Date()) {
    const previous = await this.prisma.telegramChannelSourceAccess.findUnique({
      where: {
        channelId_sourceId_sourceType: {
          channelId: input.channelId,
          sourceId: input.sourceId,
          sourceType: input.sourceType,
        },
      },
      select: {
        role: true,
        canPostMessages: true,
        canEditMessages: true,
        canDeleteMessages: true,
        canInviteUsers: true,
        canManageInviteLinks: true,
        canViewStats: true,
        lastCheckedAt: true,
      },
    });
    const unchanged =
      previous?.role === input.role &&
      (Object.keys(input.permissions) as Array<keyof TelegramSourcePermissions>).every(
        (key) => previous[key] === input.permissions[key],
      );
    // Publishing prechecks use lastCheckedAt; refresh it at most every 30 minutes.
    if (
      unchanged &&
      previous?.lastCheckedAt &&
      checkedAt.getTime() - previous.lastCheckedAt.getTime() < 30 * 60_000
    )
      return;
    await this.upsertAccess(input, this.prisma, checkedAt);
  }

  async recordDataSource(input: AttributionInput) {
    // This is a current source-status signal, not an unbounded success log.
    // Keep an audit row only when the observable status changes; errors are
    // always retained because they are operationally meaningful.
    const status = input.status || TelegramDataSourceStatus.SUCCESS;
    const metadata = input.metadata as Prisma.InputJsonValue;
    const previous = await this.prisma.telegramChannelDataSource.findFirst({
      where: {
        workspaceId: input.workspaceId,
        channelId: input.channelId,
        sourceId: input.sourceId,
        sourceType: input.sourceType,
        dataType: input.dataType,
      },
      orderBy: { syncedAt: 'desc' },
      select: { status: true, errorMessage: true, metadata: true },
    });
    const unchangedSuccess =
      status === TelegramDataSourceStatus.SUCCESS &&
      previous?.status === TelegramDataSourceStatus.SUCCESS &&
      previous.errorMessage == null &&
      JSON.stringify(previous.metadata ?? null) ===
        JSON.stringify(metadata ?? null);
    if (unchangedSuccess) return previous;
    return this.prisma.telegramChannelDataSource.create({
      data: {
        workspaceId: input.workspaceId,
        channelId: input.channelId,
        sourceId: input.sourceId,
        sourceType: input.sourceType,
        dataType: input.dataType,
        status,
        sourceDisplayName: input.sourceDisplayName || null,
        errorMessage: input.errorMessage || null,
        metadata,
        syncedAt: new Date(),
      },
    });
  }

  async channelsForSource(
    workspaceId: string,
    sourceId: string,
    sourceType: TelegramSourceType,
  ) {
    const rows = await this.prisma.telegramChannelSourceAccess.findMany({
      where: { workspaceId, sourceId, sourceType },
      include: { channel: true },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((row) => ({
      channelId: row.channelId,
      telegramChannelId: row.channel.telegramChatId,
      title: row.channel.title,
      username: row.channel.username,
      avatarUrl: row.channel.photoUrl,
      currentSubscribersCount: row.channel.currentSubscribersCount,
      sourceType: row.sourceType,
      role: row.role,
      permissions: this.permissionsFromRow(row),
      rawPermissions: row.rawPermissions,
      lastCheckedAt: row.lastCheckedAt,
      canBeUsedForAnalytics: this.canBeUsedForAnalytics(
        this.permissionsFromRow(row),
        row.role,
      ),
    }));
  }

  async sourcesForChannel(workspaceId: string, channelId: string) {
    const rows = await this.prisma.telegramChannelSourceAccess.findMany({
      where: { workspaceId, channelId },
      orderBy: [{ role: 'asc' }, { updatedAt: 'desc' }],
    });
    const [bots, accounts] = await Promise.all([
      this.prisma.telegramBotIntegration.findMany({
        where: {
          workspaceId,
          isActive: true,
          id: {
            in: rows
              .filter((row) => row.sourceType === TelegramSourceType.BOT)
              .map((row) => row.sourceId),
          },
        },
        include: {
          runtimeInstances: {
            orderBy: { environment: 'desc' },
            take: 1,
          },
        },
      }),
      this.prisma.telegramUserAccountIntegration.findMany({
        where: {
          workspaceId,
          isActive: true,
          status: TelegramUserAccountStatus.connected,
          sessionEncrypted: { not: null },
          sessionIv: { not: null },
          sessionAuthTag: { not: null },
          id: {
            in: rows
              .filter((row) => row.sourceType === TelegramSourceType.MTPROTO)
              .map((row) => row.sourceId),
          },
        },
      }),
    ]);
    const botById = new Map(bots.map((bot) => [bot.id, bot]));
    const accountById = new Map(
      accounts.map((account) => [account.id, account]),
    );
    return rows
      .filter((row) =>
        row.sourceType === TelegramSourceType.BOT
          ? botById.has(row.sourceId) || isBuiltInSystemBotSource(row.sourceId)
          : accountById.has(row.sourceId),
      )
      .map((row) => {
        const permissions = this.permissionsFromRow(row);
        const account =
          row.sourceType === TelegramSourceType.MTPROTO
            ? accountById.get(row.sourceId)
            : null;
        return {
          sourceId: row.sourceId,
          sourceType: row.sourceType,
          displayName:
            row.sourceType === TelegramSourceType.BOT
              ? isBuiltInSystemBotSource(row.sourceId)
                ? builtInSystemBotDisplayName(row.sourceId)
                : telegramBotDisplayName(botById.get(row.sourceId))
              : telegramAccountDisplayName(accountById.get(row.sourceId)),
          avatarUrl:
            row.sourceType === TelegramSourceType.BOT
              ? null
              : accountById.get(row.sourceId)?.photoUrl || null,
          role: row.role,
          publishingOrder: row.publishingOrder ?? null,
          permissions,
          rawPermissions: row.rawPermissions,
          lastCheckedAt: row.lastCheckedAt,
          isPremium:
            row.sourceType === TelegramSourceType.MTPROTO
              ? Boolean(account?.isPremium)
              : false,
          captionLengthMax:
            row.sourceType === TelegramSourceType.MTPROTO
              ? (account?.captionLengthMax ?? BOT_API_CAPTION_LIMIT)
              : BOT_API_CAPTION_LIMIT,
          messageLengthMax:
            row.sourceType === TelegramSourceType.MTPROTO
              ? (account?.messageLengthMax ?? BOT_API_MESSAGE_LIMIT)
              : BOT_API_MESSAGE_LIMIT,
          premiumCheckedAt:
            row.sourceType === TelegramSourceType.MTPROTO
              ? (account?.premiumCheckedAt ?? null)
              : null,
          accountLastCheckedAt:
            row.sourceType === TelegramSourceType.MTPROTO
              ? (account?.lastCheckedAt ?? null)
              : null,
          mtprotoPublishingEnabled:
            row.sourceType === TelegramSourceType.MTPROTO
              ? account?.mtprotoPublishingEnabled !== false
              : null,
          isPreferredInviteLinkAccount: Boolean(
            account?.isPreferredInviteLinkAccount,
          ),
          isPriorityPublisher:
            row.sourceType === TelegramSourceType.MTPROTO
              ? Boolean(account?.isPriorityPublisher)
              : false,
          canBeUsedForAnalytics: this.canBeUsedForAnalytics(
            permissions,
            row.role,
          ),
        };
      });
  }

  async publishingCapabilitiesForChannel(
    workspaceId: string,
    channelId: string,
  ): Promise<TelegramPublishingCapabilities> {
    const capabilities = await this.publishingCapabilitiesForChannels(
      workspaceId,
      [channelId],
    );
    return (
      capabilities.get(channelId) ?? {
        source: null,
        captionLengthMax: BOT_API_CAPTION_LIMIT,
        messageLengthMax: BOT_API_MESSAGE_LIMIT,
        maxUploadFileSizeMb: null,
        supportsCustomEmoji: false,
        canPublishInlineButtons: false,
        checkedAt: null,
        isFallback: true,
      }
    );
  }

  async publishingCapabilitiesForChannels(
    workspaceId: string,
    channelIds: string[],
  ): Promise<Map<string, TelegramPublishingCapabilities>> {
    return publicationSourceSelectionReadModel(
      this.prisma,
      workspaceId,
      channelIds,
    );
  }

  async analyticsSources(workspaceId: string, channelId: string) {
    return analyticsSourcesReadModel(
      this.prisma,
      (sourceWorkspaceId, sourceChannelId) =>
        this.sourcesForChannel(sourceWorkspaceId, sourceChannelId),
      workspaceId,
      channelId,
    );
  }

  scoreSource(
    source: {
      sourceType: TelegramSourceType;
      role: TelegramChannelSourceRole;
      permissions: TelegramSourcePermissions;
    },
    dataType?: TelegramChannelDataType,
  ) {
    const roleScore = {
      OWNER: 100,
      ADMIN: 70,
      MEMBER: 10,
      UNKNOWN: 0,
    }[source.role];
    const permissionScore =
      (source.permissions.canPostMessages ? 10 : 0) +
      (source.permissions.canEditMessages ? 10 : 0) +
      (source.permissions.canDeleteMessages ? 10 : 0) +
      (source.permissions.canManageInviteLinks ? 15 : 0) +
      (source.permissions.canViewStats ? 25 : 0);
    const typeScore =
      dataType === TelegramChannelDataType.STATS &&
      source.sourceType === TelegramSourceType.MTPROTO
        ? 20
        : dataType === TelegramChannelDataType.POSTS &&
            source.sourceType === TelegramSourceType.BOT
          ? 10
          : 0;
    return roleScore + permissionScore + typeScore;
  }

  async bestMtprotoSource(
    workspaceId: string,
    channelId: string,
    dataType: TelegramChannelDataType,
    options?: { excludePublishingAccounts?: boolean },
  ) {
    const sources = await this.sourcesForChannel(workspaceId, channelId);
    return sources
      .filter(
        (source) =>
          source.sourceType === TelegramSourceType.MTPROTO &&
          (!options?.excludePublishingAccounts ||
            !source.mtprotoPublishingEnabled) &&
          source.canBeUsedForAnalytics &&
          (dataType !== TelegramChannelDataType.INVITE_LINKS ||
            source.permissions.canManageInviteLinks) &&
          (dataType !== TelegramChannelDataType.STATS ||
            source.permissions.canViewStats),
      )
      .sort(
        (left, right) => {
          if (dataType === TelegramChannelDataType.INVITE_LINKS) {
            const owner = Number(right.role === TelegramChannelSourceRole.OWNER) - Number(left.role === TelegramChannelSourceRole.OWNER);
            if (owner) return owner;
            const publishing = Number(left.mtprotoPublishingEnabled) - Number(right.mtprotoPublishingEnabled);
            if (publishing) return publishing;
          }
          return this.scoreSource(right, dataType) - this.scoreSource(left, dataType);
        },
      )[0];
  }

  private permissionsFromRow(
    row: TelegramSourcePermissions,
  ): TelegramSourcePermissions {
    return {
      canPostMessages: row.canPostMessages,
      canEditMessages: row.canEditMessages,
      canDeleteMessages: row.canDeleteMessages,
      canInviteUsers: row.canInviteUsers,
      canManageInviteLinks: row.canManageInviteLinks,
      canViewStats: row.canViewStats,
    };
  }
}
