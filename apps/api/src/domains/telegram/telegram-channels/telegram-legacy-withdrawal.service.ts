import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { WorkspaceRole, type Prisma } from '@prisma/client';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS } from '../../../config/telegram-legacy-withdrawal-config';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  botApiConversionWhere,
  preflightBotApiConversion,
  savedBotApiConversionTarget,
} from './managed-post-bot-api-conversion';
import { legacyBotTarget } from './telegram-legacy-withdrawal-projection';
import {
  dispatchPreparedLegacyWithdrawal,
  originalSnapshot,
  withdrawalDigest,
} from './telegram-legacy-withdrawal-dispatch';
import { resumeLegacyWithdrawal } from './telegram-legacy-withdrawal-resumption';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  LEGACY_NATIVE_CLAIM,
  type TelegramLegacyWithdrawalDto,
} from './telegram-legacy-withdrawal.dto';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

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
    const approvalDigest = withdrawalDigest([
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
      (post, saved) => this.preflight(post, saved),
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
    await this.preflight(post, savedTarget);

    const target = legacyBotTarget(post, savedTarget);
    const owner = `native-cancel:operator:${randomUUID()}`;
    const claimedRevision = new Date();
    const prepared = {
      target,
      operatorWithdrawal: { ...preview, approvedBy: userId },
      claimedRevision: claimedRevision.toISOString(),
      outcome: 'PREPARED',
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
    return dispatchPreparedLegacyWithdrawal(this.prisma, this.mtproto, {
      post,
      owner,
      owned,
      claimedRevision,
      deadline,
      prepared,
      target,
      original: preview.original,
      approvedFingerprint: preview.approvedFingerprint,
      telegramUserId: preview.telegramUserId,
      telegramChatId: preview.telegramChatId,
      credentials: this.access.accountCredentials(account),
      channel,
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
            data: {
              postId,
              managedPostId: postId,
              channelId,
              owner,
              evidence: prepared,
            },
          });
          await this.revisions.createManagedPostRevision(
            tx,
            post,
            'before_update',
            userId,
          );
        });
      },
    });
  }

  private async preflight(
    post: Prisma.TelegramManagedPostGetPayload<{
      include: {
        telegramChannel: { select: { telegramChatId: true; username: true } };
      };
    }>,
    savedTarget: ReturnType<typeof savedBotApiConversionTarget>,
  ) {
    await preflightBotApiConversion(
      post,
      post.telegramChannel,
      (
        await this.sources.sourcesForChannel(
          post.workspaceId,
          post.telegramChannelId,
        )
      ).filter((source) => source.sourceId === savedTarget.sourceId),
      this.access,
      this.presentation,
      {
        text: savedTarget.text,
        media: savedTarget.mediaItems,
        savedIntent: savedTarget,
      },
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
    const approvedFingerprint = withdrawalDigest([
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
      approvalDigest: withdrawalDigest([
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
