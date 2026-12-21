import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  savedBotApiConversionTarget,
  botApiConversionWhere,
} from './managed-post-bot-api-conversion';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  legacyBotTarget,
  projectLegacyWithdrawal,
} from './telegram-legacy-withdrawal-projection';
import type { TelegramLegacyWithdrawalDto } from './telegram-legacy-withdrawal.dto';

function object(
  value: Prisma.JsonValue | undefined,
): Prisma.JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : undefined;
}

export async function resumeLegacyWithdrawal(
  prisma: PrismaService,
  access: TelegramChannelAccessService,
  mtproto: TelegramMtprotoClient,
  workspaceId: string,
  channelId: string,
  postId: string,
  approvalDigest: string,
  input: TelegramLegacyWithdrawalDto,
) {
  const post = await prisma.telegramManagedPost.findFirst({
    where: { workspaceId, telegramChannelId: channelId, id: postId },
    include: {
      legacyWithdrawal: true,
      telegramChannel: { select: { telegramChatId: true, username: true } },
    },
  });
  const journal = post?.legacyWithdrawal;
  if (!journal) return;
  const evidence = object(journal.evidence);
  const review = object(evidence?.operatorWithdrawal);
  if (
    !post?.sourceId ||
    !post.scheduledAt ||
    !post.telegramChannel.telegramChatId ||
    !evidence ||
    review?.approvalDigest !== approvalDigest ||
    evidence.absenceVerified ||
    evidence.claimedRevision !== post.updatedAt.toISOString() ||
    post.deliveryClaimOwner !== journal.owner ||
    !journal.owner.startsWith('native-cancel:operator:') ||
    review.originalSourceId !== post.sourceId ||
    review.telegramUserId !== input.expectedTelegramUserId ||
    review.telegramChatId !== post.telegramChannel.telegramChatId ||
    review.scheduledAt !== post.scheduledAt.toISOString() ||
    review.publicationSlotId !== post.publicationSlotId
  )
    throw new ConflictException(
      'The operator withdrawal claim cannot be resumed.',
    );

  const deadline = new Date(
    Math.floor(post.scheduledAt.getTime() / 1000) * 1000,
  );
  if (deadline.getTime() <= Date.now())
    throw new ConflictException(
      'The original Telegram publication time has elapsed.',
    );
  const saved = savedBotApiConversionTarget(post.botApiConversionIntent);
  const target = legacyBotTarget(post, saved);
  if (!isDeepStrictEqual(evidence.target, target))
    throw new ConflictException('The prepared Bot API payload changed.');
  const owned: Prisma.TelegramManagedPostWhereInput = {
    ...botApiConversionWhere(workspaceId, channelId),
    id: postId,
    origin: 'SYSTEM',
    remoteImportKey: null,
    sendOperations: { none: {} },
    nativeRecovery: { is: null },
    scheduledAt: post.scheduledAt,
    publicationSlotId: post.publicationSlotId,
    telegramScheduledMessageIds: { equals: post.telegramScheduledMessageIds },
    sourceId: post.sourceId,
    updatedAt: post.updatedAt,
    deliveryClaimOwner: journal.owner,
    deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'),
    telegramChannel: {
      is: {
        isActive: true,
        telegramChatId: post.telegramChannel.telegramChatId,
      },
    },
    botApiConversionIntent: { equals: saved },
  };

  if (evidence.outcome === 'PREPARED') {
    // Deleting this exact PREPARED journal races the transport's PREPARED -> DISPATCHING CAS.
    await prisma.$transaction(async (tx) => {
      const removed = await tx.telegramManagedPostLegacyWithdrawal.deleteMany({
        where: { postId, owner: journal.owner, evidence: { equals: evidence } },
      });
      if (removed.count !== 1)
        throw new ConflictException(
          'The withdrawal may already be in progress.',
        );
      const restored = await tx.telegramManagedPost.updateMany({
        where: owned,
        data: {
          deliveryClaimOwner: input.expectedClaim,
          updatedAt: new Date(),
        },
      });
      if (restored.count !== 1)
        throw new ConflictException(
          'The original cancellation claim could not be restored.',
        );
    });
    return { postId, state: 'PREDELETE_RESTORED' as const };
  }

  const receipt = object(evidence.receipt);
  if (
    evidence.outcome !== 'ACKED' ||
    receipt?.peer !== post.telegramChannel.telegramChatId ||
    receipt.sentMessagesPresent !== false ||
    !isDeepStrictEqual(receipt.scheduledIds, post.telegramScheduledMessageIds)
  )
    throw new ConflictException(
      'The withdrawal has no exact acknowledgement and remains fenced.',
    );

  const account = await access.connectedAccount(
    workspaceId,
    channelId,
    post.sourceId,
  );
  if (account.telegramUserId !== input.expectedTelegramUserId)
    throw new ConflictException('The original Telegram sender changed.');
  const queue = await mtproto
    .getScheduledHistory({
      ...access.accountCredentials(account),
      channel: access.mtprotoChannelReference(post.telegramChannel),
      expectedTelegramUserId: input.expectedTelegramUserId,
      requireDeletionAccess: true,
    })
    .catch(() => {
      throw new ConflictException(
        'The acknowledged withdrawal could not be verified in the original queue.',
      );
    });
  if (
    queue.some((message) =>
      post.telegramScheduledMessageIds.includes(message.id),
    )
  )
    throw new ConflictException(
      'An acknowledged original ID is still visible.',
    );
  return projectLegacyWithdrawal(
    prisma,
    post,
    deadline,
    owned,
    journal.owner,
    evidence,
    target,
  );
}
