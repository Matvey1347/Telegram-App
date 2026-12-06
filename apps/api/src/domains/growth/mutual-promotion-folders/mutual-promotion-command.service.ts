import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MutualPromotionWorkKind, type Prisma } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import type {
  CreateMutualPromotionFolderDto,
  CreateMutualPromotionPostDto,
  UpdateMutualPromotionFolderDto,
  UpdateMutualPromotionFolderTitleDto,
  UpdateMutualPromotionPostDto,
} from './dto';
import { MutualPromotionReadService } from './mutual-promotion-read.service';
import { MutualPromotionActivationService } from './mutual-promotion-activation.service';
import { MutualPromotionExpenseService } from './mutual-promotion-expense.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { financeAuthorizationTestFallback } from '../../finance/finance-authorization-test-fallback';
import { MutualPromotionValidationService } from './mutual-promotion-validation.service';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { TelegramInviteLinkRegistrationService } from '../../telegram/telegram-channels/telegram-invite-link-registration.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import {
  mutualPromotionFolderTitle,
  mutualPromotionImportedPostCount,
  mutualPromotionPostContent,
  mutualPromotionPostData,
  validateMutualPromotionPostTime,
} from './mutual-promotion-input';

const unresolvedFolderPost = {
  OR: [
    { status: 'PUBLISHING' },
    { telegramRemoteStatus: 'UNKNOWN' },
    { deliveryClaimOwner: { not: null } },
    { scheduleAdmission: { isNot: null } },
    {
      nativeRecovery: {
        is: { status: { in: ['PREPARED', 'STARTED', 'UNKNOWN'] } },
      },
    },
    { sendOperations: { some: { status: { in: ['STARTED', 'UNKNOWN'] } } } },
    {
      telegramRemoteStatus: { not: 'AUTO_DELETED' },
      sendOperations: { some: { status: 'ACKED' } },
      OR: [
        { status: { not: 'PUBLISHED' } },
        { telegramMessageIds: { isEmpty: true } },
      ],
    },
    {
      telegramRemoteStatus: { not: 'AUTO_DELETED' },
      telegramMessageIds: { isEmpty: true },
      telegramScheduledMessageIds: { isEmpty: true },
      nativeRecovery: { is: { status: 'ACKED' } },
    },
  ],
} satisfies Prisma.TelegramManagedPostWhereInput;

