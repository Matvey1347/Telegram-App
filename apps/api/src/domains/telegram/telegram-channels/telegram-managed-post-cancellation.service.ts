import { ConflictException, type Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import type { TelegramChannelsSupportService } from './telegram-channels-support.service';
import type { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import type { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import type { TelegramPostGroupsService } from './telegram-post-groups.service';
import type { NativeCancellationReplacement } from './telegram-managed-post-replacement-recovery';
import { managedPostNotFound } from './telegram-posts.errors';
import { requireNonBatchManagedPosts } from './telegram-managed-post-ownership';
import { assertNoScheduledLinkDependants } from './telegram-managed-post-link-guard';
import {
  cancelNativeManagedPost,
  type NativeCancellationBotConversion,
  type NativeCancellationPost,
} from './telegram-managed-post-native-cancellation';
import {
  missingNativeDraftGuard,
  missingDraftNote,
  verifyMissingNativeDraft,
} from './telegram-managed-post-missing-draft';
import {
  assertCanReturnToDraft,
  draftRevisionSnapshot,
  returnedDraftInclude,
  returnedToDraftData,
  returnToDraftWhere,
} from './telegram-managed-post-return-to-draft';

type Dependencies = {
  prisma: PrismaService;
  mtprotoClient: TelegramMtprotoClient;
  access: TelegramChannelAccessService;
  support: TelegramChannelsSupportService;
  revisions: TelegramManagedPostRevisionStore;
  groups: TelegramPostGroupsService;
  groupPresentation: TelegramManagedPostGroupPresentationService;
  logger: Logger;
  /** The facade's cancellation, so every caller goes through one entry. */
  cancelScheduled: (
    workspaceId: string,
    post: NativeCancellationPost,
  ) => ReturnType<typeof cancelNativeManagedPost>;
};

/** Cancellation of a native schedule and the return of a post to draft. */
export class ManagedPostCancellationService {
  constructor(private readonly deps: Dependencies) {}

  cancelScheduledManagedPost(
    workspaceId: string,
    post: NativeCancellationPost,
    eligibility?: Prisma.TelegramManagedPostWhereInput,
    conversion?: NativeCancellationBotConversion,
    replacement?: NativeCancellationReplacement,
  ) {
    const { prisma, mtprotoClient, access, logger } = this.deps;
    return cancelNativeManagedPost(
      { prisma, mtprotoClient, access, logger },
      workspaceId,
      post,
      eligibility,
      conversion,
      replacement,
    );
  }

  async returnManagedPostToDraft(
    userId: string,
    channelId: string,
    postId: string,
    onlyIfMissing = false,
    /** Set by a caller that chose the post by its time: a moved post is left alone. */
    expectedScheduledAt?: Date,
  ) {
    const { prisma, access, mtprotoClient } = this.deps;
    const workspaceId = await this.deps.support.workspace(userId);
    await requireNonBatchManagedPosts(prisma, {
      workspaceId,
      channelId,
      postIds: [postId],
    });
    const post = await prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
      include: { telegramChannel: true },
    });
    if (!post) throw managedPostNotFound();
    if (
      onlyIfMissing &&
      post.status === 'DRAFT' &&
      post.lastTelegramSyncNote === missingDraftNote
    ) {
      const canonical = await prisma.telegramManagedPost.findUnique({
        where: { id: postId, workspaceId, telegramChannelId: channelId },
        include: returnedDraftInclude,
      });
      if (!canonical) throw managedPostNotFound();
      return this.withIcons(canonical);
    }
    assertCanReturnToDraft(post, onlyIfMissing);
    if (
      expectedScheduledAt &&
      +expectedScheduledAt !== +(post.scheduledAt ?? 0)
    )
      throw new ConflictException('The post was moved to another time');
    if (onlyIfMissing) {
      await verifyMissingNativeDraft(post, access, mtprotoClient);
    }
    const cancellation = onlyIfMissing
      ? undefined
      : await this.deps.cancelScheduled(workspaceId, post);
    const draftPost = await prisma
      .$transaction(
        async (tx) => {
          const guard = onlyIfMissing
            ? await missingNativeDraftGuard(tx, post)
            : {};
          await this.deps.revisions.createManagedPostRevision(
            tx,
            draftRevisionSnapshot(post, onlyIfMissing),
            onlyIfMissing
              ? 'before_return_missing_native_to_draft'
              : 'before_return_to_draft',
            userId,
            ...(onlyIfMissing ? ([true] as const) : []),
          );
          const updated = await tx.telegramManagedPost.update({
            where: {
              id: postId,
              workspaceId,
              telegramChannelId: channelId,
              ...returnToDraftWhere(post, cancellation),
              ...guard,
            },
            data: returnedToDraftData(onlyIfMissing),
            include: returnedDraftInclude,
          });
          if (!onlyIfMissing && post.groupId) {
            await this.deps.groups.normalizePostGroupNumbering(
              tx,
              post.groupId,
            );
          }
          const canonical = await tx.telegramManagedPost.findUnique({
            where: { id: updated.id },
            include: returnedDraftInclude,
          });
          if (!canonical) throw managedPostNotFound();
          return canonical;
        },
        onlyIfMissing
          ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
          : undefined,
      )
      .catch((error: unknown) => {
        if (
          onlyIfMissing &&
          error instanceof Prisma.PrismaClientKnownRequestError &&
          ['P2025', 'P2034'].includes(error.code)
        ) {
          throw new ConflictException(
            'The schedule revision or delivery state changed before it could be returned to draft.',
          );
        }
        throw error;
      });
    return this.withIcons(draftPost);
  }

  async returnManagedPostToDraftForUser(
    userId: string,
    channelId: string,
    postId: string,
    onlyIfMissing = false,
    expectedScheduledAt?: Date,
  ) {
    const workspaceId = await this.deps.support.workspace(userId);
    const post = await this.deps.prisma.telegramManagedPost.findFirst({
      where: { id: postId, workspaceId, telegramChannelId: channelId },
      select: { status: true },
    });
    if (post && post.status !== 'DRAFT')
      await assertNoScheduledLinkDependants(
        this.deps.prisma,
        workspaceId,
        postId,
      );
    return this.returnManagedPostToDraft(
      userId,
      channelId,
      postId,
      onlyIfMissing,
      expectedScheduledAt,
    );
  }

  private async withIcons<
    T extends Parameters<
      Dependencies['groupPresentation']['attachManagedPostIcons']
    >[0][number],
  >(post: T) {
    const [hydrated] = await this.deps.groupPresentation.attachManagedPostIcons(
      [post],
    );
    return hydrated;
  }
}
