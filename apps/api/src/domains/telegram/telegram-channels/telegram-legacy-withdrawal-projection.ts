import { ConflictException } from '@nestjs/common';
import { Prisma, type TelegramManagedPost } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { notifyManagedPostSchedulePersisted } from './managed-post-publication-wake';

export function legacyBotTarget(
  post: TelegramManagedPost,
  saved: {
    sourceId: string;
    text?: string;
    imageUrls?: string[];
    mediaItems?: Prisma.InputJsonArray;
    publishMode?: 'RICH_MESSAGE';
  },
) {
  return {
    ...saved,
    text: saved.text ?? post.text,
    imageUrls: saved.imageUrls ?? post.imageUrls,
    mediaItems:
      saved.mediaItems ??
      (Array.isArray(post.mediaItems) ? post.mediaItems : []),
  };
}

export async function projectLegacyWithdrawal(
  prisma: PrismaService,
  post: TelegramManagedPost,
  deadline: Date,
  owned: Prisma.TelegramManagedPostWhereInput,
  owner: string,
  receipt: Prisma.InputJsonObject,
  target: ReturnType<typeof legacyBotTarget>,
) {
  if (deadline.getTime() <= Date.now())
    throw new ConflictException(
      'The withdrawal cannot be projected into the original future slot.',
    );
  await prisma.$transaction(async (tx) => {
    const committed = await tx.telegramManagedPost.updateMany({
      where: {
        ...owned,
        scheduledAt: { equals: post.scheduledAt, gt: new Date() },
        legacyWithdrawal: { is: { owner, evidence: { equals: receipt } } },
      },
      data: {
        ...target,
        sourceType: 'BOT',
        botOnlySchedule: true,
        scheduleMode: 'LOCAL',
        telegramRemoteStatus: 'NONE',
        telegramScheduledMessageIds: [],
        deliveryClaimOwner: null,
        deliveryClaimExpiresAt: null,
        deliveryNextAttemptAt: null,
        lastError: null,
        lastTelegramSyncNote:
          'Operator confirmed the native withdrawal and verified the queue.',
        botApiConversionIntent: Prisma.DbNull,
      },
    });
    if (committed.count !== 1)
      throw new ConflictException(
        'The confirmed withdrawal requires reconciliation.',
      );
    await tx.telegramManagedPostLegacyWithdrawal.update({
      where: { postId: post.id },
      data: { evidence: { ...receipt, absenceVerified: true } },
    });
  });
  notifyManagedPostSchedulePersisted(undefined, post.scheduledAt ?? undefined);
  return {
    postId: post.id,
    scheduledAt: post.scheduledAt,
    publicationSlotId: post.publicationSlotId,
  };
}
