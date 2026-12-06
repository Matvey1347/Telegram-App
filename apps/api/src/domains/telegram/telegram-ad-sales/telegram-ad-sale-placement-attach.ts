import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type TelegramAdSalePlacement } from '@prisma/client';
import type { TelegramAdSalePlacement as PlacementView } from '@telegram-system/shared';
import { parseTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import type { AttachPlacementManagedPostDto } from './dto';
import { validNativeObservationIds } from '../telegram-channels/telegram-managed-post-initial-native-reconciliation.service';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import { assertExpectedEditVersion } from './telegram-ad-sale-payment-write';
import {
  prepareLocalPlacementEditFence,
  type PlacementWriteFence,
} from './telegram-ad-sale-placement-edit-fence';
import {
  assertAcceptedLinkSchedule,
  assertNoUnresolvedLinkDelivery,
  assertUnclaimedDraft,
  assertVerifiedLinkPublication,
  readPlacementLinkTarget,
} from './telegram-ad-sale-placement-link-fence';
import { isAdSalePlacementWriteConflict } from './telegram-ad-single-placement-publication';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';
import {
  assertUnownedIdentity,
  lockRawIdentities,
} from './telegram-ad-sale-placement-link-identity';

type Scope = Pick<TelegramAdSalePlacement, 'workspaceId' | 'telegramChannelId'>;

async function resolveRawTarget(
  tx: Prisma.TransactionClient,
  placement: Scope,
  dto: AttachPlacementManagedPostDto,
) {
  const { workspaceId, telegramChannelId } = placement;
  if (dto.telegramPostId) return dto.telegramPostId;
  const parsed = parseTelegramPostUrl(dto.telegramPostUrl!.trim());
  if (!parsed) throw new BadRequestException('Invalid Telegram post URL');
  const [channel] = await tx.$queryRaw<
    Array<{ username: string | null; telegramChatId: string | null }>
  >(Prisma.sql`
    SELECT username, "telegramChatId" FROM "TelegramChannel"
    WHERE id=${telegramChannelId} AND "workspaceId"=${workspaceId}
    FOR SHARE NOWAIT
  `);
  const matches =
    parsed.kind === 'public'
      ? channel?.username?.replace(/^@/, '').toLowerCase() === parsed.username
      : channel?.telegramChatId?.replace(/^-100/, '') === parsed.chatId;
  if (!matches)
    throw new BadRequestException('This post does not belong to this channel.');
  const raw = await tx.telegramPost.findFirst({
    where: {
      workspaceId,
      telegramChannelId,
      telegramMessageId: parsed.messageId,
    },
    select: { id: true },
  });
  if (!raw)
    throw new NotFoundException(
      'Telegram post is not synchronized yet. Sync the channel and try again.',
    );
  return raw.id;
}

function applyPublication(
  data: Prisma.TelegramAdSalePlacementUncheckedUpdateInput,
  placement: TelegramAdSalePlacement,
  publishedAt: Date,
  rawId: string | null,
) {
  if (!['DRAFT', 'RESERVED', 'MISSED'].includes(placement.status))
    throw new ConflictException(
      'The placement cannot accept published history in its current state.',
    );
  data.status = 'PUBLISHED';
  data.telegramPostId = rawId;
  data.publishedAt = publishedAt;
  data.plannedDeleteAt = calculateAdPlacementDeleteAt({
    scheduledAt: placement.scheduledAt,
    publishedAt,
    deleteAfterHoursSnapshot: placement.deleteAfterHoursSnapshot,
    isPermanentSnapshot: placement.isPermanentSnapshot,
  });
}

export type PlacementAttachArguments = [
  userId: string,
  saleId: string,
  placementId: string,
  dto: AttachPlacementManagedPostDto,
  beforeWrite?: PlacementWriteFence,
];

export async function attachManagedPost(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'appendPlacementFinancials'
    | 'ensurePlacementBelongsToSale'
    | 'mapPlacement'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'telegramPostGroupsService'
    | 'workspace'
  >,
  ...[userId, saleId, placementId, dto, beforeWrite]: PlacementAttachArguments
) {
  const selectors = [
    dto.managedPostId,
    dto.telegramPostId,
    dto.telegramPostUrl,
  ].filter(Boolean);
  if (selectors.length !== 1)
    throw new BadRequestException('Exactly one post identity is required.');
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.ensurePlacementBelongsToSale(
    workspaceId,
    saleId,
    placementId,
  );
  assertExpectedEditVersion(placement.updatedAt, dto.expectedUpdatedAt);
  const data: Prisma.TelegramAdSalePlacementUncheckedUpdateInput = {
    updatedAt: placement.updatedAt,
  };
  const { localVersionWhere } = prepareLocalPlacementEditFence(
    placement,
    data,
    {
      reschedulesManagedPost: false,
      freshMissed: false,
      financialChanged: false,
    },
  );
  let didPublish = false;
  try {
    const updated = await operations.prisma.$transaction(async (tx) => {
      // No group maintenance or FK lock may queue behind active publication.
      await tx.$executeRaw`SET LOCAL lock_timeout = '100ms'`;
      await beforeWrite?.(tx, workspaceId);
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM "TelegramAdSalePlacement"
        WHERE id=${placementId} AND "workspaceId"=${workspaceId}
          AND "telegramAdSaleId"=${saleId}
        FOR UPDATE NOWAIT
      `);
      if (!locked.length)
        throw new NotFoundException('Telegram ad sale placement not found');
      const fresh = await tx.telegramAdSalePlacement.findFirst({
        where: {
          id: placementId,
          workspaceId,
          telegramAdSaleId: saleId,
          ...localVersionWhere,
        },
        include: { paymentAllocations: { include: { payment: true } } },
      });
      if (!fresh)
        throw new ConflictException(
          'Placement changed before attachment. Reload the deal.',
        );
      const rawId = dto.managedPostId
        ? null
        : await resolveRawTarget(tx, placement, dto);
      if (
        (dto.managedPostId && fresh.managedPostId === dto.managedPostId) ||
        (rawId && fresh.telegramPostId === rawId)
      )
        return fresh;
      if (
        fresh.managedPostId ||
        fresh.telegramPostId ||
        fresh.publishedAt ||
        fresh.deletedAt ||
        fresh.scheduledManagedAt
      )
        throw new ConflictException(
          'This placement already has a publication identity; detach a safe draft first.',
        );
      if (!['DRAFT', 'RESERVED', 'MISSED'].includes(fresh.status))
        throw new ConflictException(
          'The placement cannot accept a post in its current state.',
        );

      if (rawId) {
        const [raw] = await lockRawIdentities(tx, placement, [rawId], []);
        if (!raw) throw new NotFoundException('Telegram post not found');
        if (!validNativeObservationIds([raw.telegramMessageId]))
          throw new ConflictException(
            'The Telegram post identity is not valid.',
          );
        await assertUnownedIdentity(
          tx,
          placement,
          [raw.id],
          [raw.telegramMessageId],
        );
        applyPublication(data, placement, raw.postDate, raw.id);
      } else {
        const post = await readPlacementLinkTarget(
          tx,
          placement,
          dto.managedPostId!,
        );
        assertNoUnresolvedLinkDelivery(post);
        if (post.status === 'DRAFT') {
          assertUnclaimedDraft(post);
          if (!['DRAFT', 'RESERVED'].includes(fresh.status))
            throw new ConflictException(
              'A draft cannot replace missed publication history.',
            );
          await assertUnownedIdentity(tx, placement, [], [], post.id);
        } else if (post.status === 'SCHEDULED') {
          await assertAcceptedLinkSchedule(tx, post, placement);
          const [sale] = await tx.$queryRaw<
            Array<{ status: string }>
          >(Prisma.sql`
            SELECT status FROM "TelegramAdSale" WHERE id=${saleId} AND "workspaceId"=${workspaceId}
            FOR SHARE NOWAIT
          `);
          if (
            !sale ||
            !['RESERVED', 'CONFIRMED', 'IN_PROGRESS'].includes(sale.status)
          )
            throw new ConflictException(
              'The sale is not accepting scheduled publication.',
            );
          await assertUnownedIdentity(tx, placement, [], [], post.id);
          data.status = 'SCHEDULED';
          data.scheduledManagedAt = placement.scheduledAt;
        } else if (post.status === 'PUBLISHED') {
          assertVerifiedLinkPublication(post);
          const rows = await lockRawIdentities(
            tx,
            placement,
            post.telegramPostId ? [post.telegramPostId] : [],
            post.telegramMessageIds,
          );
          const raw = post.telegramPostId
            ? rows.find((row) => row.id === post.telegramPostId)
            : rows.find(
                (row) => row.telegramMessageId === post.telegramMessageIds[0],
              );
          if (
            post.telegramPostId &&
            (!raw || !post.telegramMessageIds.includes(raw.telegramMessageId))
          )
            throw new ConflictException(
              'The linked Telegram history does not match the verified managed identity.',
            );
          const publishedAt = raw?.postDate ?? post.publishedAt;
          if (!publishedAt)
            throw new ConflictException(
              'The verified publication time is not available.',
            );
          await assertUnownedIdentity(
            tx,
            placement,
            rows.map((row) => row.id),
            post.telegramMessageIds,
            post.id,
          );
          applyPublication(data, placement, publishedAt, raw?.id ?? null);
        } else {
          throw new ConflictException(
            'The managed post has active or unresolved delivery work.',
          );
        }
        await operations.telegramPostGroupsService.attachAdvertisePostInTransaction(
          tx,
          workspaceId,
          placement.telegramChannelId,
          post.id,
          post.assignedMemberId,
        );
        data.managedPostId = post.id;
      }

      const changed = await tx.telegramAdSalePlacement.update({
        where: {
          id: placementId,
          workspaceId,
          telegramAdSaleId: saleId,
          ...localVersionWhere,
        },
        data,
        include: { paymentAllocations: { include: { payment: true } } },
      });
      didPublish = data.status === 'PUBLISHED';
      return changed;
    });
    if (didPublish) operations.notifyAdDeletionDueWorkChanged();
    return operations.mapPlacement(
      operations.appendPlacementFinancials(updated),
    ) as PlacementView;
  } catch (error) {
    if (isAdSalePlacementWriteConflict(error))
      throw new ConflictException(
        'Placement or post changed during attachment. Reload the deal.',
      );
    throw error;
  }
}
