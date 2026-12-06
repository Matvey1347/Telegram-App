import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MutualPromotionWorkKind, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type {
  MutualPromotionActivationReceipt,
  MutualPromotionActivationProgressHandler,
  MutualPromotionActivationResult,
} from '@telegram-system/shared';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import { TelegramManagedPostPublicationService } from '../../telegram/telegram-channels/telegram-managed-post-publication.service';
import { MutualPromotionReadService } from './mutual-promotion-read.service';
import { runMutualPromotionBounded } from './mutual-promotion-lifecycle.utils';
import { MutualPromotionValidationService } from './mutual-promotion-validation.service';
import { MutualPromotionBotNotificationService } from './mutual-promotion-bot-notification.service';
import {
  nextNativePreparationDueAt,
  processNativePreparations,
} from './mutual-promotion-native-preparation';

type ActivationDelivery = {
  deliveryId: string;
  folderPostId: string;
  postTitle: string;
  workspaceId: string;
  telegramChannelId: string;
  channelTitle: string;
  managedPostId: string;
  scheduledAt: Date;
  mode: 'TELEGRAM_NATIVE' | 'LOCAL_SCHEDULER';
  alreadyScheduled: boolean;
  verificationPending?: boolean;
};

@Injectable()
export class MutualPromotionActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaceService: WorkspaceService,
    private readonly validation: MutualPromotionValidationService,
    private readonly read: MutualPromotionReadService,
    private readonly publication: TelegramManagedPostPublicationService,
    @Inject(forwardRef(() => MutualPromotionBotNotificationService))
    private readonly botConfirmation?: MutualPromotionBotNotificationService,
  ) {}

  async admit(
    userId: string,
    folderId: string,
    clientCommandId: string,
  ): Promise<MutualPromotionActivationReceipt> {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    const { receipt } = await this.prepareActivation(folderId, membership, {
      userId,
      clientCommandId: clientCommandId.toLowerCase(),
    });
    if (!receipt) throw new Error('Activation receipt was not committed');
    return receipt;
  }

  nextNativePreparationDueAt(): Promise<Date | null> {
    return nextNativePreparationDueAt(this.prisma);
  }

  processNativePreparations(limit = 2): Promise<void> {
    return processNativePreparations(
      this.prisma,
      this.publication,
      this.botConfirmation,
      limit,
    );
  }

  async activate(
    userId: string,
    folderId: string,
    onProgress?: MutualPromotionActivationProgressHandler,
  ): Promise<MutualPromotionActivationResult> {
    const membership =
      await this.workspaceService.resolveWorkspaceMembershipForUser(userId);
    const { activationDeliveries, preparedByAnotherRequest } =
      await this.prepareActivation(folderId, membership);
    const total = activationDeliveries.length;
    let completed = 0;
    let successCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    const telegramNativeCount = activationDeliveries.filter(
      (delivery) => delivery.mode === 'TELEGRAM_NATIVE',
    ).length;
    const localSchedulerCount = total - telegramNativeCount;
    onProgress?.(
      {
        deliveryId: null,
        folderPostId: null,
        postTitle: null,
        telegramChannelId: null,
        channelTitle: null,
        mode: null,
        status: 'PREPARING',
        success: null,
        message: `${total} channel publication(s) prepared. Starting Telegram scheduling…`,
      },
      0,
      total,
    );
    const schedulingErrors: string[] = [];
    const deliveriesByChannel = new Map<string, ActivationDelivery[]>();
    for (const delivery of activationDeliveries) {
      deliveriesByChannel.set(delivery.telegramChannelId, [
        ...(deliveriesByChannel.get(delivery.telegramChannelId) ?? []),
        delivery,
      ]);
    }
    await runMutualPromotionBounded(
      [...deliveriesByChannel.values()],
      4,
      async (channelDeliveries) => {
        for (const delivery of channelDeliveries) {
          if (delivery.mode === 'LOCAL_SCHEDULER') {
            completed += 1;
            successCount += 1;
            onProgress?.(
              this.progressItem(
                delivery,
                'SCHEDULED',
                true,
                `“${delivery.postTitle}” was saved for ${delivery.channelTitle}; inline buttons will be delivered by the local scheduler.`,
              ),
              completed,
              total,
            );
            continue;
          }
          if (delivery.alreadyScheduled) {
            completed += 1;
            successCount += 1;
            onProgress?.(
              this.progressItem(
                delivery,
                'SCHEDULED',
                true,
                `“${delivery.postTitle}” is already present in Telegram Scheduled Messages for ${delivery.channelTitle}.`,
              ),
              completed,
              total,
            );
            continue;
          }
          if (preparedByAnotherRequest || delivery.verificationPending) {
            completed += 1;
            pendingCount += 1;
            onProgress?.(
              this.progressItem(
                delivery,
                'SCHEDULING',
                null,
                `Waiting for the saved Telegram result for ${delivery.channelTitle}.`,
              ),
              completed,
              total,
            );
            continue;
          }
          onProgress?.(
            this.progressItem(
              delivery,
              'SCHEDULING',
              null,
              `Sending “${delivery.postTitle}” to Telegram Scheduled Messages for ${delivery.channelTitle}…`,
            ),
            completed,
            total,
          );
          try {
            await this.publication.scheduleManagedPostNatively(
              delivery.workspaceId,
              delivery.telegramChannelId,
              delivery.managedPostId,
              delivery.scheduledAt,
            );
            completed += 1;
            successCount += 1;
            onProgress?.(
              this.progressItem(
                delivery,
                'SCHEDULED',
                true,
                `“${delivery.postTitle}” was added to Telegram Scheduled Messages for ${delivery.channelTitle}.`,
              ),
              completed,
              total,
            );
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            schedulingErrors.push(message);
            completed += 1;
            failedCount += 1;
            await this.prisma.mutualPromotionPostDelivery.update({
              where: { id: delivery.deliveryId },
              data: { status: 'FAILED', lastError: message },
            });
            onProgress?.(
              {
                ...this.progressItem(
                  delivery,
                  'FAILED',
                  false,
                  `Could not schedule “${delivery.postTitle}” for ${delivery.channelTitle}.`,
                ),
                error: message,
              },
              completed,
              total,
            );
          }
        }
      },
    );
    if (schedulingErrors.length) {
      throw new BadRequestException(
        `${schedulingErrors.length} publication delivery(s) could not be added to Telegram Scheduled Messages: ${schedulingErrors[0]}`,
      );
    }
    if (!pendingCount && !preparedByAnotherRequest)
      await this.botConfirmation?.sendScheduledOnce(folderId);
    return {
      folder: await this.read.detailForWorkspace(
        membership.workspaceId,
        folderId,
      ),
      deliveriesCreated: total,
      successCount,
      failedCount,
      telegramNativeCount,
      localSchedulerCount,
    };
  }

  private async prepareActivation(
    folderId: string,
    membership: { id: string; workspaceId: string },
    command?: { userId: string; clientCommandId: string },
  ) {
    let activationDeliveries: ActivationDelivery[] = [];
    let preparedByAnotherRequest = false;
    let receipt: MutualPromotionActivationReceipt | undefined;
    const currentState = command
      ? null
      : await this.prisma.mutualPromotionFolder.findFirst({
          where: { id: folderId, workspaceId: membership.workspaceId },
          select: { status: true, activatedAt: true },
        });
    if (!currentState && !command) {
      throw new NotFoundException('Mutual-promotion folder not found');
    }
    if (currentState?.status === 'SCHEDULED' && currentState.activatedAt) {
      // A rolling legacy client may still open the old stream. It must not
      // launch a parallel native preparation path for a durable activation.
      preparedByAnotherRequest = Boolean(
        await this.prisma.mutualPromotionActivationReceipt.findFirst({
          where: { workspaceId: membership.workspaceId, folderId },
          select: { id: true },
        }),
      );
      activationDeliveries = await this.preparedDeliveries(
        membership.workspaceId,
        folderId,
      );
    } else {
      await this.prisma.$transaction(async (tx) => {
        if (command) {
          // Serialize the command even if a concurrent caller sends a
          // different folder ID. The folder lock independently excludes
          // commands from other actors and the legacy activation route.
          await acquirePostgresTransactionLock(
            tx,
            `mutual-promotion-activation:${membership.workspaceId}:${command.userId}:${command.clientCommandId}`,
          );
          const previous = await tx.mutualPromotionActivationReceipt.findFirst({
            where: {
              workspaceId: membership.workspaceId,
              actorUserId: command.userId,
              clientCommandId: command.clientCommandId,
            },
            select: { id: true, folderId: true, acceptedAt: true },
          });
          if (previous) {
            if (previous.folderId !== folderId)
              throw new ConflictException(
                'Activation command already identifies another folder',
              );
            receipt = {
              ...previous,
              acceptedAt: previous.acceptedAt.toISOString(),
            };
            return;
          }
        }
        await this.validation.lockFolder(tx, folderId);
        const folder = await tx.mutualPromotionFolder.findFirst({
          where: { id: folderId, workspaceId: membership.workspaceId },
          include: {
            participants: { include: { telegramChannel: true } },
            posts: true,
          },
        });
        if (!folder)
          throw new NotFoundException('Mutual-promotion folder not found');
        if (command && folder.status !== 'DRAFT')
          throw new ConflictException(
            'Folder activation has already been accepted or is no longer available',
          );
        if (folder.status === 'SCHEDULED' && folder.activatedAt) {
          preparedByAnotherRequest = true;
          return;
        }
        this.validation.requireDraft(folder.status);
        const publishers = folder.participants.filter(
          (row) => row.role === 'PUBLISHER',
        );
        if (!folder.participants.length)
          throw new BadRequestException('At least one participant is required');
        if (!publishers.length) {
          if (folder.posts.length) {
            throw new BadRequestException(
              'Folders without publishing channels cannot contain publications',
            );
          }
          const activatedAt = new Date();
          await tx.mutualPromotionWorkItem.createMany({
            data: [
              this.work(
                folder,
                MutualPromotionWorkKind.FINISH_FOLDER,
                folder.endsAt,
                'finish',
              ),
            ],
          });
          await tx.mutualPromotionFolder.update({
            where: { id: folder.id },
            data: {
              status: 'ACTIVE',
              activatedAt,
              completedAt: null,
              nextDueAt: folder.endsAt,
            },
          });
          if (command)
            receipt = await this.recordReceipt(tx, folder, command, 0);
          return;
        }
        const now = new Date();
        if (folder.startsAt <= now)
          throw new BadRequestException('Folder start must be in the future');
        if (
          folder.participants.some(
            (participant) =>
              participant.telegramChannel.currentSubscribersCount === null,
          )
        ) {
          throw new BadRequestException(
            'Every participant channel needs a cached subscriber count before activation',
          );
        }
        if (publishers.length && folder.posts.length < 5)
          throw new BadRequestException(
            'At least five publications are required',
          );
        if (
          folder.posts.some(
            (post) =>
              post.scheduledAt < folder.startsAt ||
              post.scheduledAt >= folder.endsAt,
          )
        ) {
          throw new BadRequestException(
            'Every post time must be inside [start, end)',
          );
        }
        await this.validation.lockInviteLinks(
          tx,
          folder.participants.map((row) => row.inviteLinkId),
        );
        await this.validation.validateParticipants(tx, {
          workspaceId: folder.workspaceId,
          folderId: folder.id,
          startsAt: folder.startsAt,
          endsAt: folder.endsAt,
          participants: folder.participants,
        });
        const existingGroups = await tx.postGroup.findMany({
          where: {
            telegramChannelId: {
              in: publishers.map((row) => row.telegramChannelId),
            },
            systemKey: 'MUTUAL_PROMOTION',
          },
          select: { id: true, telegramChannelId: true },
        });
        const groupByChannel = new Map(
          existingGroups.map((group) => [group.telegramChannelId, group.id]),
        );
        const missingGroups = publishers
          .filter(
            (publisher) => !groupByChannel.has(publisher.telegramChannelId),
          )
          .map((publisher) => {
            const id = randomUUID();
            groupByChannel.set(publisher.telegramChannelId, id);
            return {
              id,
              workspaceId: folder.workspaceId,
              telegramChannelId: publisher.telegramChannelId,
              title: 'Mutual promotion',
              icon: '🤝',
              isSystem: true,
              systemKey: 'MUTUAL_PROMOTION',
              createdByMemberId:
                folder.assignedMemberId ??
                publisher.telegramChannel.assignedMemberId ??
                membership.id,
            };
          });
        if (missingGroups.length)
          await tx.postGroup.createMany({ data: missingGroups });

        const managedPosts: Prisma.TelegramManagedPostCreateManyInput[] = [];
        const deliveries: Prisma.MutualPromotionPostDeliveryCreateManyInput[] =
          [];
        for (const publisher of publishers) {
          const assignedMemberId =
            folder.assignedMemberId ??
            publisher.telegramChannel.assignedMemberId ??
            membership.id;
          for (const post of folder.posts) {
            const managedPostId = randomUUID();
            const hasButtons = Boolean(
              normalizeTelegramPostButtonRows(post.buttonRows).length,
            );
            managedPosts.push({
              id: managedPostId,
              workspaceId: folder.workspaceId,
              telegramChannelId: publisher.telegramChannelId,
              title: post.title,
              text: post.text,
              imageUrls: post.imageUrls,
              mediaItems: post.mediaItems as Prisma.InputJsonValue,
              buttonRows: post.buttonRows ?? Prisma.JsonNull,
              origin: 'SYSTEM',
              status: hasButtons ? 'SCHEDULED' : 'DRAFT',
              scheduleMode: hasButtons ? 'LOCAL' : null,
              scheduledAt: post.scheduledAt,
              assignedMemberId,
              groupId: groupByChannel.get(publisher.telegramChannelId),
              groupPosition: post.position,
            });
            const deliveryId = randomUUID();

            deliveries.push({
              id: deliveryId,
              workspaceId: folder.workspaceId,
              folderPostId: post.id,
              participantId: publisher.id,
              telegramChannelId: publisher.telegramChannelId,
              managedPostId,
            });
            activationDeliveries.push({
              deliveryId,
              folderPostId: post.id,
              postTitle: post.title,
              workspaceId: folder.workspaceId,
              telegramChannelId: publisher.telegramChannelId,
              channelTitle: publisher.telegramChannel.title,
              managedPostId,
              scheduledAt: post.scheduledAt,
              mode: hasButtons ? 'LOCAL_SCHEDULER' : 'TELEGRAM_NATIVE',
              alreadyScheduled: false,
            });
          }
        }
        if (managedPosts.length)
          await tx.telegramManagedPost.createMany({ data: managedPosts });
        if (deliveries.length)
          await tx.mutualPromotionPostDelivery.createMany({ data: deliveries });
        await tx.mutualPromotionWorkItem.createMany({
          data: [
            this.work(
              folder,
              MutualPromotionWorkKind.CAPTURE_START_BASELINE,
              folder.startsAt,
              'start',
            ),
            ...folder.posts.map((post) =>
              this.work(
                folder,
                MutualPromotionWorkKind.PUBLISH_POST,
                post.scheduledAt,
                `publish:${post.id}`,
                {
                  folderPostId: post.id,
                },
              ),
            ),
            this.work(
              folder,
              MutualPromotionWorkKind.FINISH_FOLDER,
              folder.endsAt,
              'finish',
            ),
          ],
        });
        if (command) {
          const nativeWork: Prisma.MutualPromotionNativePreparationCreateManyInput[] =
            folder.posts
              .filter(
                (post) =>
                  !normalizeTelegramPostButtonRows(post.buttonRows).length,
              )
              .map((post) => ({ folderPostId: post.id, dueAt: now }));
          if (!nativeWork.length && folder.posts[0])
            nativeWork.push({
              folderPostId: folder.posts[0].id,
              dueAt: now,
              confirmation: true,
            });
          if (nativeWork.length)
            await tx.mutualPromotionNativePreparation.createMany({
              data: nativeWork,
            });
        }
        await tx.mutualPromotionFolder.update({
          where: { id: folder.id },
          data: {
            status: folder.startsAt > now ? 'SCHEDULED' : 'ACTIVE',
            activatedAt: now,
            nextDueAt: [
              folder.startsAt,
              ...folder.posts.map((post) => post.scheduledAt),
              folder.endsAt,
            ].sort((left, right) => left.getTime() - right.getTime())[0],
          },
        });
        if (command)
          receipt = await this.recordReceipt(
            tx,
            folder,
            command,
            deliveries.length,
          );
      });
    }
    // LOCAL deliveries and due work are already committed. Native scheduling
    // or a notification must not keep the publication lane asleep.
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    if (command)
      notifyScheduledTaskDueWorkChanged('mutual_promotion.publish_due');
    if (preparedByAnotherRequest) {
      activationDeliveries = await this.preparedDeliveries(
        membership.workspaceId,
        folderId,
      );
    }
    return { activationDeliveries, preparedByAnotherRequest, receipt };
  }

  private async recordReceipt(
    tx: Prisma.TransactionClient,
    folder: { id: string; workspaceId: string; title: string },
    command: { userId: string; clientCommandId: string },
    total: number,
  ): Promise<MutualPromotionActivationReceipt> {
    const accepted = await tx.mutualPromotionActivationReceipt.create({
      data: {
        workspaceId: folder.workspaceId,
        folderId: folder.id,
        folderTitle: folder.title,
        actorUserId: command.userId,
        clientCommandId: command.clientCommandId,
        total,
      },
      select: { id: true, folderId: true, acceptedAt: true },
    });
    return { ...accepted, acceptedAt: accepted.acceptedAt.toISOString() };
  }

  private async preparedDeliveries(
    workspaceId: string,
    folderId: string,
  ): Promise<ActivationDelivery[]> {
    const rows = await this.prisma.mutualPromotionPostDelivery.findMany({
      where: { workspaceId, folderPost: { folderId } },
      orderBy: [
        { telegramChannelId: 'asc' },
        { folderPost: { position: 'asc' } },
      ],
      select: {
        id: true,
        workspaceId: true,
        telegramChannelId: true,
        telegramChannel: { select: { title: true } },
        managedPostId: true,
        managedPost: {
          select: {
            status: true,
            scheduleMode: true,
            scheduleAdmission: { select: { postId: true } },
          },
        },
        folderPost: {
          select: {
            id: true,
            title: true,
            scheduledAt: true,
            buttonRows: true,
          },
        },
      },
    });
    return rows.flatMap((row) => {
      if (!row.managedPostId || !row.managedPost) return [];
      const mode = normalizeTelegramPostButtonRows(row.folderPost.buttonRows)
        .length
        ? ('LOCAL_SCHEDULER' as const)
        : ('TELEGRAM_NATIVE' as const);
      return [
        {
          deliveryId: row.id,
          folderPostId: row.folderPost.id,
          postTitle: row.folderPost.title,
          workspaceId: row.workspaceId,
          telegramChannelId: row.telegramChannelId,
          channelTitle: row.telegramChannel.title,
          managedPostId: row.managedPostId,
          scheduledAt: row.folderPost.scheduledAt,
          mode,
          alreadyScheduled:
            mode === 'TELEGRAM_NATIVE' &&
            (row.managedPost.status === 'SCHEDULED' ||
              row.managedPost.status === 'PUBLISHED') &&
            row.managedPost.scheduleMode === 'TELEGRAM_NATIVE',
          verificationPending: Boolean(row.managedPost.scheduleAdmission),
        },
      ];
    });
  }

  private progressItem(
    delivery: ActivationDelivery,
    status: 'SCHEDULING' | 'SCHEDULED' | 'FAILED',
    success: boolean | null,
    message: string,
  ) {
    return {
      deliveryId: delivery.deliveryId,
      folderPostId: delivery.folderPostId,
      postTitle: delivery.postTitle,
      telegramChannelId: delivery.telegramChannelId,
      channelTitle: delivery.channelTitle,
      mode: delivery.mode,
      status,
      success,
      message,
    } as const;
  }

  private work(
    folder: { id: string; workspaceId: string },
    kind: MutualPromotionWorkKind,
    dueAt: Date,
    suffix: string,
    extra: { folderPostId?: string } = {},
  ) {
    return {
      workspaceId: folder.workspaceId,
      folderId: folder.id,
      kind,
      idempotencyKey: `mutual-promotion:${folder.id}:${suffix}`,
      dueAt,
      nextAttemptAt: dueAt,
      ...extra,
    };
  }
}
