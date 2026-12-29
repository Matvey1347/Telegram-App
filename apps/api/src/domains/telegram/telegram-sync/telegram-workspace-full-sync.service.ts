import { AdCampaignInviteWindowsService } from '../../growth/ad-campaigns/ad-campaign-invite-windows.service';
import { loadDueCampaignInviteWindows } from '../../growth/ad-campaigns/ad-campaign-invite-window-sync';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type { Prisma } from '@prisma/client';
import type {
  BulkActionResultItem,
  TelegramChannelSyncProgressItem,
  TelegramWorkspaceFullSyncResult,
  TelegramWorkspaceSyncProgressItem,
  TelegramWorkspaceSyncSelection,
} from '@telegram-system/shared';
import { sanitizeStoredFailureReason } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { loadTrackedPromotionLinks } from '../telegram-channels/telegram-invite-tracked-promotions';
import { TelegramChannelRoleRecovery } from './telegram-channel-role-recovery';
import { TelegramChannelSyncOrchestrator } from '../telegram-channels/telegram-channel-sync.orchestrator';

export type TelegramWorkspaceFullSyncActor =
  | { type: 'SYSTEM_BOT'; userId: string }
  | { type: 'MANUAL'; userId: string }
  /** `nightly`: started by the schedule itself, not by a person. */
  | { type: 'SCHEDULED_TASK'; nightly?: boolean };

/**
 * Manual "Sync all" covers only channels this workspace can administer in
 * Telegram, never every catalog channel it tracks.
 */
const manuallySynced = {
  adminLinks: { some: {} },
} satisfies Prisma.TelegramChannelWhereInput;

@Injectable()
export class TelegramWorkspaceFullSyncService {
  private readonly logger = new Logger(TelegramWorkspaceFullSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly roles: TelegramChannelRoleRecovery,
  ) {}

  /** The channels a person's "Sync all" goes through, in its order. */
  manualSyncChannels(workspaceId: string) {
    return this.prisma.telegramChannel.findMany({
      where: {
        workspaceId,
        isActive: true,
        archivedAt: null,
        ...manuallySynced,
      },
      orderBy: { title: 'asc' },
      select: { id: true, title: true },
    });
  }

  async syncWorkspace(input: {
    workspaceId: string;
    actor: TelegramWorkspaceFullSyncActor;
    selection?: TelegramWorkspaceSyncSelection;
    /** Only these channels, of those the actor may synchronize. */
    channelIds?: string[];
    onProgress?: (
      item: TelegramWorkspaceSyncProgressItem,
      current: number,
      total: number,
    ) => void;
    signal?: AbortSignal;
  }): Promise<TelegramWorkspaceFullSyncResult> {
    if (input.selection && !Object.values(input.selection).some(Boolean)) {
      throw new BadRequestException('Select at least one sync section');
    }
    const startedAt = Date.now();
    if (input.actor.type === 'SCHEDULED_TASK')
      await this.roles.recover(input.workspaceId, input.signal);
    const [workspace, channels, actorUserId, trackedPromotionLinks] =
      await Promise.all([
        this.prisma.workspace.findUniqueOrThrow({
          where: { id: input.workspaceId },
          select: { name: true },
        }),
        this.prisma.telegramChannel.findMany({
          where: {
            workspaceId: input.workspaceId,
            isActive: true,
            archivedAt: null,
            ...(input.channelIds ? { id: { in: input.channelIds } } : {}),
            ...(input.actor.type === 'MANUAL' ? manuallySynced : {}),
            ...(input.actor.type !== 'MANUAL'
              ? {
                  autoSyncEnabled: true,
                  adminLinks: {
                    some: {
                      telegramUserAccountIntegration: {
                        isActive: true,
                        status: 'connected',
                      },
                    },
                  },
                }
              : {}),
          },
          orderBy: { title: 'asc' },
          select: {
            id: true,
            title: true,
            syncIncludePublicInfo: true,
            syncIncludeInviteLinks: true,
            syncIncludeHistoricalPosts: true,
            syncIncludePostMetrics: true,
            syncIncludeOlderPosts: true,
            syncIncludeChannelStats: true,
            syncIncludeManagedPosts: true,
            syncIncludeAudienceSnapshot: true,
            ...(input.actor.type === 'SCHEDULED_TASK'
              ? {
                  inviteLinks: {
                    where: {
                      isRevoked: false,
                      OR: [
                        { adCampaign: { endedAt: null } },
                        {
                          botRequestTrackingCampaigns: {
                            some: { adCampaign: { endedAt: null } },
                          },
                        },
                        {
                          mutualPromotionParticipants: {
                            some: {
                              folder: {
                                status: { notIn: ['DRAFT', 'CANCELLED'] },
                              },
                            },
                          },
                        },
                      ],
                    },
                    select: { id: true },
                    take: 1,
                  },
                }
              : {}),
          },
        }),
        this.actorUserId(input.workspaceId, input.actor),
        input.actor.type === 'SCHEDULED_TASK'
          ? loadTrackedPromotionLinks(this.prisma, input.workspaceId)
          : Promise.resolve(new Map<string, Set<string>>()),
      ]);

    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      { headers: { 'x-workspace-id': input.workspaceId } },
      contextId,
    );
    const channelService = await this.moduleRef.resolve(
      TelegramChannelSyncOrchestrator,
      contextId,
      { strict: false },
    );
    const dueWindows =
      input.actor.type === 'SCHEDULED_TASK'
        ? await loadDueCampaignInviteWindows(
            this.prisma,
            input.workspaceId,
            channels
              .filter(({ inviteLinks }) => inviteLinks?.length)
              .map(({ id }) => id),
            new Date(startedAt),
          )
        : undefined;
    let inviteWindows: Promise<AdCampaignInviteWindowsService> | undefined;
    let successful = 0;
    let failed = 0;
    let skipped = 0;
    let channelsWithErrors = 0;
    const failures: TelegramWorkspaceFullSyncResult['failures'] = [];

