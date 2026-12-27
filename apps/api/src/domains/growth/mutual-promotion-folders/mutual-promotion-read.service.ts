import { Injectable, NotFoundException } from '@nestjs/common';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueMutualPromotionMoney } from './mutual-promotion-display-money';
import { Prisma } from '@prisma/client';
import type {
  MutualPromotionFolderDetail,
  MutualPromotionFolderListItem,
  MutualPromotionFolderListResponse,
  MutualPromotionFolderListStatus,
  MutualPromotionInviteLinkOption,
} from '@telegram-system/shared';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { PrismaService } from '../../../prisma/prisma.service';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { hydrateTelegramInviteCreatorProfiles } from '@api/telegram/shared/invites/telegram-invite-creator-profile';
import { isProductionBotInviteCreator } from '@api/telegram/shared/invites/telegram-system-bot-creator';
import type {
  MutualPromotionFolderQueryDto,
  MutualPromotionInviteOptionsQueryDto,
} from './dto';
import { MutualPromotionStatisticsService } from './mutual-promotion-statistics.service';
import { MutualPromotionAttributionHistoryService } from './mutual-promotion-attribution-history.service';
import { loadPromotionInviteLinkPeaks } from '../promotion-invite-link-peaks';
import { promotionAvatarThumbnails, promotionAvatarUrl } from '../promotion-avatar-thumbnails';

const detailInclude = {
  participants: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: {
      telegramChannel: {
        select: {
          id: true,
          title: true,
          username: true,
          photoUrl: true,
          currentSubscribersCount: true,
          kpiCurrency: true,
          targetCpaFrom: true,
          targetCpa: true,
          acceptableCpaFrom: true,
          acceptableCpa: true,
          stopCpaFrom: true,
          stopCpa: true,
        },
      },
      inviteLink: {
        select: {
          id: true,
          name: true,
          url: true,
          joinedCount: true,
          requestedCount: true,
          joinedObserved: true, requestedObserved: true, lastSyncedAt: true,
          creatorTelegramUserId: true,
          creatorUsername: true,
          creatorFirstName: true,
          creatorPhotoUrl: true,
          creatorMember: {
            select: {
              id: true,
              user: { select: { name: true } },
              avatarIcon: {
                select: {
                  id: true,
                  type: true,
                  name: true,
                  emoji: true,
                  imageUrl: true,
                },
              },
            },
          },
        },
      },
      expense: { include: { account: { select: { name: true } } } },
    },
  },
  posts: {
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    include: {
      deliveries: { orderBy: { createdAt: 'asc' } },
    },
  },
} satisfies Prisma.MutualPromotionFolderInclude;

function folderDisplayStatus(
  folder: Pick<MutualPromotionFolderListItem, 'status'> & { startsAt: Date; endsAt: Date },
  now: Date,
): MutualPromotionFolderListItem['status'] {
  if (folder.status === 'DRAFT' || folder.status === 'CANCELLED' || folder.status === 'COMPLETED') return folder.status;
  if (folder.status === 'DELETING' || folder.endsAt <= now) return 'COMPLETED';
  if (folder.status === 'ACTIVE' && folder.startsAt > now) return 'SCHEDULED';
  return folder.status;
}

