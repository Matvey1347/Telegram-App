import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TelegramPublishingCapabilities } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import {
  TelegramChannelListQueryDto,
  TelegramChannelSelectQueryDto,
} from './dto';
import { DEFAULT_TELEGRAM_CHANNEL_POST_SYNC_LIMIT } from './telegram-channel-sync-limits';
import {
  buildChannelSourceHealth,
  channelSourceEvidenceSelect,
} from './channel-source-health';

type TelegramChannelImportPolicyRow = {
  id: string;
  acquisitionType: 'CREATED' | 'PURCHASED' | null;
  postsSyncFrom: Date | null;
  inviteLinksSyncFrom: Date | null;
  purchaseTransactionId: string | null;
};
import { TelegramChannelSchemaCompatibilityService } from './telegram-channel-schema-compatibility.service';
import { TelegramChannelCatalogListService } from './telegram-channel-catalog-list.service';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';

@Injectable()
export class TelegramChannelCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sourceAccessService: TelegramSourceAccessService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramChannelSchemaCompatibilityService: TelegramChannelSchemaCompatibilityService,
    private readonly listService: TelegramChannelCatalogListService,
  ) {}

  private readonly defaultPostSyncLimit =
    DEFAULT_TELEGRAM_CHANNEL_POST_SYNC_LIMIT;

  private telegramChannelSyncScopeColumnsAvailable: boolean | null = null;

  public async postSyncLimitForChannel(channelId: string) {
    const channel = await this.prisma.telegramChannel.findUnique({
      where: { id: channelId },
      select: { postSyncLimit: true },
    });
    return channel?.postSyncLimit ?? this.defaultPostSyncLimit;
  }

  public syncCutoffMetadata(channel: {
    postsSyncFrom?: Date | null;
    inviteLinksSyncFrom?: Date | null;
  }) {
    return {
      postsSyncFrom: channel.postsSyncFrom?.toISOString() ?? null,
      inviteLinksSyncFrom: channel.inviteLinksSyncFrom?.toISOString() ?? null,
    };
  }

  public async getTelegramChannelImportPolicyRow(params: {
    channelId: string;
    workspaceId?: string;
  }) {
    await this.telegramChannelSchemaCompatibilityService.ensureTelegramChannelImportPolicyColumnsAvailable();
    const baseSelect = Prisma.sql`
        SELECT
          "id",
          "acquisitionType",
          "postsSyncFrom",
          "inviteLinksSyncFrom",
          "purchaseTransactionId"
        FROM "TelegramChannel"
      `;
    const rows = params.workspaceId
      ? await this.prisma.$queryRaw<
          TelegramChannelImportPolicyRow[]
        >(Prisma.sql`
            ${baseSelect}
            WHERE "id" = ${params.channelId}
              AND "workspaceId" = ${params.workspaceId}
            LIMIT 1
          `)
      : await this.prisma.$queryRaw<
          TelegramChannelImportPolicyRow[]
        >(Prisma.sql`
            ${baseSelect}
            WHERE "id" = ${params.channelId}
            LIMIT 1
          `);
    return rows[0] ?? null;
  }

  public async getChannelSyncCutoffs(workspaceId: string, channelId: string) {
    const channel = await this.getTelegramChannelImportPolicyRow({
      channelId,
      workspaceId,
    });
    if (!channel) throw new NotFoundException('Telegram channel not found');
    return channel;
  }

  findAll(userId: string, query: TelegramChannelListQueryDto = {}) {
    return this.listService.findAll(userId, query);
  }

  selectOptions(userId: string, query: TelegramChannelSelectQueryDto = {}) {
    return this.listService.selectOptions(userId, query);
  }

  async findOne(userId: string, id: string) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const loadChannel = () =>
      (this.prisma.telegramChannel as any).findFirst({
        where: { id, workspaceId },
        include: {
          presentationIcon: true,
          defaultInviteLink: true,
          adminLinks: { include: { telegramUserAccountIntegration: true } },
          assignedMember: WorkspaceService.assignedMemberInclude,
          createdByUser: WorkspaceService.createdByUserInclude,
        },
      });
    let channel;
    let timePostsByChannel;
    try {
      [channel, timePostsByChannel] = await Promise.all([
        loadChannel(),
        this.telegramChannelSchemaCompatibilityService.timePostsByChannelIds([
          id,
        ]),
      ]);
    } catch (error) {
      if (
        !this.telegramChannelSchemaCompatibilityService.isMissingTelegramChannelSyncScopeColumn(
          error,
        )
      )
        throw error;
      this.telegramChannelSyncScopeColumnsAvailable = false;
      await this.telegramChannelSchemaCompatibilityService.ensureTelegramChannelSyncScopeColumnsAvailable();
      [channel, timePostsByChannel] = await Promise.all([
        loadChannel(),
        this.telegramChannelSchemaCompatibilityService.timePostsByChannelIds([
          id,
        ]),
      ]);
    }
    if (!channel) throw new NotFoundException('Telegram channel not found');
    const importPolicy = await this.getTelegramChannelImportPolicyRow({
      channelId: channel.id,
      workspaceId,
    });
    let purchaseTransaction: {
      id: string;
      amount: Prisma.Decimal;
      currency: string;
      amountInPrimaryCurrency: Prisma.Decimal;
      date: Date;
      description: string | null;
      account: {
        id: string;
        name: string;
      } | null;
    } | null = null;
    const purchaseTransactionId = importPolicy?.purchaseTransactionId ?? null;
    if (purchaseTransactionId) {
      purchaseTransaction = await this.prisma.transaction.findFirst({
        where: { id: purchaseTransactionId, workspaceId },
        select: {
          id: true,
          amount: true,
          currency: true,
          amountInPrimaryCurrency: true,
          date: true,
          description: true,
          account: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      });
    }
    return {
      ...channel,
      presentationIconPresentation: iconToResolvedEmoji(
        channel.presentationIcon,
      ),
      acquisitionType: importPolicy?.acquisitionType ?? 'CREATED',
      postsSyncFrom: importPolicy?.postsSyncFrom ?? null,
      inviteLinksSyncFrom: importPolicy?.inviteLinksSyncFrom ?? null,
      purchaseTransactionId,
      purchaseTransaction,
      timePosts: timePostsByChannel.get(channel.id) ?? [],
    };
  }

  async channelSources(userId: string, channelId: string) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await this.findOne(userId, channelId);
    return this.sourceAccessService.sourcesForChannel(workspaceId, channelId);
  }

  async publishingCapabilities(
    userId: string,
    channelId: string,
  ): Promise<TelegramPublishingCapabilities> {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    await this.findOne(userId, channelId);
    return this.sourceAccessService.publishingCapabilitiesForChannel(
      workspaceId,
      channelId,
    );
  }

  async analyticsSources(userId: string, channelId: string) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const channel = await this.findOne(userId, channelId);
    const [sources, evidence] = await Promise.all([
      this.sourceAccessService.analyticsSources(workspaceId, channelId),
      this.prisma.telegramChannel.findFirst({
        where: { id: channelId, workspaceId },
        select: {
          ...channelSourceEvidenceSelect(workspaceId),
          audienceSnapshots: {
            orderBy: { collectedAt: 'desc' },
            take: 1,
            select: { collectedAt: true },
          },
        },
      }),
    ]);
    return {
      ...sources,
      sourceHealth: buildChannelSourceHealth({ ...channel, ...evidence }),
    };
  }
}