    for (const [index, channel] of channels.entries()) {
      input.signal?.throwIfAborted();
      const current = index + 1;
      const notify = (
        item: Omit<
          TelegramWorkspaceSyncProgressItem,
          'channelId' | 'channelTitle' | 'successful' | 'failed' | 'skipped'
        >,
      ) =>
        input.onProgress?.(
          {
            ...item,
            channelId: channel.id,
            channelTitle: channel.title,
            successful,
            failed,
            skipped,
          },
          current,
          channels.length,
        );
      const hasTrackedLinks =
        input.actor.type === 'SCHEDULED_TASK' &&
        Boolean(
          channel.inviteLinks?.length || trackedPromotionLinks.has(channel.id),
        );
      const hasSelection = input.selection
        ? Object.values(input.selection).some(Boolean)
        : [
            channel.syncIncludePublicInfo,
            channel.syncIncludeInviteLinks || hasTrackedLinks,
            channel.syncIncludeHistoricalPosts,
            channel.syncIncludePostMetrics,
            channel.syncIncludeOlderPosts,
            channel.syncIncludeChannelStats,
            channel.syncIncludeManagedPosts,
            channel.syncIncludeAudienceSnapshot,
          ].some(Boolean);
      if (!hasSelection) {
        skipped += 1;
        notify({
          phase: 'channel_skipped',
          message: 'No synchronization sections selected for this channel.',
        });
        continue;
      }
      notify({
        phase: 'channel_started',
        message: 'Starting channel synchronization…',
      });
      const nightStartedAt =
        input.actor.type === 'SCHEDULED_TASK' && input.actor.nightly
          ? new Date()
          : undefined;
      try {
        // Scheduled synchronization must select an account per capability,
        // not pin every section to the most recently linked administrator.
        const payload =
          input.selection || input.actor.type === 'SCHEDULED_TASK'
            ? {
                ...input.selection,
                ...(hasTrackedLinks ? { syncIncludeInviteLinks: true } : {}),
                saveSelection: false,
              }
            : undefined;
        const channelProgress = input.onProgress
          ? (
              item: BulkActionResultItem | TelegramChannelSyncProgressItem,
              stepCurrent: number,
              stepTotal: number,
            ) =>
              notify({
                phase: 'channel_progress',
                message:
                  item.message ||
                  ('action' in item ? item.action : 'Synchronizing channel…'),
                stepPhase: 'phase' in item ? item.phase : undefined,
                stageCurrent:
                  ('stageCurrent' in item ? item.stageCurrent : undefined) ??
                  stepCurrent,
                stageTotal:
                  ('stageTotal' in item ? item.stageTotal : undefined) ??
                  stepTotal,
              })
          : undefined;
        const outcome = channelProgress
          ? await channelService.syncNow(
              actorUserId,
              channel.id,
              payload,
              channelProgress,
            )
          : await channelService.syncNow(actorUserId, channel.id, payload);
        // An unrelated partial channel section must not block campaign metrics.
        const windows = dueWindows?.get(channel.id) ?? [];
        const byCampaign = new Map<string, string[]>();
        for (const window of windows) {
          const ids = byCampaign.get(window.campaignId) ?? [];
          ids.push(window.inviteLinkId);
          byCampaign.set(window.campaignId, ids);
        }
        for (const [campaignId, ids] of byCampaign) {
          try {
            const service = await (inviteWindows ??=
              this.moduleRef.resolve<AdCampaignInviteWindowsService>(
                AdCampaignInviteWindowsService,
                contextId,
                { strict: false },
              ));
            await service.refresh(actorUserId, campaignId, ids);
          } catch {
            notify({
              phase: 'channel_progress',
              message: 'Campaign invite interval could not be refreshed.',
            });
          }
        }
        if (outcome.status !== 'success') {
          failed += 1;
          const reason = this.outcomeFailureReason(outcome);
          // Limited visibility alone is a valid result, not an error.
          if (
            outcome.status === 'failed' ||
            outcome.steps?.some((step) => step.status === 'failed')
          )
            channelsWithErrors += 1;
          await this.warnChannel(
            input.workspaceId,
            channel.id,
            reason,
            nightStartedAt,
          );
          failures.push({
            channelId: channel.id,
            channelTitle: channel.title,
            reason,
          });
          notify({
            phase: 'channel_failed',
            message: reason,
          });
        } else {
          successful += 1;
          notify({
            phase: 'channel_completed',
            message: 'Channel synchronization completed.',
          });
        }
      } catch (error) {
        failed += 1;
        channelsWithErrors += 1;
        const reason = sanitizeStoredFailureReason(
          error,
          'Channel sync failed',
        );
        await this.warnChannel(
          input.workspaceId,
          channel.id,
          reason,
          nightStartedAt,
        );
        failures.push({
          channelId: channel.id,
          channelTitle: channel.title,
          reason,
        });
        notify({ phase: 'channel_failed', message: reason });
      }
    }
    return this.result(
      workspace.name,
      channels.length,
      successful,
      failed,
      skipped,
      failures,
      channelsWithErrors,
      startedAt,
    );
  }

  /** Production keeps warnings only; `reason` is already sanitized, links never reach the log. */
  private async warnChannel(
    workspaceId: string,
    channelId: string,
    reason: string,
    nightStartedAt?: Date,
  ) {
    // Links Telegram did not confirm in this run, whatever the cause. They keep their last counters.
    const unread =
      nightStartedAt &&
      (await this.prisma.telegramInviteLink
        .count({
          where: {
            workspaceId,
            telegramChannelId: channelId,
            isRevoked: false,
            OR: [
              { lastSyncedAt: null },
              { lastSyncedAt: { lt: nightStartedAt } },
            ],
          },
        })
        .catch(() => 'unknown'));
    this.logger.warn(
      `Channel sync incomplete for channel=${channelId}${unread === undefined ? '' : `, links not read=${unread}`}: ${reason}`,
    );
  }

  private outcomeFailureReason(outcome: {
    status: string;
    steps?: Array<{
      step?: string;
      status?: string;
      message?: string | null;
      errorCode?: string | null;
    }>;
  }) {
    const problems = (outcome.steps ?? [])
      .filter((step) => step.status === 'failed' || step.status === 'partial')
      .slice(0, 3)
      .map((step) => {
        const label = step.step || 'sync step';
        const detail =
          step.message || step.errorCode || `${step.status} result`;
        return `${label}: ${sanitizeStoredFailureReason(detail, 'step failed')}`;
      });
    return problems.length
      ? sanitizeStoredFailureReason(problems.join('; '), 'Channel sync failed')
      : `Channel sync finished with ${outcome.status} status`;
  }

  private async actorUserId(
    workspaceId: string,
    actor: TelegramWorkspaceFullSyncActor,
  ) {
    const membership = await this.prisma.workspaceMember.findFirst({
      where: {
        workspaceId,
        ...(actor.type === 'SYSTEM_BOT' || actor.type === 'MANUAL'
          ? { userId: actor.userId }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
      select: { userId: true },
    });
    if (!membership) {
      throw new ForbiddenException(
        'No authorized workspace actor is available',
      );
    }
    return membership.userId;
  }

  private result(
    workspaceName: string,
    total: number,
    successful: number,
    failed: number,
    skipped: number,
    failures: TelegramWorkspaceFullSyncResult['failures'],
    channelsWithErrors: number,
    startedAt: number,
  ): TelegramWorkspaceFullSyncResult {
    const durationMs = Date.now() - startedAt;
    return {
      workspaceName,
      total,
      successful,
      failed,
      skipped,
      durationMs,
      summary: `Synced ${successful}/${total} channels${failed ? `, ${failed} failed` : ''}${skipped ? `, ${skipped} skipped` : ''}.`,
      failures,
      channelsWithErrors,
    };
  }
}