@Injectable()
export class MutualPromotionReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly statistics: MutualPromotionStatisticsService,
    private readonly attributionHistory: MutualPromotionAttributionHistoryService,
    private readonly conversion: CurrencyConversionService,
  ) {}

  private async workspace(userId: string) {
    return this.workspaceService.resolveWorkspaceIdForUser(userId);
  }

  async list(
    userId: string,
    query: MutualPromotionFolderQueryDto,
  ): Promise<MutualPromotionFolderListResponse> {
    const workspaceId = await this.workspace(userId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 10;
    const now = new Date();
    const statusFilters: Record<MutualPromotionFolderListStatus, Prisma.MutualPromotionFolderWhereInput> = {
      ACTIVE: { status: 'ACTIVE', startsAt: { lte: now }, endsAt: { gt: now } },
      SCHEDULED: {
        OR: [
          { status: 'DRAFT' },
          { status: 'SCHEDULED', endsAt: { gt: now } },
          { status: 'ACTIVE', startsAt: { gt: now }, endsAt: { gt: now } },
        ],
      },
      COMPLETED: {
        OR: [
          { status: { in: ['COMPLETED', 'CANCELLED', 'DELETING'] } },
          { status: { in: ['ACTIVE', 'SCHEDULED'] }, endsAt: { lte: now } },
        ],
      },
    };
    const status = query.status ?? 'ACTIVE';
    const count = (tab: MutualPromotionFolderListStatus) =>
      this.prisma.mutualPromotionFolder.count({ where: { workspaceId, ...statusFilters[tab] } });
    const offset = (page - 1) * pageSize;
    const loadRows = async () => {
      const completedPage = status === 'COMPLETED'
        ? await this.prisma.$queryRaw<Array<{ id: string; closedAt: Date }>>`
            SELECT "id", COALESCE("cancelledAt", LEAST("completedAt", "endsAt")) AS "closedAt"
            FROM "MutualPromotionFolder"
            WHERE "workspaceId" = ${workspaceId}
              AND ("status" IN ('COMPLETED', 'CANCELLED', 'DELETING')
                OR ("status" IN ('ACTIVE', 'SCHEDULED') AND "endsAt" <= ${now}))
            ORDER BY "closedAt" DESC, "id" DESC
            LIMIT ${pageSize} OFFSET ${offset}
          `
        : undefined;
      if (completedPage?.length === 0) return [];
      const rows = await this.prisma.mutualPromotionFolder.findMany({
        where: {
          workspaceId,
          ...statusFilters[status],
          ...(completedPage ? { id: { in: completedPage.map(({ id }) => id) } } : {}),
        },
        ...(completedPage ? {} : {
          orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
          skip: offset,
          take: pageSize,
        }),
        include: {
          _count: { select: { participants: true, posts: true } },
          participants: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              role: true,
              subscribersAtStart: true,
              subscribersAtEnd: true,
              inviteJoinedAtStart: true,
              inviteJoinedAtEnd: true,
              inviteRequestedAtStart: true,
              inviteRequestedAtEnd: true,
              baselineCapturedAt: true,
              finalCapturedAt: true,
              telegramChannel: {
                select: {
                  id: true,
                  title: true,
                  username: true,
                  photoUrl: true,
                  currentSubscribersCount: true,
                  kpiCurrency: true,
                  targetCpaFrom: true,
                  targetCpa: true,
                  acceptableCpaFrom: true,
                  acceptableCpa: true,
                  stopCpaFrom: true,
                  stopCpa: true,
                },
              },
              inviteLink: {
                select: { id: true, joinedCount: true, requestedCount: true, joinedObserved: true, requestedObserved: true, lastSyncedAt: true },
              },
              expense: {
                include: { account: { select: { name: true } } },
              },
            },
          },
        },
      });
      if (!completedPage) return rows.map((row) => ({ row, closedAt: undefined }));
      const byId = new Map(rows.map((row) => [row.id, row]));
      return completedPage.flatMap(({ id, closedAt }) => {
        const row = byId.get(id);
        return row ? [{ row, closedAt }] : [];
      });
    };
    const [rows, active, scheduled, completed] = await Promise.all([
      loadRows(),
      count('ACTIVE'),
      count('SCHEDULED'),
      count('COMPLETED'),
    ]);
    const statusCounts = { ACTIVE: active, SCHEDULED: scheduled, COMPLETED: completed };
    const totalItems = statusCounts[status];
    const [thumbnails, peaks] = await Promise.all([
      promotionAvatarThumbnails(
        rows.flatMap(({ row }) => row.participants.map(({ telegramChannel }) => telegramChannel.photoUrl)),
      ),
      loadPromotionInviteLinkPeaks(this.prisma, workspaceId, rows.flatMap(({ row }) => row.participants.map(({ inviteLink }) => inviteLink.id))),
    ]);
    const items = rows.map(({ row, closedAt }) => ({
      id: row.id,
      title: row.title,
      titleTemplate: row.titleTemplate,
      status: folderDisplayStatus(row, now),
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      ...(closedAt ? { closedAt: closedAt.toISOString() } : {}),
      notes: row.notes,
      participantCount: row._count.participants,
      publisherCount: row.participants.filter(
        (item) => item.role === 'PUBLISHER',
      ).length,
      paidCount: row.participants.filter((item) => item.role === 'PAID').length,
      postCount: row._count.posts,
      channels: row.participants.map((participant) => ({
        id: participant.telegramChannel.id,
        title: participant.telegramChannel.title,
        username: participant.telegramChannel.username,
        photoUrl: promotionAvatarUrl(thumbnails, participant.telegramChannel.photoUrl),
        role: participant.role,
        kpi: channelKpi(participant.telegramChannel),
        stats: this.statistics.participant(
          {
            ...participant,
            peakRequestedCount: peaks.get(participant.inviteLink.id),
            currentSubscribersCount:
              participant.telegramChannel.currentSubscribersCount,
            currentInviteJoinedCount: participant.inviteLink.joinedObserved === false || (participant.inviteLink.joinedObserved === null && !participant.inviteLink.lastSyncedAt) ? null : participant.inviteLink.joinedCount,
            currentInviteRequestedCount: participant.inviteLink.requestedObserved === false || (participant.inviteLink.requestedObserved === null && !participant.inviteLink.lastSyncedAt) ? null : participant.inviteLink.requestedCount,
          },
          { useCurrentCounters: folderDisplayStatus(row, now) === 'ACTIVE' },
        ),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
    if (query.displayCurrency) {
      await valueMutualPromotionMoney(this.conversion, workspaceId, query.displayCurrency, rows.flatMap(({ row }, index) =>
        row.participants.map((participant, position) => ({
          channel: items[index].channels[position], date: participant.expense?.date ?? row.startsAt,
        })),
      ));
    }
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    return {
      items,
      pagination: {
        page,
        pageSize,
        totalItems,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
      statusCounts,
    };
  }

  async detail(
    userId: string,
    id: string,
    displayCurrency?: string,
  ): Promise<MutualPromotionFolderDetail> {
    const workspaceId = await this.workspace(userId);
    return this.detailForWorkspace(workspaceId, id, displayCurrency);
  }

  async detailForWorkspace(
    workspaceId: string,
    id: string,
    displayCurrency?: string,
  ): Promise<MutualPromotionFolderDetail> {
    const row = await this.prisma.mutualPromotionFolder.findFirst({
      where: { id, workspaceId },
      include: detailInclude,
    });
    if (!row) throw new NotFoundException('Mutual-promotion folder not found');
    const [hydratedInviteLinks, attributionHistory, peaks] = await Promise.all([
      hydrateTelegramInviteCreatorProfiles(
        this.prisma,
        workspaceId,
        row.participants.map((participant) => participant.inviteLink),
      ),
      this.attributionHistory.load({
        workspaceId,
        folderId: row.id,
        folderStartsAt: row.startsAt,
        participants: row.participants,
      }),
      loadPromotionInviteLinkPeaks(this.prisma, workspaceId, row.participants.map(({ inviteLink }) => inviteLink.id)),
    ]);
    const inviteLinkById = new Map(
      hydratedInviteLinks.map((inviteLink) => [inviteLink.id, inviteLink]),
    );
    const status = folderDisplayStatus(row, new Date());
    const publisherCount = row.participants.filter(
      (item) => item.role === 'PUBLISHER',
    ).length;
    const detail: MutualPromotionFolderDetail = {
      id: row.id,
      title: row.title,
      titleTemplate: row.titleTemplate,
      status,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      notes: row.notes,
      assignedMemberId: row.assignedMemberId,
      participantCount: row.participants.length,
      publisherCount,
      paidCount: row.participants.length - publisherCount,
      postCount: row.posts.length,
      channels: row.participants.map((participant) => ({
        id: participant.telegramChannel.id,
        title: participant.telegramChannel.title,
        username: participant.telegramChannel.username,
        photoUrl: participant.telegramChannel.photoUrl,
        role: participant.role,
        kpi: channelKpi(participant.telegramChannel),
        stats: this.statistics.participant(
          {
            ...participant,
            peakRequestedCount: peaks.get(participant.inviteLink.id),
            currentSubscribersCount:
              participant.telegramChannel.currentSubscribersCount,
            currentInviteJoinedCount: participant.inviteLink.joinedObserved === false || (participant.inviteLink.joinedObserved === null && !participant.inviteLink.lastSyncedAt) ? null : participant.inviteLink.joinedCount,
            currentInviteRequestedCount: participant.inviteLink.requestedObserved === false || (participant.inviteLink.requestedObserved === null && !participant.inviteLink.lastSyncedAt) ? null : participant.inviteLink.requestedCount,
          },
          { useCurrentCounters: status === 'ACTIVE' },
        ),
      })),
      participants: row.participants.map((participant) => {
        const inviteLink =
          inviteLinkById.get(participant.inviteLink.id) ??
          participant.inviteLink;
        return {
          id: participant.id,
          telegramChannelId: participant.telegramChannelId,
          role: participant.role,
          inviteLinkMode: participant.inviteLinkMode,
          channel: {
            id: participant.telegramChannel.id,
            title: participant.telegramChannel.title,
            username: participant.telegramChannel.username,
            photoUrl: participant.telegramChannel.photoUrl,
          },
          inviteLink: {
            id: inviteLink.id,
            name: inviteLink.name,
            url: inviteLink.url,
            joinedCount: inviteLink.joinedCount,
            requestedCount: inviteLink.requestedCount,
            creatorUsername: inviteLink.creatorUsername,
            creatorIsSystemBot: isProductionBotInviteCreator(inviteLink.creatorTelegramUserId),
            creatorFirstName: inviteLink.creatorFirstName,
            creatorPhotoUrl: inviteLink.creatorPhotoUrl,
            creatorMember: inviteLink.creatorMember
              ? {
                  id: inviteLink.creatorMember.id,
                  name: inviteLink.creatorMember.user.name,
                  avatarPresentation: iconToResolvedEmoji(
                    inviteLink.creatorMember.avatarIcon,
                  ),
                }
              : null,
          },
          subscribersAtStart: participant.subscribersAtStart,
          subscribersAtEnd: participant.subscribersAtEnd,
          inviteJoinedAtStart: participant.inviteJoinedAtStart,
          inviteJoinedAtEnd: participant.inviteJoinedAtEnd,
          inviteRequestedAtStart: participant.inviteRequestedAtStart,
          inviteRequestedAtEnd: participant.inviteRequestedAtEnd,
          baselineCapturedAt:
            participant.baselineCapturedAt?.toISOString() ?? null,
          finalCapturedAt: participant.finalCapturedAt?.toISOString() ?? null,
          expense: this.statistics.expense(participant),
          stats: this.statistics.participant(
            {
              ...participant,
              peakRequestedCount: peaks.get(inviteLink.id),
              currentSubscribersCount:
                participant.telegramChannel.currentSubscribersCount,
              currentInviteJoinedCount: inviteLink.joinedObserved === false || (inviteLink.joinedObserved === null && !inviteLink.lastSyncedAt) ? null : inviteLink.joinedCount,
              currentInviteRequestedCount: inviteLink.requestedObserved === false || (inviteLink.requestedObserved === null && !inviteLink.lastSyncedAt) ? null : inviteLink.requestedCount,
            },
            { useCurrentCounters: status === 'ACTIVE' },
          ),
          attributionHistory: attributionHistory.get(participant.id)!,
        };
      }),
      posts: row.posts.map((post) => ({
        id: post.id,
        title: post.title,
        text: post.text,
        imageUrls: post.imageUrls,
        mediaItems: normalizeTelegramPostMediaItems(
          post.mediaItems,
          post.imageUrls,
        ),
        buttonRows: normalizeTelegramPostButtonRows(post.buttonRows),
        scheduledAt: post.scheduledAt.toISOString(),
        position: post.position,
        deliveries: post.deliveries.map((delivery) => ({
          id: delivery.id,
          participantId: delivery.participantId,
          telegramChannelId: delivery.telegramChannelId,
          managedPostId: delivery.managedPostId,
          status: delivery.status,
          publishedAt: delivery.publishedAt?.toISOString() ?? null,
          deletedAt: delivery.deletedAt?.toISOString() ?? null,
          lastError: delivery.lastError,
        })),
        createdAt: post.createdAt.toISOString(),
        updatedAt: post.updatedAt.toISOString(),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    if (displayCurrency) {
      await valueMutualPromotionMoney(this.conversion, workspaceId, displayCurrency, row.participants.flatMap((participant, index) => {
        const date = participant.expense?.date ?? row.startsAt;
        const { role, stats } = detail.participants[index];
        return [{ channel: detail.channels[index], date }, { channel: { role, stats }, date }];
      }));
    }
    return detail;
  }

  async inviteLinkOptions(
    userId: string,
    query: MutualPromotionInviteOptionsQueryDto,
  ): Promise<MutualPromotionInviteLinkOption[]> {
    const workspaceId = await this.workspace(userId);
    let startsAt = query.startsAt ? new Date(query.startsAt) : null;
    let endsAt = query.endsAt ? new Date(query.endsAt) : null;
    if (query.folderId && (!startsAt || !endsAt)) {
      const folder = await this.prisma.mutualPromotionFolder.findFirst({
        where: { id: query.folderId, workspaceId },
        select: { startsAt: true, endsAt: true },
      });
      if (!folder)
        throw new NotFoundException('Mutual-promotion folder not found');
      startsAt = startsAt ?? folder.startsAt;
      endsAt = endsAt ?? folder.endsAt;
    }
    const channelIds = [...new Set(query.channelIds ?? [])];
    if (!channelIds.length) return [];
    const defaultInviteLinkIds = query.initial
      ? (
          await this.prisma.telegramChannel.findMany({
            where: { workspaceId, id: { in: channelIds } },
            select: {
              defaultInviteLinkId: true,
              folderDefaultInviteLinkIds: true,
            },
          })
        ).flatMap((channel) =>
          channel.folderDefaultInviteLinkIds?.length
            ? channel.folderDefaultInviteLinkIds
            : channel.defaultInviteLinkId
              ? [channel.defaultInviteLinkId]
              : [],
        )
      : [];
    if (query.initial && !defaultInviteLinkIds.length) return [];
    const links = await this.prisma.telegramInviteLink.findMany({
      where: {
        workspaceId,
        telegramChannelId: { in: channelIds },
        ...(query.initial ? { id: { in: defaultInviteLinkIds } } : {}),
      },
      orderBy: [{ telegramChannelId: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        telegramChannelId: true,
        telegramChannel: {
          select: {
            defaultInviteLinkId: true,
            folderDefaultInviteLinkIds: true,
            mutualPromotionInviteLinkIds: true,
          },
        },
        name: true,
        url: true,
        joinedCount: true,
        requestedCount: true,
        isRevoked: true,
        creatorTelegramUserId: true,
        creatorUsername: true,
        creatorFirstName: true,
        creatorPhotoUrl: true,
        creatorMember: {
          select: {
            id: true,
            user: { select: { name: true } },
            avatarIcon: {
              select: {
                id: true,
                type: true,
                name: true,
                emoji: true,
                imageUrl: true,
              },
            },
          },
        },
        adCampaignId: true,
        snapshots: {
          where: { adCampaignId: { not: null } },
          take: 1,
          select: { id: true },
        },
        mutualPromotionParticipants: {
          where: query.folderId
            ? { folderId: { not: query.folderId } }
            : undefined,
          select: {
            folder: { select: { status: true, startsAt: true, endsAt: true } },
          },
        },
      },
    });
    const hydratedLinks = await hydrateTelegramInviteCreatorProfiles(
      this.prisma,
      workspaceId,
      links,
    );
    return hydratedLinks.map((link) => {
      const ads = Boolean(link.adCampaignId || link.snapshots.length);
      const overlap =
        startsAt && endsAt
          ? link.mutualPromotionParticipants.some(
              (assignment) =>
                assignment.folder.status !== 'CANCELLED' &&
                assignment.folder.startsAt < endsAt &&
                assignment.folder.endsAt > startsAt,
            )
          : false;
      const unavailableReason = ads ? 'ADS' : overlap ? 'OVERLAP' : null;
      return {
        id: link.id,
        telegramChannelId: link.telegramChannelId,
        name: link.name,
        url: link.url,
        joinedCount: link.joinedCount,
        requestedCount: link.requestedCount,
        isRevoked: link.isRevoked,
        isDefaultForChannel:
          link.telegramChannel.defaultInviteLinkId === link.id,
        isDefaultForFolders:
          link.telegramChannel.folderDefaultInviteLinkIds?.includes(link.id) ??
          false,
        isDefaultForMutualPromotion:
          link.telegramChannel.mutualPromotionInviteLinkIds?.includes(
            link.id,
          ) ?? false,
        available: !link.isRevoked && unavailableReason === null,
        unavailableReason,
        creatorUsername: link.creatorUsername,
        creatorIsSystemBot: isProductionBotInviteCreator(link.creatorTelegramUserId),
        creatorFirstName: link.creatorFirstName,
        creatorPhotoUrl: link.creatorPhotoUrl,
        creatorMember: link.creatorMember
          ? {
              id: link.creatorMember.id,
              name: link.creatorMember.user.name,
              avatarPresentation: iconToResolvedEmoji(
                link.creatorMember.avatarIcon,
              ),
            }
          : null,
      };
    });
  }
}

function channelKpi(channel: {
  kpiCurrency: string;
  targetCpaFrom: Prisma.Decimal | null;
  targetCpa: Prisma.Decimal | null;
  acceptableCpaFrom: Prisma.Decimal | null;
  acceptableCpa: Prisma.Decimal | null;
  stopCpaFrom: Prisma.Decimal | null;
  stopCpa: Prisma.Decimal | null;
}) {
  const number = (value: Prisma.Decimal | null) =>
    value == null ? null : Number(value);
  return {
    currency: channel.kpiCurrency,
    targetFrom: number(channel.targetCpaFrom),
    targetTo: number(channel.targetCpa),
    acceptableFrom: number(channel.acceptableCpaFrom),
    acceptableTo: number(channel.acceptableCpa),
    stopFrom: number(channel.stopCpaFrom),
    stopTo: number(channel.stopCpa),
  };
}
