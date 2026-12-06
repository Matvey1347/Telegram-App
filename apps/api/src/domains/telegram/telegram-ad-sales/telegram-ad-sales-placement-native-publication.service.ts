import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSalePlacementDraftScheduleOperation,
  type TelegramAdSalePlacementNativeScheduleAck,
  type TelegramManagedPost,
} from '@prisma/client';
import {
  TelegramMtprotoClient,
  type TelegramScheduledMessage,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { validNativeScheduleCheckpoint } from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import {
  initialNativeScheduleMatches,
  validNativeObservationIds,
} from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';
import {
  assertNativeAccountCredentialSnapshot,
  lockNativeObservationScope,
} from '../telegram-channels/telegram-managed-post-native-observation-lock';
import { managedPostScheduleContentHash } from '../telegram-channels/telegram-managed-post-schedule-admission';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { advanceDraftScheduleSaleVersion } from './telegram-ad-sale-placement-draft-schedule-guard';
import {
  assertUnownedIdentity,
  lockRawIdentities,
} from './telegram-ad-sale-placement-link-identity';
import {
  assertNoUnresolvedLinkDelivery,
  readPlacementLinkTarget,
} from './telegram-ad-sale-placement-link-fence';
import { nextAdSaleEditVersion } from './telegram-ad-sale-payment-write';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';

const unavailable = () =>
  new ConflictException(
    'The original scheduled messages have no complete verified publication evidence.',
  );

type Operation = TelegramAdSalePlacementDraftScheduleOperation & {
  managedPostId: string;
};
const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

function matchesAck(
  post: Pick<
    TelegramManagedPost,
    | 'id'
    | 'workspaceId'
    | 'telegramChannelId'
    | 'status'
    | 'scheduleMode'
    | 'telegramRemoteStatus'
    | 'sourceType'
    | 'sourceId'
    | 'nativeTelegramChatId'
    | 'nativeTelegramUserId'
    | 'scheduledAt'
    | 'telegramScheduledMessageIds'
    | 'telegramMessageIds'
    | 'text'
    | 'imageUrls'
    | 'mediaItems'
    | 'buttonRows'
  >,
  operation: Operation,
  ack: TelegramAdSalePlacementNativeScheduleAck,
) {
  return (
    post.id === operation.managedPostId &&
    ack.managedPostId === post.id &&
    post.workspaceId === operation.workspaceId &&
    ack.workspaceId === post.workspaceId &&
    post.telegramChannelId === operation.telegramChannelId &&
    ack.bookedAt.getTime() === operation.bookedAt.getTime() &&
    post.status === 'SCHEDULED' &&
    post.scheduleMode === 'TELEGRAM_NATIVE' &&
    post.telegramRemoteStatus === 'SCHEDULED' &&
    post.sourceType === 'MTPROTO' &&
    post.sourceId === ack.sourceId &&
    post.nativeTelegramChatId === ack.telegramChatId &&
    post.nativeTelegramUserId === ack.telegramUserId &&
    post.scheduledAt?.getTime() === operation.bookedAt.getTime() &&
    validNativeObservationIds(ack.scheduledMessageIds) &&
    sameIds(post.telegramScheduledMessageIds, ack.scheduledMessageIds) &&
    !post.telegramMessageIds.length &&
    managedPostScheduleContentHash(post) === operation.attachedPostContentHash
  );
}

function readCheckpoint(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw unavailable();
  const { pts, qts, date, seq } = value;
  if (
    typeof pts !== 'number' ||
    typeof qts !== 'number' ||
    typeof date !== 'number' ||
    typeof seq !== 'number'
  )
    throw unavailable();
  const checkpoint = { pts, qts, date, seq };
  if (!validNativeScheduleCheckpoint(checkpoint)) throw unavailable();
  return checkpoint;
}

function observedAt(messages: TelegramScheduledMessage[]) {
  const ids = messages.map(({ id }) => id);
  if (!validNativeObservationIds(ids)) throw unavailable();
  const dates = messages.map(({ date }) => (date ? Date.parse(date) : NaN));
  const first = dates[0];
  if (!Number.isFinite(first) || dates.some((date) => date !== first))
    throw unavailable();
  return new Date(first);
}

function view(ack: TelegramAdSalePlacementNativeScheduleAck) {
  if (
    !ack.publishedAt ||
    !ack.publicationVerifiedAt ||
    !validNativeObservationIds(ack.publishedMessageIds)
  )
    throw unavailable();
  return {
    operationId: ack.operationId,
    managedPostId: ack.managedPostId,
    publishedAt: ack.publishedAt.toISOString(),
    messageIds: ack.publishedMessageIds,
    verifiedAt: ack.publicationVerifiedAt.toISOString(),
  };
}

/** Explicit evidence read. It does not send, replace, or delete Telegram messages. */
@Injectable()
export class TelegramAdSalesPlacementNativePublicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly httpAccess: TelegramAdSalesHttpAuthorizationService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
  ) {}

  async check(
    userId: string,
    saleId: string,
    placementId: string,
    clientCommandId: string,
  ) {
    const { workspaceId } = await this.authorization.require(
      userId,
      'adSales.sales.view',
    );
    const authorize = this.httpAccess.placementEditFence(
      userId,
      saleId,
      placementId,
    );
    const { operation, ack } = await this.prisma.$transaction(async (tx) => {
      await authorize(tx, workspaceId);
      const row =
        await tx.telegramAdSalePlacementDraftScheduleOperation.findFirst({
          where: {
            workspaceId,
            actorUserId: userId,
            clientCommandId,
            telegramAdSaleId: saleId,
            telegramAdSalePlacementId: placementId,
          },
        });
      if (!row)
        throw new NotFoundException('Placement schedule operation not found.');
      if (row.phase !== 'SCHEDULED' || !row.managedPostId) throw unavailable();
      const operation: Operation = { ...row, managedPostId: row.managedPostId };
      const ack = await tx.telegramAdSalePlacementNativeScheduleAck.findUnique({
        where: { operationId: operation.id, workspaceId },
      });
      if (!ack || ack.managedPostId !== operation.managedPostId)
        throw unavailable();
      return { operation, ack };
    });
    // An already verified publication receipt remains historical evidence.
    if (ack.publicationVerifiedAt) return view(ack);
    if (isLocalTelegramBotRuntime()) throw unavailable();
    const checkpoint = readCheckpoint(operation.nativeUpdatesCheckpoint);
    const originalBookedSecond = new Date(
      Math.floor(ack.bookedAt.getTime() / 1000) * 1000,
    );
    if (originalBookedSecond > new Date()) throw unavailable();
    const [post, channel] = await Promise.all([
      this.prisma.telegramManagedPost.findFirst({
        where: {
          id: operation.managedPostId,
          workspaceId,
          telegramChannelId: operation.telegramChannelId,
        },
      }),
      this.prisma.telegramChannel.findFirst({
        where: {
          id: operation.telegramChannelId,
          workspaceId,
          telegramChatId: ack.telegramChatId,
          isActive: true,
        },
      }),
    ]);
    if (
      !post ||
      !channel ||
      !post.nativeScheduleLineageRequired ||
      !matchesAck(post, operation, ack)
    )
      throw unavailable();
    const account = await this.access
      .connectedAccount(workspaceId, operation.telegramChannelId, ack.sourceId)
      .catch(() => {
        throw unavailable();
      });
    if (account.telegramUserId !== ack.telegramUserId) throw unavailable();
    const messages = await this.mtproto
      .getNativeSchedulePublishedMessages({
        ...this.access.accountCredentials(account),
        channel: {
          ...this.access.mtprotoChannelReference(channel),
          telegramChatId: ack.telegramChatId,
        },
        expectedTelegramUserId: ack.telegramUserId,
        scheduledMessageIds: ack.scheduledMessageIds,
        checkpoint,
      })
      .catch(() => {
        throw unavailable();
      });
    if (!messages || messages.length !== ack.scheduledMessageIds.length)
      throw unavailable();
    const publishedAt = observedAt(messages);
    const ids = messages.map(({ id }) => id);
    if (
      publishedAt < originalBookedSecond ||
      !initialNativeScheduleMatches(
        post,
        { scheduledAt: publishedAt },
        ids,
        messages,
      )
    )
      throw unavailable();

    const proof = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
      await authorize(tx, workspaceId);
      const now = await lockNativeObservationScope(tx, {
        postId: operation.managedPostId,
        workspaceId,
        channelId: operation.telegramChannelId,
        telegramChatId: ack.telegramChatId,
        telegramUserId: ack.telegramUserId,
        sourceId: ack.sourceId,
        accountUpdatedAt: account.updatedAt,
        scheduledAt: originalBookedSecond,
        timing: 'after',
      });
      await assertNativeAccountCredentialSnapshot(tx, workspaceId, account);
      if (publishedAt > now) throw unavailable();
      const currentAck =
        await tx.telegramAdSalePlacementNativeScheduleAck.findUnique({
          where: { operationId: operation.id, workspaceId },
        });
      if (
        !currentAck ||
        currentAck.managedPostId !== ack.managedPostId ||
        !sameIds(currentAck.scheduledMessageIds, ack.scheduledMessageIds)
      )
        throw unavailable();
      if (currentAck.publicationVerifiedAt) return view(currentAck);
      const placement = await tx.telegramAdSalePlacement.findFirst({
        where: {
          id: placementId,
          workspaceId,
          telegramAdSaleId: saleId,
          telegramChannelId: operation.telegramChannelId,
          managedPostId: operation.managedPostId,
          status: 'SCHEDULED',
          scheduledAt: operation.bookedAt,
          scheduledManagedAt: operation.bookedAt,
          publishedAt: null,
          deletedAt: null,
          completedAt: null,
          telegramPostId: null,
          telegramAdProductId: operation.telegramAdProductId,
          timezone: operation.timezone,
          topDurationMinutesSnapshot: operation.topDurationMinutesSnapshot,
          feedDurationHoursSnapshot: operation.feedDurationHoursSnapshot,
          deleteAfterHoursSnapshot: operation.deleteAfterHoursSnapshot,
          isPermanentSnapshot: operation.isPermanentSnapshot,
        },
      });
      if (!placement) throw unavailable();
      const livePost = await readPlacementLinkTarget(
        tx,
        placement,
        operation.managedPostId,
      );
      assertNoUnresolvedLinkDelivery(livePost);
      if (
        !matchesAck(livePost, operation, currentAck) ||
        livePost.publishedAt ||
        livePost.telegramPostId
      )
        throw unavailable();
      // A pre-existing managed alias could already be in a legacy remote-delete
      // call. Do not accept publication ownership while any such alias exists.
      const aliases = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT post.id FROM "TelegramManagedPost" post
        JOIN "TelegramChannel" channel ON channel.id=post."telegramChannelId"
          AND channel."workspaceId"=post."workspaceId"
        WHERE post."workspaceId"=${workspaceId} AND post.id<>${livePost.id}
          AND regexp_replace(btrim(channel."telegramChatId"), '^(-100|-)', '') =
            regexp_replace(btrim(${ack.telegramChatId}), '^(-100|-)', '')
          AND post."telegramMessageIds" && ARRAY[${Prisma.join(ids)}]::text[]
        FOR UPDATE OF post NOWAIT
      `);
      if (aliases.length) throw unavailable();
      const rawOwners = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT placement.id FROM "TelegramAdSalePlacement" placement
        JOIN "TelegramPost" raw ON raw.id=placement."telegramPostId"
          AND raw."workspaceId"=placement."workspaceId"
        JOIN "TelegramChannel" channel ON channel.id=raw."telegramChannelId"
          AND channel."workspaceId"=raw."workspaceId"
        WHERE placement."workspaceId"=${workspaceId} AND placement.id<>${placementId}
          AND regexp_replace(btrim(channel."telegramChatId"), '^(-100|-)', '') =
            regexp_replace(btrim(${ack.telegramChatId}), '^(-100|-)', '')
          AND raw."telegramMessageId" IN (${Prisma.join(ids)})
        FOR UPDATE OF placement, raw NOWAIT
      `);
      if (rawOwners.length) throw unavailable();
      const rows = await lockRawIdentities(tx, placement, [], ids);
      if (rows.some((row) => row.postDate.getTime() !== publishedAt.getTime()))
        throw unavailable();
      const raw = rows.find((row) => row.telegramMessageId === ids[0]);
      await tx.telegramManagedPost.update({
        where: {
          id: livePost.id,
          workspaceId,
          nativeScheduleLineageRequired: true,
          updatedAt: livePost.updatedAt,
        },
        data: {
          status: 'PUBLISHED',
          telegramRemoteStatus: 'PUBLISHED',
          telegramIdVerificationStatus: 'VERIFIED',
          telegramLinkSource: 'AUTO',
          telegramIdVerifiedAt: now,
          nativeSchedulePublicationVerifiedAt: now,
          telegramIdLastCheckedAt: now,
          publishedAt,
          scheduledAt: null,
          telegramScheduledMessageIds: [],
          telegramMessageIds: ids,
          telegramMessageUrls: ids.flatMap((messageId) => {
            const url = buildStableTelegramPostUrl({
              telegramChatId: ack.telegramChatId,
              messageId,
            });
            return url ? [url] : [];
          }),
          telegramPostId: raw?.id ?? null,
          lastError: null,
          lastTelegramSyncedAt: now,
          lastTelegramSyncNote:
            'Native schedule publication verified by exact Telegram update lineage.',
          updatedAt: nextAdSaleEditVersion(livePost.updatedAt),
        },
      });
      await assertUnownedIdentity(
        tx,
        placement,
        rows.map(({ id }) => id),
        ids,
        livePost.id,
      );
      await tx.telegramAdSalePlacement.update({
        where: {
          id: placement.id,
          workspaceId,
          updatedAt: placement.updatedAt,
        },
        data: {
          status: 'PUBLISHED',
          publishedAt,
          telegramPostId: raw?.id ?? null,
          plannedDeleteAt: calculateAdPlacementDeleteAt({
            ...placement,
            publishedAt,
          }),
          updatedAt: nextAdSaleEditVersion(placement.updatedAt),
        },
      });
      await advanceDraftScheduleSaleVersion(tx, workspaceId, saleId, true);
      return view(
        await tx.telegramAdSalePlacementNativeScheduleAck.update({
          where: {
            operationId: operation.id,
            workspaceId,
            publicationVerifiedAt: null,
          },
          data: {
            publishedMessageIds: ids,
            publishedAt,
            publicationVerifiedAt: now,
          },
        }),
      );
    });
    notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
    return proof;
  }
}