@Injectable()
export class MutualPromotionCommandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly expenses: MutualPromotionExpenseService,
    private readonly activation: MutualPromotionActivationService,
    private readonly validation: MutualPromotionValidationService,
    private readonly read: MutualPromotionReadService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
    private readonly authorization: WorkspaceAuthorizationService = financeAuthorizationTestFallback(
      workspaceService,
    ),
    private readonly inviteLinkRegistration?: TelegramInviteLinkRegistrationService,
    private readonly telegramChannels?: TelegramChannelsService,
  ) {}

  async refreshInviteLinkData(userId: string, folderId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const participants =
      await this.prisma.mutualPromotionFolderParticipant.findMany({
        where: { folderId, workspaceId },
        select: {
          id: true,
          telegramChannelId: true,
          role: true,
          baselineCapturedAt: true,
          inviteLink: { select: { url: true } },
          folder: { select: { startsAt: true, status: true } },
        },
      });
    if (!participants.length) {
      throw new NotFoundException('Mutual-promotion folder not found');
    }
    if (!this.inviteLinkRegistration) {
      throw new NotFoundException('Invite-link refresh is unavailable');
    }
    for (const participant of participants) {
      const refreshed = await this.inviteLinkRegistration.register(
        userId,
        participant.telegramChannelId,
        participant.inviteLink.url,
        participant.folder.status === 'ACTIVE'
          ? { from: participant.folder.startsAt, until: new Date() }
          : undefined,
      );
      // Older paid-only folders became ACTIVE before their start counters were
      // captured. Restore only the missing baseline: historical joined users
      // are counted by Telegram for the folder interval. The historical
      // pending baseline is not reconstructible from the current queue.
      if (
        participant.role === 'PAID' &&
        participant.folder.status === 'ACTIVE' &&
        !participant.baselineCapturedAt &&
        refreshed.currentJoinedCount != null &&
        refreshed.joinedWithinPeriod != null
      ) {
        await this.prisma.mutualPromotionFolderParticipant.updateMany({
          where: { id: participant.id, baselineCapturedAt: null, inviteJoinedAtStart: null },
          data: {
            inviteJoinedAtStart: Math.max(
              0,
              refreshed.currentJoinedCount -
                refreshed.joinedWithinPeriod,
            ),
            baselineCapturedAt: participant.folder.startsAt,
          },
        });
      }
    }
    return this.read.detailForWorkspace(workspaceId, folderId);
  }

  async create(userId: string, dto: CreateMutualPromotionFolderDto) {
    if (
      dto.expenseAllocation ||
      dto.participants.some((item) => item.expense)
    ) {
      await this.authorization.require(userId, 'finance.create');
    }
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    const { startsAt, endsAt } = this.validation.parseInterval(
      dto.startsAt,
      dto.endsAt,
    );
    const assignedMemberId = await this.resolveAssignee(
      membership.workspaceId,
      dto.assignedMemberId,
    );
    const paidOnly = dto.participants.every(
      (participant) => participant.role === 'PAID',
    );
    const now = new Date();
    const scheduledPaidOnly = paidOnly && startsAt > now;
    const activatedAt = paidOnly && !scheduledPaidOnly ? now : null;
    const folder = await this.prisma.$transaction(async (tx) => {
      await this.validation.lockInviteLinks(
        tx,
        dto.participants.map((item) => item.inviteLinkId),
      );
      await this.validation.validateParticipants(tx, {
        workspaceId: membership.workspaceId,
        startsAt,
        endsAt,
        participants: dto.participants,
      });
      const created = await tx.mutualPromotionFolder.create({
        data: {
          workspaceId: membership.workspaceId,
          title: mutualPromotionFolderTitle(dto.title),
          titleTemplate: dto.titleTemplate?.trim() || null,
          startsAt,
          endsAt,
          notes: dto.notes?.trim() || null,
          assignedMemberId,
          createdByUserId: userId,
          status: paidOnly
            ? scheduledPaidOnly
              ? 'SCHEDULED'
              : 'ACTIVE'
            : 'DRAFT',
          activatedAt,
          nextDueAt: paidOnly ? (scheduledPaidOnly ? startsAt : endsAt) : null,
        },
      });
      await this.expenses.createForFolder(
        tx,
        {
          id: created.id,
          workspaceId: membership.workspaceId,
          title: created.title,
          startsAt: created.startsAt,
          assignedMemberId: created.assignedMemberId,
          captureInviteBaseline: paidOnly && !scheduledPaidOnly,
        },
        dto.participants,
        dto.expenseAllocation,
      );
      if (scheduledPaidOnly) {
        await tx.mutualPromotionWorkItem.createMany({
          data: [
            {
              workspaceId: membership.workspaceId,
              folderId: created.id,
              kind: MutualPromotionWorkKind.CAPTURE_START_BASELINE,
              idempotencyKey: `mutual-promotion:${created.id}:start`,
              dueAt: startsAt,
              nextAttemptAt: startsAt,
            },
            {
              workspaceId: membership.workspaceId,
              folderId: created.id,
              kind: MutualPromotionWorkKind.FINISH_FOLDER,
              idempotencyKey: `mutual-promotion:${created.id}:finish`,
              dueAt: endsAt,
              nextAttemptAt: endsAt,
            },
          ],
        });
      }
      return created;
    });
    return this.read.detailForWorkspace(membership.workspaceId, folder.id);
  }

  async update(
    userId: string,
    folderId: string,
    dto: UpdateMutualPromotionFolderDto,
  ) {
    const createsExpenses = Boolean(
      dto.expenseAllocation || dto.participants.some((item) => item.expense),
    );
    if (createsExpenses) {
      await this.authorization.require(userId, 'finance.create');
    }
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const { startsAt, endsAt } = this.validation.parseInterval(
      dto.startsAt,
      dto.endsAt,
    );
    const assignedMemberId = await this.resolveAssignee(
      workspaceId,
      dto.assignedMemberId,
    );
    await this.prisma.$transaction(async (tx) => {
      await this.validation.lockFolder(tx, folderId);
      const current = await this.validation.requireFolder(
        workspaceId,
        folderId,
        tx,
      );
      this.validation.requireDraft(current.status);
      await this.validation.lockInviteLinks(
        tx,
        dto.participants.map((item) => item.inviteLinkId),
      );
      await this.validation.validateParticipants(tx, {
        workspaceId,
        folderId,
        startsAt,
        endsAt,
        participants: dto.participants,
      });
      const old = await tx.mutualPromotionFolderParticipant.findMany({
        where: { folderId, workspaceId },
        select: { id: true },
      });
      const oldParticipantIds = old.map((row) => row.id);
      if (oldParticipantIds.length) {
        if (!createsExpenses) {
          const existingExpense = await tx.transaction.findFirst({
            where: {
              workspaceId,
              mutualPromotionParticipantId: { in: oldParticipantIds },
            },
            select: { id: true },
          });
          if (existingExpense) {
            await this.authorization.require(userId, 'finance.create');
          }
        }
        await tx.transaction.deleteMany({
          where: {
            workspaceId,
            mutualPromotionParticipantId: { in: oldParticipantIds },
          },
        });
      }
      await tx.mutualPromotionFolderParticipant.deleteMany({
        where: { folderId },
      });
      await tx.mutualPromotionFolder.update({
        where: { id: folderId },
        data: {
          title: mutualPromotionFolderTitle(dto.title),
          titleTemplate: dto.titleTemplate?.trim() || null,
          startsAt,
          endsAt,
          notes: dto.notes?.trim() || null,
          assignedMemberId,
        },
      });
      await this.expenses.createForFolder(
        tx,
        {
          id: folderId,
          workspaceId,
          title: mutualPromotionFolderTitle(dto.title),
          startsAt,
          assignedMemberId,
        },
        dto.participants,
        dto.expenseAllocation,
      );
      const invalidPosts = await tx.mutualPromotionFolderPost.count({
        where: {
          folderId,
          OR: [
            { scheduledAt: { lt: startsAt } },
            { scheduledAt: { gte: endsAt } },
          ],
        },
      });
      if (invalidPosts) {
        throw new BadRequestException(
          'Every post time must stay inside the folder interval',
        );
      }
    });
    return this.read.detailForWorkspace(workspaceId, folderId);
  }

  async updateTitle(
    userId: string,
    folderId: string,
    dto: UpdateMutualPromotionFolderTitleDto,
  ) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const title = mutualPromotionFolderTitle(dto.title);
    const activeDeliveries = await this.prisma.$transaction(async (tx) => {
      await this.validation.lockFolder(tx, folderId);
      await this.validation.requireFolder(workspaceId, folderId, tx);
      await tx.mutualPromotionFolder.update({
        where: { id: folderId },
        data: {
          title,
          titleTemplate: dto.titleTemplate?.trim() || null,
        },
      });
    });
    return this.read.detailForWorkspace(workspaceId, folderId);
  }

  async addPost(
    userId: string,
    folderId: string,
    dto: CreateMutualPromotionPostDto,
  ) {
    if (!dto.posts.length) {
      throw new BadRequestException('At least one post is required');
    }
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    await this.prisma.$transaction(async (tx) => {
      await this.validation.lockFolder(tx, folderId);
      const folder = await this.validation.requireFolder(
        workspaceId,
        folderId,
        tx,
      );
      this.validation.requireDraft(folder.status);
      const workflow = await tx.telegramSystemBotWorkflow.findFirst({
        where: {
          id: dto.importWorkflowId,
          workspaceId,
          kind: 'WEBSITE_POST_IMPORT',
          postImportMode: 'MULTIPLE',
          status: 'COMPLETED',
          consumedAt: null,
          resultManagedPostId: null,
          resultPostBatchPostId: null,
          resultAdSaleId: null,
          resultAdSalePlacementId: null,
          resultMutualPromotionPostId: null,
          postBatch: { is: null },
          connection: {
            is: { userId, enabled: true },
          },
        },
        select: { id: true, connectionId: true, payload: true },
      });
      if (!workflow) {
        throw new ConflictException(
          'A completed, unused System Bot import is required',
        );
      }
      if (
        dto.posts.length > mutualPromotionImportedPostCount(workflow.payload)
      ) {
        throw new BadRequestException(
          'The request contains more posts than the System Bot import',
        );
      }
      const position = await tx.mutualPromotionFolderPost.count({
        where: { folderId },
      });
      const postData = dto.posts.map((draft, index) =>
        mutualPromotionPostData(
          workflow.payload,
          workspaceId,
          folderId,
          validateMutualPromotionPostTime(
            draft.scheduledAt,
            folder.startsAt,
            folder.endsAt,
          ),
          position + index,
          draft,
        ),
      );
      const posts = await tx.mutualPromotionFolderPost.createManyAndReturn({
        data: postData,
        select: { id: true },
      });
      const consumed = await tx.telegramSystemBotWorkflow.updateMany({
        where: {
          id: workflow.id,
          connectionId: workflow.connectionId,
          workspaceId,
          connection: { is: { userId, enabled: true } },
          status: 'COMPLETED',
          consumedAt: null,
          resultManagedPostId: null,
          resultPostBatchPostId: null,
          resultAdSaleId: null,
          resultAdSalePlacementId: null,
          resultMutualPromotionPostId: null,
          postBatch: { is: null },
        },
        data: {
          resultMutualPromotionPostId: posts[0].id,
          consumedAt: new Date(),
        },
      });
      if (consumed.count !== 1) {
        throw new ConflictException('System Bot import was already used');
      }
      return posts;
    });
    return this.read.detailForWorkspace(workspaceId, folderId);
  }

  async updatePost(
    userId: string,
    folderId: string,
    postId: string,
    dto: UpdateMutualPromotionPostDto,
  ) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const activeDeliveries = await this.prisma.$transaction(async (tx) => {
      await this.validation.lockFolder(tx, folderId);
      const folder = await this.validation.requireFolder(
        workspaceId,
        folderId,
        tx,
      );
      const scheduledAt = validateMutualPromotionPostTime(
        dto.scheduledAt,
        folder.startsAt,
        folder.endsAt,
      );
      const content = mutualPromotionPostContent(dto, 'Imported publication');
      if (folder.status === 'ACTIVE') {
        const post = await tx.mutualPromotionFolderPost.findFirst({
          where: { id: postId, folderId, workspaceId },
          select: {
            scheduledAt: true,
            deliveries: {
              where: { managedPostId: { not: null } },
              select: { telegramChannelId: true, managedPostId: true },
            },
          },
        });
        if (!post)
          throw new NotFoundException('Mutual-promotion post not found');
        if (post.scheduledAt.getTime() !== scheduledAt.getTime()) {
          throw new BadRequestException(
            'An active mutual-promotion publication cannot be rescheduled from this editor',
          );
        }
        return { content, deliveries: post.deliveries };
      }
      this.validation.requireDraft(folder.status);
      const result = await tx.mutualPromotionFolderPost.updateMany({
        where: { id: postId, folderId, workspaceId },
        data: { scheduledAt, ...content },
      });
      if (!result.count)
        throw new NotFoundException('Mutual-promotion post not found');
      return null;
    });
    if (activeDeliveries) {
      if (!this.telegramChannels) {
        throw new BadRequestException(
          'Telegram publication editing is unavailable',
        );
      }
      for (const delivery of activeDeliveries.deliveries) {
        await this.telegramChannels.updateManagedPost(
          userId,
          delivery.telegramChannelId,
          delivery.managedPostId!,
          {
            title: dto.title,
            text: dto.text,
            imageUrls: dto.imageUrls,
            mediaItems: dto.mediaItems,
            buttonRows: dto.buttonRows as never,
          },
        );
      }
      await this.prisma.mutualPromotionFolderPost.updateMany({
        where: { id: postId, folderId, workspaceId },
        data: activeDeliveries.content,
      });
    }
    return this.read.detailForWorkspace(workspaceId, folderId);
  }

  async removePost(userId: string, folderId: string, postId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    await this.prisma.$transaction(async (tx) => {
      await this.validation.lockFolder(tx, folderId);
      const folder = await this.validation.requireFolder(
        workspaceId,
        folderId,
        tx,
      );
      this.validation.requireDraft(folder.status);
      const post = await tx.mutualPromotionFolderPost.findFirst({
        where: { id: postId, folderId, workspaceId },
        select: { id: true, position: true },
      });
      if (!post) throw new NotFoundException('Mutual-promotion post not found');
      await tx.mutualPromotionFolderPost.delete({ where: { id: postId } });
      const remaining = await tx.mutualPromotionFolderPost.findMany({
        where: { folderId, position: { gt: post.position } },
        orderBy: { position: 'asc' },
        select: { id: true, position: true },
      });
      for (const row of remaining) {
        await tx.mutualPromotionFolderPost.update({
          where: { id: row.id },
          data: { position: row.position - 1 },
        });
      }
    });
    return this.read.detailForWorkspace(workspaceId, folderId);
  }

  activate(
    userId: string,
    folderId: string,
    onProgress?: Parameters<MutualPromotionActivationService['activate']>[2],
  ) {
    return this.activation.activate(userId, folderId, onProgress);
  }

  async cancel(userId: string, folderId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.validation.lockFolder(tx, folderId);
      const folder = await this.validation.requireFolder(
        workspaceId,
        folderId,
        tx,
      );
      if (['COMPLETED', 'CANCELLED'].includes(folder.status)) {
        throw new BadRequestException('Folder is already terminal');
      }
      await tx.mutualPromotionWorkItem.updateMany({
        where: {
          folderId,
          kind: { in: ['CAPTURE_START_BASELINE', 'PUBLISH_POST'] },
          status: { in: ['PENDING', 'RETRY'] },
        },
        data: { status: 'CANCELLED', completedAt: now },
      });
      await tx.mutualPromotionWorkItem.updateMany({
        where: {
          folderId,
          kind: 'FINISH_FOLDER',
          status: { in: ['PENDING', 'RETRY'] },
        },
        data: { nextAttemptAt: now, dueAt: now },
      });
      await tx.mutualPromotionFolder.update({
        where: { id: folderId },
        data: {
          status: folder.status === 'DRAFT' ? 'CANCELLED' : 'DELETING',
          cancelledAt: now,
          nextDueAt: folder.status === 'DRAFT' ? null : now,
        },
      });
    });
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return this.read.detailForWorkspace(workspaceId, folderId);
  }

  async remove(userId: string, folderId: string) {
    const workspaceId =
      await this.workspaceService.resolveWorkspaceIdForUser(userId);
    const folder = await this.prisma.mutualPromotionFolder.findFirst({
      where: { id: folderId, workspaceId },
      select: {
        id: true,
        status: true,
        posts: {
          select: {
            deliveries: {
              where: { managedPostId: { not: null } },
              select: {
                managedPostId: true,
                managedPost: {
                  select: {
                    status: true,
                    telegramMessageIds: true,
                    telegramScheduledMessageIds: true,
                    telegramRemoteStatus: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!folder)
      throw new NotFoundException('Mutual-promotion folder not found');
    this.assertFolderRemovable(folder.status);
    const deliveries = folder.posts.flatMap((post) => post.deliveries);
    const managedPostIds = deliveries
      .map((delivery) => delivery.managedPostId)
      .filter((id): id is string => Boolean(id));
    const remotePostIds = deliveries
      .filter(
        (delivery) =>
          delivery.managedPost?.status === 'PUBLISHED' ||
          delivery.managedPost?.telegramMessageIds.length ||
          delivery.managedPost?.telegramScheduledMessageIds.length ||
          delivery.managedPost?.telegramRemoteStatus === 'AUTO_DELETED',
      )
      .map((delivery) => delivery.managedPostId!)
      .filter(Boolean);
    const linkedPosts = {
      workspaceId,
      mutualPromotionDelivery: { is: { folderPost: { folderId } } },
    } satisfies Prisma.TelegramManagedPostWhereInput;
    await this.assertNoUnresolvedFolderPost(this.prisma, linkedPosts);
    if (folder.status === 'DRAFT' && remotePostIds.length) {
      throw new ConflictException(
        'This draft has Telegram copies that require reconciliation.',
      );
    }
    if (remotePostIds.length) {
      const result = await this.remoteDeletion.deletePublishedManagedPosts({
        workspaceId,
        managedPostIds: remotePostIds,
        exactNativeSchedules: true,
      });
      if (result.failed) {
        throw new BadRequestException(
          result.results.find((item) => !item.success)?.error ??
            'Telegram posts could not be deleted',
        );
      }
    }
    await this.prisma.$transaction(async (tx) => {
      await this.validation.lockFolder(tx, folderId);
      const current = await this.validation.requireFolder(
        workspaceId,
        folderId,
        tx,
      );
      this.assertFolderRemovable(current.status);
      if (current.status !== folder.status)
        throw new ConflictException(
          'Folder state changed. Reload before removing it.',
        );
      if (managedPostIds.length) {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "TelegramManagedPost"
          WHERE "workspaceId" = ${workspaceId} AND "id" = ANY(${managedPostIds}::text[])
          ORDER BY "id" FOR NO KEY UPDATE SKIP LOCKED
        `;
        if (locked.length !== managedPostIds.length) {
          throw new ConflictException(
            'Another operation owns a folder publication. Reload before removing it.',
          );
        }
      }
      await this.assertNoUnresolvedFolderPost(tx, linkedPosts);
      await tx.telegramManagedPost.deleteMany({
        where: {
          ...linkedPosts,
          id: { in: managedPostIds },
          NOT: unresolvedFolderPost,
        },
      });
      if (
        await tx.telegramManagedPost.findFirst({
          where: linkedPosts,
          select: { id: true },
        })
      ) {
        throw new ConflictException(
          'Telegram delivery changed. Reload before removing the folder.',
        );
      }
      await tx.mutualPromotionFolder.delete({ where: { id: folderId } });
    });
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return { id: folderId };
  }

  private assertFolderRemovable(status: string) {
    if (!['DRAFT', 'CANCELLED', 'COMPLETED'].includes(status)) {
      throw new ConflictException(
        'Cancel the folder and wait for Telegram cleanup before removing it.',
      );
    }
  }

  private async assertNoUnresolvedFolderPost(
    tx: Prisma.TransactionClient,
    scope: Prisma.TelegramManagedPostWhereInput,
  ) {
    if (
      await tx.telegramManagedPost.findFirst({
        where: { ...scope, ...unresolvedFolderPost },
        select: { id: true },
      })
    ) {
      throw new ConflictException(
        'The folder has a Telegram publication awaiting reconciliation.',
      );
    }
  }

  private async resolveAssignee(
    workspaceId: string,
    assignedMemberId?: string | null,
  ) {
    if (!assignedMemberId) return null;
    const member = await this.prisma.workspaceMember.findFirst({
      where: { id: assignedMemberId, workspaceId },
      select: { id: true },
    });
    if (!member) {
      throw new BadRequestException(
        'Assigned member must belong to the workspace',
      );
    }
    return member.id;
  }
}
