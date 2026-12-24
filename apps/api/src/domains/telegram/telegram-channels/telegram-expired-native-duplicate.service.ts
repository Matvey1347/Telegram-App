import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { type Prisma, WorkspaceRole } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import {
  type TelegramScheduledMessage,
  TelegramMtprotoClient,
} from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS } from '../../../config/telegram-legacy-withdrawal-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramExpiredNativeDuplicateDto } from './telegram-expired-native-duplicate.dto';
import {
  originalSnapshot,
  withdrawalDigest,
} from './telegram-legacy-withdrawal-dispatch';

const operation = 'expired-native-duplicate';

function requireChange(count: number) {
  if (count !== 1)
    throw new ConflictException('The expired duplicate recovery changed.');
}

@Injectable()
export class TelegramExpiredNativeDuplicateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
    @Inject(TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS)
    private readonly approvals: ReadonlySet<string>,
  ) {}

  async preview(
    userId: string,
    channelId: string,
    postId: string,
    publishedId: string,
  ) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
    ]);
    const { preview } = await this.inspect(
      workspaceId,
      channelId,
      postId,
      publishedId,
    );
    return preview;
  }

  async withdraw(
    userId: string,
    channelId: string,
    postId: string,
    input: TelegramExpiredNativeDuplicateDto,
  ) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
    ]);
    const approvalDigest = withdrawalDigest([
      operation,
      workspaceId,
      channelId,
      postId,
      input.publishedId,
      input.expectedRevision,
      input.approvedFingerprint,
    ]);
    if (!this.approvals.has(approvalDigest))
      throw new ForbiddenException('This expired duplicate is not approved.');

    const {
      preview,
      scope,
      credentials,
      channel,
      ids,
      scheduledAt,
      original,
      published,
    } = await this.inspect(workspaceId, channelId, postId, input.publishedId);
    if (preview.approvalDigest !== approvalDigest)
      throw new ConflictException('The approved expired duplicate changed.');

    const owner = `expired-native-duplicate:${randomUUID()}`;
    const prepared = {
      operation,
      approvalDigest,
      publishedId: input.publishedId,
      publishedDate: published.date,
      operatorWithdrawal: {
        telegramUserId: preview.telegramUserId,
        telegramChatId: preview.telegramChatId,
        original,
      },
      outcome: 'PREPARED',
    } as Prisma.InputJsonObject;
    const dispatching = { ...prepared, outcome: 'DISPATCHING' };
    const acked = { ...prepared, outcome: 'ACKED' };
    const claimRevision = new Date();
    const identity = {
      ...scope,
      updatedAt: new Date(input.expectedRevision),
      scheduledAt,
      remoteImportKey: `message:${ids[0]}`,
      sourceId: preview.sourceId,
      telegramScheduledMessageIds: { equals: ids },
    } satisfies Prisma.TelegramManagedPostWhereInput;
    const owned = {
      ...identity,
      updatedAt: claimRevision,
      deliveryClaimOwner: owner,
    };
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.telegramManagedPost.updateMany({
        where: {
          ...identity,
          deliveryClaimOwner: null,
          legacyWithdrawal: { is: null },
        },
        data: {
          updatedAt: claimRevision,
          deliveryClaimOwner: owner,
          deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'),
        },
      });
      requireChange(claim.count);
      await tx.telegramManagedPostLegacyWithdrawal.create({
        data: {
          postId,
          managedPostId: postId,
          channelId,
          owner,
          evidence: prepared,
        },
      });
    });

    const transition = async (
      db: Prisma.TransactionClient,
      current: Prisma.InputJsonObject,
      next: Prisma.InputJsonObject,
    ) =>
      requireChange(
        (
          await db.telegramManagedPostLegacyWithdrawal.updateMany({
            where: { postId, owner, evidence: { equals: current } },
            data: { evidence: next },
          })
        ).count,
      );

    try {
      await this.mtproto.deleteScheduledPost({
        ...credentials,
        channel,
        messageIds: ids,
        verifyBeforeDelete: (queue) => {
          if (
            !isDeepStrictEqual(
              originalSnapshot(
                queue,
                ids,
                Math.floor(scheduledAt.getTime() / 1000),
              ),
              original,
            )
          )
            throw new ConflictException(
              'The expired scheduled message changed.',
            );
        },
        operatorWithdrawal: {
          expiredDuplicate: {
            scheduledAt,
            publishedId: input.publishedId,
            verifyPublished: (message) => {
              if (!isDeepStrictEqual(publishedSnapshot(message), published))
                throw new ConflictException(
                  'The preserved published message changed.',
                );
            },
          },
          telegramUserId: preview.telegramUserId,
          markDispatching: () =>
            this.prisma.$transaction(async (tx) => {
              requireChange(
                (
                  await tx.telegramManagedPost.updateMany({
                    where: owned,
                    data: { updatedAt: claimRevision },
                  })
                ).count,
              );
              await transition(tx, prepared, dispatching);
            }),
          recordNotDispatched: () =>
            transition(this.prisma, dispatching, prepared),
          recordDeletionAck: () => transition(this.prisma, dispatching, acked),
        },
      });
    } catch {
      throw new ConflictException(
        'Expired duplicate recovery requires reconciliation. The claim and journal were retained.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await transition(tx, acked, {
        ...acked,
        outcome: 'FINALIZED',
        verifiedAt: new Date().toISOString(),
      });
      requireChange(
        (
          await tx.telegramManagedPost.updateMany({
            where: owned,
            data: {
              status: 'FAILED',
              telegramRemoteStatus: 'MISSING',
              telegramScheduledMessageIds: [],
              scheduledAt: null,
              deliveryClaimOwner: null,
              deliveryClaimExpiresAt: null,
              lastTelegramSyncedAt: new Date(),
              lastTelegramSyncNote:
                'Expired duplicate withdrawn. The published Telegram copy was verified separately.',
            },
          })
        ).count,
      );
    });
    return { postId, publishedId: input.publishedId, status: 'withdrawn' };
  }

  private async inspect(
    workspaceId: string,
    channelId: string,
    postId: string,
    publishedId: string,
  ) {
    const scope = {
      id: postId,
      workspaceId,
      telegramChannelId: channelId,
      origin: 'TELEGRAM',
      status: 'SCHEDULED',
      sourceType: 'MTPROTO',
      telegramRemoteStatus: 'SCHEDULED',
      scheduledAt: { lte: new Date() },
      publishedAt: null,
      telegramMessageIds: { isEmpty: true },
      remoteImportKey: { not: null },
      publicationSlotId: null,
      deleteAfterHours: null,
      deleteAt: null,
      OR: [
        { telegramPost: { is: null } },
        { telegramPost: { is: { adSalePlacements: { none: {} } } } },
      ],
      adSalePlacements: { none: {} },
      botAdLink: { is: null },
      mutualPromotionDelivery: { is: null },
      postBatchDelivery: { is: null },
      nativeRecovery: { is: null },
      sendOperations: { none: {} },
      telegramChannel: { is: { isActive: true } },
    } satisfies Prisma.TelegramManagedPostWhereInput;
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: {
        ...scope,
        deliveryClaimOwner: null,
        legacyWithdrawal: { is: null },
      },
      include: {
        telegramChannel: { select: { telegramChatId: true, username: true } },
      },
    });
    if (
      !post?.scheduledAt ||
      !post.sourceId ||
      !post.telegramChannel.telegramChatId
    )
      throw new ConflictException(
        'No eligible expired native duplicate was found.',
      );
    const ids = post.telegramScheduledMessageIds;
    if (
      ids.length !== 1 ||
      !/^[1-9]\d{0,9}$/.test(ids[0]) ||
      !/^[1-9]\d{0,9}$/.test(publishedId) ||
      Number(ids[0]) > 2_147_483_647 ||
      Number(publishedId) > 2_147_483_647 ||
      ids[0] === publishedId
    )
      throw new ConflictException('A distinct published message is required.');
    if (post.remoteImportKey !== `message:${ids[0]}`)
      throw new ConflictException(
        'The canonical scheduled import key does not match.',
      );
    const overlap = await this.prisma.telegramManagedPost.findFirst({
      where: {
        id: { not: postId },
        workspaceId,
        telegramChannelId: channelId,
        telegramScheduledMessageIds: { hasSome: ids },
      },
      select: { id: true },
    });
    if (overlap)
      throw new ConflictException(
        'The scheduled message is shared by multiple posts.',
      );

    const account = await this.access.connectedAccount(
      workspaceId,
      channelId,
      post.sourceId,
    );
    if (!account.telegramUserId)
      throw new ConflictException(
        'The original Telegram sender is unavailable.',
      );
    const channel = this.access.mtprotoChannelReference(post.telegramChannel);
    const credentials = this.access.accountCredentials(account);
    const [queue, published] = await Promise.all([
      this.mtproto.getScheduledHistory({
        ...credentials,
        channel,
        requireDeletionAccess: true,
        cancellationIdentityForIds: ids,
      }),
      this.readPublished(credentials, channel, publishedId),
    ]);
    const scheduled = queue.find(({ id }) => id === ids[0]);
    const scheduledAt = post.scheduledAt;
    const original = originalSnapshot(
      queue,
      ids,
      Math.floor(scheduledAt.getTime() / 1000),
    );
    if (
      !scheduled?.text ||
      scheduled.text !== published.text ||
      !scheduled.cancellationContentIdentity ||
      scheduled.cancellationContentIdentity !== published.contentIdentity ||
      scheduled.groupedId ||
      published.groupedId ||
      Date.parse(published.date ?? '') < scheduledAt.getTime() ||
      Date.parse(published.date ?? '') - scheduledAt.getTime() > 5 * 60_000
    )
      throw new ConflictException(
        'The published message does not match the expired scheduled duplicate.',
      );
    const expectedRevision = post.updatedAt.toISOString();
    const approvedFingerprint = withdrawalDigest([
      post.sourceId,
      account.telegramUserId,
      channel.telegramChatId,
      original,
      published,
    ]);
    const approvalDigest = withdrawalDigest([
      operation,
      workspaceId,
      channelId,
      postId,
      publishedId,
      expectedRevision,
      approvedFingerprint,
    ]);
    const preview = {
      postId,
      publishedId,
      expectedRevision,
      approvedFingerprint,
      approvalDigest,
      sourceId: post.sourceId,
      telegramUserId: account.telegramUserId,
      telegramChatId: post.telegramChannel.telegramChatId,
    };
    return {
      preview,
      scope,
      credentials,
      channel,
      ids,
      scheduledAt,
      original,
      published,
    };
  }

  private async readPublished(
    credentials: ReturnType<TelegramChannelAccessService['accountCredentials']>,
    channel: ReturnType<
      TelegramChannelAccessService['mtprotoChannelReference']
    >,
    publishedId: string,
  ) {
    const message = await this.mtproto
      .getPublishedIdentity({
        ...credentials,
        channel,
        messageId: publishedId,
      })
      .catch(() => null);
    if (
      message?.id !== publishedId ||
      !message.cancellationIdentity ||
      !message.date ||
      !Number.isFinite(Date.parse(message.date))
    )
      throw new ConflictException(
        'The distinct published message could not be verified.',
      );
    return publishedSnapshot(message);
  }
}

function publishedSnapshot(message: TelegramScheduledMessage) {
  return {
    id: message.id,
    date: message.date,
    text: message.text,
    contentIdentity: message.cancellationContentIdentity,
    identity: message.cancellationIdentity,
    groupedId: message.groupedId,
  };
}
