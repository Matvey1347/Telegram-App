import type { ScheduledTaskSchedule } from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  inviteLinkAutoSyncChannelWhere,
  inviteLinkDiscoveryEnabled,
} from '../../telegram/telegram-sync/telegram-invite-links-auto-sync.service';
import { computeNextRunAt } from './schedule-utils';

const CHANNEL_AUTO_SYNC_KEYS = [
  'telegram.channels.full_sync',
  'telegram.post_metrics.sync',
  'telegram.broadcast_stats.sync',
  'telegram.daily_analytics.sync',
];
const CRM_SYNC_KEY = 'telegram.crm.sync';
// Armed only when a channel matches the invite job's own selection.
const INVITE_LINKS_SYNC_KEY = 'telegram.invite_links.sync';

export class ScheduledTaskAutomaticEligibility {
  constructor(private readonly prisma: PrismaService) {}

  async recover() {
    const configs = await this.prisma.scheduledTaskConfig.findMany({
      where: {
        taskKey: {
          in: [...CHANNEL_AUTO_SYNC_KEYS, INVITE_LINKS_SYNC_KEY, CRM_SYNC_KEY],
        },
        workspaceId: { not: null },
      },
      select: { workspaceId: true },
      distinct: ['workspaceId'],
    });
    // One workspace at a time: startup recovery must never take more than a
    // couple of pool connections from publication.
    for (const { workspaceId } of configs) {
      if (workspaceId) await this.refreshWorkspace(workspaceId);
    }
  }

  async refreshWorkspace(workspaceId: string) {
    // Recovery may wait on a table lock. Never occupy several publication
    // pool connections with simultaneous eligibility queries for one workspace.
    const eligibleChannels = await this.prisma.telegramChannel.count({
      where: { workspaceId, isActive: true, autoSyncEnabled: true },
    });
    const inviteChannels = inviteLinkDiscoveryEnabled()
      ? await this.prisma.telegramChannel.count({
          where: await inviteLinkAutoSyncChannelWhere(this.prisma, workspaceId),
        })
      : 0;
    const eligibleCrmAccounts =
      await this.prisma.telegramUserAccountIntegration.count({
        where: {
          workspaceId,
          isActive: true,
          status: 'connected',
          crmSyncEnabled: true,
        },
      });
    await this.refreshKeys(
      workspaceId,
      CHANNEL_AUTO_SYNC_KEYS,
      eligibleChannels > 0,
    );
    await this.refreshKeys(
      workspaceId,
      [INVITE_LINKS_SYNC_KEY],
      inviteChannels > 0,
    );
    await this.refreshKeys(
      workspaceId,
      [CRM_SYNC_KEY],
      eligibleCrmAccounts > 0,
    );
  }

  private async refreshKeys(
    workspaceId: string,
    taskKeys: string[],
    eligible: boolean,
  ) {
    if (eligible) {
      const configs = await this.prisma.scheduledTaskConfig.findMany({
        where: {
          workspaceId,
          taskKey: { in: taskKeys },
          enabled: false,
          autoDisarmed: true,
        },
        select: { id: true, schedule: true, updatedAt: true },
        orderBy: { taskKey: 'asc' },
      });
      // One update at a time: recovery must not fan out over the pool. The
      // update is conditional on the snapshot, so a manual disable made in
      // the meantime is kept.
      for (const config of configs) {
        const oldSchedule = config.schedule as ScheduledTaskSchedule;
        const migrateInviteSchedule =
          taskKeys.includes(INVITE_LINKS_SYNC_KEY) &&
          oldSchedule.frequency === 'INTERVAL' &&
          oldSchedule.intervalMinutes === 360;
        const schedule: ScheduledTaskSchedule = migrateInviteSchedule
          ? { frequency: 'DAILY', time: '23:00', timezone: 'Europe/Warsaw' }
          : oldSchedule;
        await this.prisma.scheduledTaskConfig.updateMany({
          where: {
            id: config.id,
            enabled: false,
            autoDisarmed: true,
            updatedAt: config.updatedAt,
          },
          data: {
            enabled: true,
            autoDisarmed: false,
            ...(migrateInviteSchedule ? { schedule } : {}),
            nextScheduledRunAt: computeNextRunAt(schedule, new Date()),
          },
        });
      }
      return;
    }
    await this.prisma.scheduledTaskConfig.updateMany({
      where: {
        workspaceId,
        taskKey: { in: taskKeys },
        enabled: true,
      },
      data: {
        enabled: false,
        autoDisarmed: true,
        nextScheduledRunAt: null,
        scheduledClaimOwner: null,
        scheduledClaimExpiresAt: null,
      },
    });
  }
}
