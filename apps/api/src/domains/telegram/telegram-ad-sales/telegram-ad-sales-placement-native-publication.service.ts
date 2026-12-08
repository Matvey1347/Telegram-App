import {
  enqueueNativePublicationNotification,
  NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
} from './telegram-ad-sales-native-publication-notification.store';
import {
  unavailable,
  sameIds,
  matchesAck,
  readCheckpoint,
  observedAt,
  view,
  type Operation,
} from './telegram-ad-sales-native-publication-evidence';
import {
  claimManualPublicationRead,
  assertManualPublicationRead,
  releaseManualPublicationRead,
} from './telegram-ad-sales-native-publication-manual-lease';
import { NATIVE_PUBLICATION_LINEAGE_WAKE_KEY } from './telegram-ad-sales-native-publication-due.store';
import { nativePublicationDueFence } from './telegram-ad-sales-native-publication-due-fence';
import { type NativePublicationDueClaim } from './telegram-ad-sales-native-publication-due.store';
import type { PlacementWriteFence } from './telegram-ad-sale-placement-edit-fence';
import { Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  type TelegramAdSalePlacementNativeScheduleAck,
} from '@prisma/client';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { initialNativeScheduleMatches } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';
import {
  assertNativeAccountCredentialSnapshot,
  lockNativeObservationScope,
} from '../telegram-channels/telegram-managed-post-native-observation-lock';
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
    clientCommandId?: string,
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
    const { operation, ack, lease } = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
        await authorize(tx, workspaceId);
        const placement = clientCommandId
          ? null
          : await tx.telegramAdSalePlacement.findFirst({
              where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
              select: { managedPostId: true, telegramChannelId: true },
            });
        if (!clientCommandId && !placement?.managedPostId) throw unavailable();
        const rows =
          await tx.telegramAdSalePlacementDraftScheduleOperation.findMany({
            where: {
              workspaceId,
              supersededByOperationId: null,
              ...(clientCommandId
                ? { actorUserId: userId, clientCommandId }
                : {
                    managedPostId: placement!.managedPostId,
                    telegramChannelId: placement!.telegramChannelId,
                    phase: 'SCHEDULED',
                  }),
              telegramAdSaleId: saleId,
              telegramAdSalePlacementId: placementId,
            },
            take: 2,
          });
        const [row] = rows;
        if (rows.length > 1) throw unavailable();
        if (!row)
          throw new NotFoundException(
            'Placement schedule operation not found.',
          );
        if (row.phase !== 'SCHEDULED' || !row.managedPostId)
          throw unavailable();
        const operation: Operation = {
          ...row,
          managedPostId: row.managedPostId,
        };
        const ack =
          await tx.telegramAdSalePlacementNativeScheduleAck.findUnique({
            where: { operationId: operation.id, workspaceId },
          });
        if (!ack || ack.managedPostId !== operation.managedPostId)
          throw unavailable();
        const lease = ack.publicationVerifiedAt
          ? null
          : await claimManualPublicationRead(tx, operation.id, workspaceId);
        return { operation, ack, lease };
      },
    );
    if (!lease) return view(ack);
    try {
      return await this.verify(operation, ack, async (tx, scope) => {
        await authorize(tx, scope);
        await assertManualPublicationRead(tx, lease);
      });
    } finally {
      // A lost process/response can't leave an indefinite lease; the automatic
      // lane wakes at the expiry. Release only this attempt's owner.
      await releaseManualPublicationRead(this.prisma, lease).finally(() => {
        if (ack.publicationCheckDueAt)
          notifyScheduledTaskDueWorkChanged(
            NATIVE_PUBLICATION_LINEAGE_WAKE_KEY,
          );
      });
    }
  }

  async verifyDue(claim: NativePublicationDueClaim, stopped: () => boolean) {
    const authorize = nativePublicationDueFence(claim, stopped);
    const { operation, ack } = await this.prisma.$transaction(async (tx) => {
      await authorize(tx, claim.workspaceId);
      const row =
        await tx.telegramAdSalePlacementDraftScheduleOperation.findUniqueOrThrow(
          {
            where: { id: claim.operationId, workspaceId: claim.workspaceId },
          },
        );
      if (row.managedPostId !== claim.managedPostId) throw unavailable();
      const ack =
        await tx.telegramAdSalePlacementNativeScheduleAck.findUniqueOrThrow({
          where: {
            operationId: claim.operationId,
            workspaceId: claim.workspaceId,
          },
        });
      return { operation: { ...row, managedPostId: claim.managedPostId }, ack };
    });
    return this.verify(operation, ack, authorize);
  }

  private async verify(
    operation: Operation,
    ack: TelegramAdSalePlacementNativeScheduleAck,
    authorize: PlacementWriteFence,
  ) {
    const {
      workspaceId,
      telegramAdSaleId: saleId,
      telegramAdSalePlacementId: placementId,
    } = operation;
    // An already verified publication receipt remains historical evidence.
    if (ack.publicationVerifiedAt) return view(ack);
    if (isLocalTelegramBotRuntime()) throw unavailable();
    const checkpoint = readCheckpoint(operation.nativeUpdatesCheckpoint);
    const originalBookedSecond = new Date(
      Math.floor(ack.bookedAt.getTime() / 1000) * 1000,
    );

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
    await this.prisma.$transaction(async (tx) => {
      await authorize(tx, workspaceId);
      const [ready] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "TelegramAdSalePlacement"
        WHERE id=${placementId} AND "workspaceId"=${workspaceId}
          AND "telegramAdSaleId"=${saleId} AND "managedPostId"=${operation.managedPostId}
          AND status='SCHEDULED' AND "scheduledAt"=${operation.bookedAt}
          AND "scheduledAt" <= (clock_timestamp() AT TIME ZONE 'UTC')
      `;
      if (!ready) throw unavailable();
    });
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
        (date) => date >= originalBookedSecond.getTime(),
      )
    )
      throw unavailable();

    let notificationArmed = false;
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
      const observedDates = new Map(
        messages.map((message) => [message.id, Date.parse(message.date!)]),
      );
      if (
        rows.some(
          (row) =>
            row.postDate.getTime() !== observedDates.get(row.telegramMessageId),
        )
      )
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
      await authorize(tx, workspaceId);
      const evidence = view(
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
            publicationCheckDueAt: null,
            publicationCheckOwner: null,
            manualPublicationCheckOwner: null,
            manualPublicationCheckUntil: null,
          },
        }),
      );
      notificationArmed = await enqueueNativePublicationNotification(
        tx,
        workspaceId,
        saleId,
      );
      return evidence;
    });
    if (notificationArmed)
      notifyScheduledTaskDueWorkChanged(
        NATIVE_PUBLICATION_NOTIFICATION_WAKE_KEY,
      );
    notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
    return proof;
  }
}
