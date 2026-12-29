import { ConflictException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import type { Prisma, TelegramManagedPost } from '@prisma/client';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import {
  nativePostContentMatch,
  ordinaryScheduledPostWhere,
} from './telegram-managed-post-rescheduler-repair';

export const missingDraftNote =
  'Confirmed missing native schedule returned to draft without Telegram changes.';
const maxReplacementCandidates = 500;

type NativePost = TelegramManagedPost & {
  telegramChannel: Parameters<
    TelegramChannelAccessService['mtprotoChannelReference']
  >[0];
};

/** Read fresh evidence before admitting any local change. */
export async function verifyMissingNativeDraft(
  post: NativePost,
  access: TelegramChannelAccessService,
  mtproto: TelegramMtprotoClient,
) {
  if (
    post.scheduleMode !== 'TELEGRAM_NATIVE' ||
    post.telegramRemoteStatus !== 'MISSING' ||
    post.sourceType !== 'MTPROTO' ||
    !post.sourceId ||
    !post.scheduledAt ||
    !post.telegramScheduledMessageIds.length ||
    post.deliveryClaimOwner ||
    post.deliveryAttemptCount ||
    post.scheduleTargetAt ||
    post.publishedAt ||
    post.telegramMessageIds.length
  )
    throw new ConflictException(
      'Post has no eligible confirmed-missing native schedule.',
    );

  await assertAbsentFromTelegram(post, access, mtproto);
}

/** The original sender's queue and the channel history hold neither the message nor its content. */
export async function assertAbsentFromTelegram(
  post: NativePost,
  access: TelegramChannelAccessService,
  mtproto: TelegramMtprotoClient,
) {
  const matchesContent = nativePostContentMatch(
    normalizeManagedPostMarkup(post.text ?? ''),
  );
  try {
    const account = await access.connectedAccount(
      post.workspaceId,
      post.telegramChannelId,
      post.sourceId!,
    );
    const channel = access.mtprotoChannelReference(post.telegramChannel);
    const credentials = access.accountCredentials(account);
    const queue = await mtproto.getScheduledHistory({
      ...credentials,
      channel,
    });
    if (
      queue.some(
        (message) =>
          post.telegramScheduledMessageIds.includes(message.id) ||
          matchesContent(message),
      )
    )
      throw new ConflictException(
        'A matching message is still scheduled in Telegram.',
      );
    const history = await mtproto.getManagedPostMessages({
      ...credentials,
      channel,
      publishedMessageIds: [],
      scheduledMessageIds: [],
      recentPublishedFrom: post.createdAt,
      recentPublishedUntil: new Date(),
    });
    if (!history.recentPublishedComplete)
      throw new ConflictException(
        'Telegram publication history is incomplete.',
      );
    if (history.recentPublished.some(matchesContent))
      throw new ConflictException(
        'A possible publication exists in Telegram history.',
      );
  } catch (error) {
    if (error instanceof ConflictException) throw error;
    throw new ConflictException(
      'Could not verify the original Telegram sender queue and history.',
    );
  }
}

export async function missingNativeDraftGuard(
  tx: Prisma.TransactionClient,
  post: TelegramManagedPost,
  verifiedPublishedPostId?: string,
  allowFutureScheduled = false,
) {
  const candidates = await tx.telegramManagedPost.findMany({
    where: {
      workspaceId: post.workspaceId,
      telegramChannelId: post.telegramChannelId,
      id: {
        notIn: verifiedPublishedPostId
          ? [post.id, verifiedPublishedPostId]
          : [post.id],
      },
      OR: [
        { status: { in: ['DRAFT', 'SCHEDULED', 'PUBLISHING'] } },
        { status: 'PUBLISHED', publishedAt: { gte: post.createdAt } },
        {
          status: 'FAILED',
          OR: [
            { telegramRemoteStatus: 'UNKNOWN' },
            { deliveryClaimOwner: { not: null } },
            { sendOperations: { some: {} } },
            {
              nativeRecovery: {
                is: { status: { in: ['PREPARED', 'STARTED', 'UNKNOWN'] } },
              },
            },
          ],
        },
      ],
    },
    select: { text: true, imageUrls: true, mediaItems: true },
    take: maxReplacementCandidates + 1,
  });
  if (candidates.length > maxReplacementCandidates)
    throw new ConflictException(
      'Too many candidate drafts and replacements to verify safely.',
    );
  const text = normalizeManagedPostMarkup(post.text ?? '');
  const media = normalizeTelegramPostMediaItems(
    post.mediaItems,
    post.imageUrls,
  );
  if (
    candidates.some(
      (candidate) =>
        normalizeManagedPostMarkup(candidate.text ?? '') === text &&
        (Boolean(text) ||
          !allowFutureScheduled ||
          isDeepStrictEqual(
            media,
            normalizeTelegramPostMediaItems(
              candidate.mediaItems,
              candidate.imageUrls,
            ),
          )),
    )
  )
    throw new ConflictException(
      'A matching draft, replacement or publication already exists.',
    );

  return {
    ...ordinaryScheduledPostWhere(post.workspaceId, post.telegramChannelId),
    id: post.id,
    status: post.status,
    updatedAt: post.updatedAt,
    origin: 'SYSTEM',
    scheduleMode: 'TELEGRAM_NATIVE',
    telegramRemoteStatus: allowFutureScheduled
      ? post.telegramRemoteStatus
      : 'MISSING',
    scheduledAt: post.scheduledAt,
    sourceId: post.sourceId,
    sourceType: 'MTPROTO',
    telegramScheduledMessageIds: { equals: post.telegramScheduledMessageIds },
    telegramLinkSource: 'AUTO',
    telegramPostId: null,
    telegramMessageIds: { isEmpty: true },
    telegramMessageUrls: { isEmpty: true },
    publishedAt: null,
    deliveryClaimOwner: null,
    deliveryClaimExpiresAt: null,
    deliveryAttemptCount: 0,
    deliveryNextAttemptAt: null,
    scheduleTargetAt: null,
    scheduleAdmission: { is: null },
    nativeRecovery: { is: null },
    sendOperations: { none: {} },
  } satisfies Prisma.TelegramManagedPostWhereInput;
}
