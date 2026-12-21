import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { WorkspaceRole, type Prisma } from '@prisma/client';
import type { TelegramScheduledMessage } from '@api/telegram/shared/mtproto/telegram-mtproto-client-types';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { ScheduledCancellationRejected } from '@api/telegram/shared/mtproto/telegram-scheduled-cancellation-ack';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS } from '../../../config/telegram-legacy-withdrawal-config';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  botApiConversionWhere,
  preflightBotApiConversion,
  savedBotApiConversionTarget,
} from './managed-post-bot-api-conversion';
import {
  legacyBotTarget,
  projectLegacyWithdrawal,
} from './telegram-legacy-withdrawal-projection';
import { resumeLegacyWithdrawal } from './telegram-legacy-withdrawal-resumption';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  LEGACY_NATIVE_CLAIM,
  type TelegramLegacyWithdrawalDto,
} from './telegram-legacy-withdrawal.dto';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

function originalSnapshot(
  queue: TelegramScheduledMessage[],
  ids: string[],
  planned: number,
) {
  const byId = new Map(queue.map((message) => [message.id, message]));
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    byId.size !== queue.length
  )
    throw new ConflictException('The original scheduled IDs are ambiguous.');
  return ids.map((id) => {
    const message = byId.get(id);
    if (
      !message?.date ||
      !message.cancellationPayload ||
      Math.floor(new Date(message.date).getTime() / 1000) !== planned
    )
      throw new ConflictException(
        'The original scheduled message cannot be verified.',
      );
    return { id, date: message.date, payload: message.cancellationPayload };
  });
}

@Injectable()
export class TelegramLegacyWithdrawalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtproto: TelegramMtprotoClient,
    private readonly sources: TelegramSourceAccessService,
    private readonly presentation: TelegramManagedPostPresentationService,
    private readonly revisions: TelegramManagedPostRevisionStore,
    @Inject(TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS)
    private readonly approvals: ReadonlySet<string>,
  ) {}

  async preview(userId: string, channelId: string, postId: string) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
    ]);
    return (await this.inspect(workspaceId, channelId, postId)).preview;
  }

  async withdraw(
    userId: string,
    channelId: string,
    postId: string,
    input: TelegramLegacyWithdrawalDto,
  ) {
    const { workspaceId } = await this.workspace.requireWorkspaceRole(userId, [
      WorkspaceRole.owner,
    ]);
    const approvalDigest = digest([
      workspaceId,
      channelId,
      postId,
      input.expectedClaim,
      input.expectedTelegramUserId,
      input.expectedRevision,
      input.approvedFingerprint,
    ]);
    if (!this.approvals.has(approvalDigest))
      throw new ForbiddenException(
        'This exact legacy withdrawal is not approved.',
      );

    const resumed = await resumeLegacyWithdrawal(
      this.prisma,
      this.access,
      this.mtproto,
      workspaceId,
      channelId,
      postId,
      approvalDigest,
      input,
    );
    if (resumed) return resumed;

    const { post, eligible, account, channel, deadline, preview } =
      await this.inspect(workspaceId, channelId, postId);
    if (
      input.expectedClaim !== preview.expectedClaim ||
      input.expectedTelegramUserId !== preview.telegramUserId ||
      input.expectedRevision !== preview.expectedRevision ||
      input.approvedFingerprint !== preview.approvedFingerprint
    )
      throw new ConflictException(
        'The approved legacy withdrawal snapshot changed.',
      );

    const savedTarget = savedBotApiConversionTarget(
      post.botApiConversionIntent,
    );
    await preflightBotApiConversion(
      post,
      post.telegramChannel,
      (await this.sources.sourcesForChannel(workspaceId, channelId)).filter(
        (source) => source.sourceId === savedTarget.sourceId,
      ),
      this.access,
      this.presentation,
      {
        text: savedTarget.text,
        media: savedTarget.mediaItems,
        savedIntent: savedTarget,
      },
    );

    const target = legacyBotTarget(post, savedTarget);
    const owner = `native-cancel:operator:${randomUUID()}`;
    const claimedRevision = new Date();
    const prepared = {
      target,
      operatorWithdrawal: { ...preview, approvedBy: userId },
      claimedRevision: claimedRevision.toISOString(),
      outcome: 'PREPARED',
    };
    const dispatching = { ...prepared, outcome: 'DISPATCHING' };
    const transition = async (
      before: Prisma.InputJsonObject,
      after: Prisma.InputJsonObject,
    ) => {
      const result =
        await this.prisma.telegramManagedPostLegacyWithdrawal.updateMany({
          where: { postId, owner, evidence: { equals: before } },
          data: { evidence: after },
        });
      if (result.count !== 1)
        throw new ConflictException('The withdrawal journal changed.');
    };
    const exactSchedule: Prisma.TelegramManagedPostWhereInput = {
      ...eligible,
      publicationSlotId: post.publicationSlotId,
      scheduledAt: post.scheduledAt,
      sourceId: post.sourceId,
      telegramScheduledMessageIds: { equals: post.telegramScheduledMessageIds },
      telegramChannel: {
        is: { isActive: true, telegramChatId: preview.telegramChatId },
      },
    };
    const owned = {
      ...exactSchedule,
      deliveryClaimOwner: owner,
      updatedAt: claimedRevision,
      botApiConversionIntent: { equals: savedTarget },
    };
    let acknowledged: Prisma.InputJsonObject | undefined;
    try {
      await this.mtproto.deleteScheduledPost({
        ...this.access.accountCredentials(account),
        channel,
        messageIds: post.telegramScheduledMessageIds,
        scheduleAt: deadline,
        beforeDelete: async () => {
          await this.prisma.$transaction(async (tx) => {
            const claim = await tx.telegramManagedPost.updateMany({
              where: {
                ...exactSchedule,
                updatedAt: post.updatedAt,
                deliveryClaimOwner: input.expectedClaim,
                botApiConversionIntent: { equals: savedTarget },
                legacyWithdrawal: { is: null },
              },
              data: { deliveryClaimOwner: owner, updatedAt: claimedRevision },
            });
            if (claim.count !== 1)
              throw new ConflictException(
                'The legacy cancellation claim changed.',
              );
            await tx.telegramManagedPostLegacyWithdrawal.create({
              data: { postId, owner, evidence: prepared },
            });
            await this.revisions.createManagedPostRevision(
              tx,
              post,
              'before_update',
              userId,
            );
          });
        },
        verifyBeforeDelete: (queue) => {
          const snapshot = originalSnapshot(
            queue,
            post.telegramScheduledMessageIds,
            deadline.getTime() / 1000,
          );
          if (digest(snapshot) !== digest(preview.original))
            throw new ConflictException(
              'The original Telegram snapshot changed before deletion.',
            );
        },
        operatorWithdrawal: {
          telegramUserId: preview.telegramUserId,
          markDispatching: () => transition(prepared, dispatching),
          markNotDispatched: () => transition(dispatching, prepared),
          recordDeletionAck: async () => {
            const receipt = {
              ...prepared,
              outcome: 'ACKED',
              receipt: {
                peer: preview.telegramChatId,
                scheduledIds: post.telegramScheduledMessageIds,
                receivedAt: new Date().toISOString(),
                sentMessagesPresent: false,
              },
            };
            await transition(dispatching, receipt);
            acknowledged = receipt;
          },
        },
      });
    } catch (error) {
      if (error instanceof ScheduledCancellationRejected)
        await transition(dispatching, {
          ...prepared,
          outcome: 'REJECTED',
          receipt: {
            code: 'CHAT_ADMIN_REQUIRED',
            receivedAt: new Date().toISOString(),
          },
        });
      throw new ConflictException(
        'Telegram withdrawal could not be confirmed. Verify the retained claim and intent.',
      );
    }

    if (!acknowledged)
      throw new ConflictException(
        'The withdrawal has no durable acknowledgement.',
      );
    return projectLegacyWithdrawal(
      this.prisma,
      post,
      deadline,
      owned,
      owner,
      acknowledged,
      target,
    );
  }

  private async inspect(
    workspaceId: string,
    channelId: string,
    postId: string,
  ) {
    const eligible = {
      ...botApiConversionWhere(workspaceId, channelId),
      id: postId,
      origin: 'SYSTEM' as const,
      remoteImportKey: null,
      sendOperations: { none: {} },
      nativeRecovery: { is: null },
      deliveryClaimExpiresAt: new Date('9999-12-31T00:00:00Z'),
    };
    const post = await this.prisma.telegramManagedPost.findFirst({
      where: {
        ...eligible,
        legacyWithdrawal: { is: null },
        telegramChannel: { is: { isActive: true } },
      },
      include: {
        telegramChannel: { select: { telegramChatId: true, username: true } },
      },
    });
    if (
      !post?.deliveryClaimOwner ||
      !LEGACY_NATIVE_CLAIM.test(post.deliveryClaimOwner) ||
      !post.scheduledAt ||
      !post.sourceId ||
      !post.telegramChannel.telegramChatId
    )
      throw new ConflictException(
        'No eligible legacy cancellation claim exists for this post.',
      );
    const deadline = new Date(
      Math.floor(post.scheduledAt.getTime() / 1000) * 1000,
    );
    if (deadline.getTime() <= Date.now())
      throw new ConflictException(
        'The original Telegram publication time has elapsed.',
      );
    if (
      await this.prisma.telegramManagedPost.findFirst({
        where: {
          workspaceId,
          telegramChannelId: channelId,
          id: { not: postId },
          telegramScheduledMessageIds: {
            hasSome: post.telegramScheduledMessageIds,
          },
        },
        select: { id: true },
      })
    )
      throw new ConflictException(
        'Original Telegram scheduled IDs are shared by multiple posts.',
      );

    const account = await this.access.connectedAccount(
      workspaceId,
      channelId,
      post.sourceId,
    );
    if (!account.telegramUserId)
      throw new ConflictException(
        'The original Telegram account identity is missing.',
      );
    const channel = this.access.mtprotoChannelReference(post.telegramChannel);
    const queue = await this.mtproto
      .getScheduledHistory({
        ...this.access.accountCredentials(account),
        channel,
        requireDeletionAccess: true,
        cancellationIdentityForIds: post.telegramScheduledMessageIds,
      })
      .catch(() => {
        throw new ConflictException(
          'Could not read the schedule of the original Telegram sender.',
        );
      });
    const original = originalSnapshot(
      queue,
      post.telegramScheduledMessageIds,
      deadline.getTime() / 1000,
    );
    const expectedClaim = post.deliveryClaimOwner;
    const expectedRevision = post.updatedAt.toISOString();
    const approvedFingerprint = digest([
      post.sourceId,
      account.telegramUserId,
      channel.telegramChatId,
      original,
    ]);
    const preview = {
      postId,
      expectedClaim,
      expectedRevision,
      approvedFingerprint,
      original,
      originalSourceId: post.sourceId,
      telegramUserId: account.telegramUserId,
      telegramChatId: post.telegramChannel.telegramChatId,
      scheduledAt: post.scheduledAt.toISOString(),
      publicationSlotId: post.publicationSlotId,
      approvalDigest: digest([
        workspaceId,
        channelId,
        postId,
        expectedClaim,
        account.telegramUserId,
        expectedRevision,
        approvedFingerprint,
      ]),
    };
    return { post, eligible, account, channel, deadline, preview };
  }
}
