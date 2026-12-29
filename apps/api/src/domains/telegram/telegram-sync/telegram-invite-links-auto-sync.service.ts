import { Injectable, Logger } from '@nestjs/common';
import {
  TelegramChannelDataType,
  TelegramSourceType,
  TelegramUserAccountStatus,
} from '@prisma/client';
import { normalizeTelegramInviteLink } from '@telegram-system/shared/telegram-invite-link';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { deploymentFlag } from '../../../config/deployment-config';
import type { TelegramInviteLinksResult } from '@api/telegram/shared/mtproto/telegram-invite-links.types';
import { InviteLinkDiscoveryBudget } from './invite-link-discovery-budget';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramChannelAccessService } from '../telegram-channels/telegram-channel-access.service';
import { TelegramInviteAttributionService } from '../telegram-channels/telegram-invite-attribution.service';
import { remoteInviteLinkPayload } from '../telegram-channels/telegram-invite-remote-payload';
import { addLinksOfOtherAdmins, inviteReadStopped } from '../telegram-channels/telegram-invite-read-union';
import { inviteReadStop } from '@api/telegram/shared/mtproto/telegram-invite-read-stop';
import { savePendingJoinRequests } from '../telegram-channels/telegram-channel-pending-join-requests';
import { TelegramChannelsSupportService } from '../telegram-channels/telegram-channels-support.service';
import { TelegramInviteMembershipService } from '../telegram-channels/telegram-invite-membership.service';

type InviteAttributionMaps = ReturnType<
  TelegramInviteAttributionService['buildInviteAttributionMaps']
>;

type InviteReader = Awaited<
  ReturnType<TelegramChannelAccessService['connectedAccount']>
>;

/**
 * Emergency gate, on by default. While off, configs stay disarmed, cannot be
 * enabled or run by hand, and new configs are created disabled, so a rollback
 * to a build without this task never meets an enabled config.
 */
export const inviteLinkDiscoveryEnabled = () =>
  deploymentFlag('INVITE_LINKS_DISCOVERY_ENABLED') !== 'false';

/**
 * Channels the frequent invite-link discovery covers: the same stored criteria
 * the run uses to pick an account (an MTProto source with invite-link rights
 * whose account is connected with a session), so arming and execution agree.
 */
export async function inviteLinkAutoSyncChannelWhere(
  prisma: Pick<PrismaService, 'telegramUserAccountIntegration'>,
  workspaceId: string,
) {
  const accounts = await prisma.telegramUserAccountIntegration.findMany({
    where: {
      workspaceId,
      isActive: true,
      status: TelegramUserAccountStatus.connected,
      sessionEncrypted: { not: null },
      sessionIv: { not: null },
      sessionAuthTag: { not: null },
    },
    select: { id: true },
  });
  return {
    workspaceId,
    isActive: true,
    archivedAt: null,
    autoSyncEnabled: true,
    syncIncludeInviteLinks: true,
    sourceAccesses: {
      some: {
        sourceType: TelegramSourceType.MTPROTO,
        canManageInviteLinks: true,
        sourceId: { in: accounts.map(({ id }) => id) },
      },
    },
  };
}

/**
 * Adds invite links created outside Nexeloq to the link catalog as Telegram
 * reports them. It only inserts links the catalog does not have yet, with an
 * insert that leaves a concurrently created row untouched: counters,
 * revocation and history of known links stay with the daily full sync and the
 * campaign/VP flows. Besides that it keeps the size of the request queue current.
 * Accounts come from stored access records: the channel owner reads first, and
 * without a complete owner read the other administrators are read as well.
 */
@Injectable()
export class TelegramInviteLinksAutoSyncService {
  private readonly logger = new Logger(TelegramInviteLinksAutoSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: TelegramChannelAccessService,
    private readonly mtprotoClient: TelegramMtprotoClient,
    private readonly attribution: TelegramInviteAttributionService,
    private readonly membership: TelegramInviteMembershipService,
    private readonly support: TelegramChannelsSupportService,
    readonly budget: InviteLinkDiscoveryBudget = new InviteLinkDiscoveryBudget(),
  ) {}

  async syncWorkspace(workspaceId: string): Promise<{
    summary: string;
    details: unknown;
    continueAfterMs?: number;
  }> {
    if (!inviteLinkDiscoveryEnabled()) {
      // Configs stay disarmed while the flag is off; a stray run does nothing.
      notifyScheduledTaskDueWorkChanged(`workspace-auto-sync:${workspaceId}`);
      return {
        summary: 'Invite-link discovery is switched off.',
        details: { enabled: false },
      };
    }
    const eligible = await this.prisma.telegramChannel.findMany({
      where: await inviteLinkAutoSyncChannelWhere(this.prisma, workspaceId),
      orderBy: { id: 'asc' },
      select: {
        id: true,
        username: true,
        telegramChatId: true,
        inviteLink: true,
        telegramAccessHash: true,
        inviteLinksSyncFrom: true,
        inviteMembershipLastEventId: true,
        inviteDiscoveryCheckedAt: true,
      },
    });
    // Armed state can lag an archive or lost access; an empty selection asks
    // the scheduler to re-evaluate eligibility, which disarms the task.
    if (!eligible.length) {
      notifyScheduledTaskDueWorkChanged(`workspace-auto-sync:${workspaceId}`);
    }
    // The durable cursor keeps a pass going in batches across restarts.
    const due = this.budget.due(eligible);
    const pauseLeft = due.length ? this.budget.pauseLeftMs(eligible) : 0;
    if (pauseLeft > 0) {
      // The previous batch read less than the pause ago (a restart or an early
      // trigger): read nothing and come back when the pause is over.
      return {
        summary: `Invite-link discovery waits ${Math.ceil(pauseLeft / 1000)}s between batches; ${due.length} channels remain.`,
        details: { channels: eligible.length, remaining: due.length },
        continueAfterMs: pauseLeft,
      };
    }
    const channels = due.slice(0, this.budget.limits.maxChannelsPerRun);
    let settledChannels = 0;
    let maps: InviteAttributionMaps | undefined;
    const stopped = new Set<string>();
    const budget = {
      deferred: (id: string) => stopped.has(id) || this.budget.deferred(id),
      pace: () => this.budget.pace(),
      recordFloodWait: (id: string, ...signals: unknown[]) => this.budget.recordFloodWait(id, ...signals),
    };
    const counts = {
      complete: 0,
      partial: 0,
      deferred: 0,
      failed: 0,
      imported: 0,
      withoutLink: 0,
    };
    for (const channel of channels) {
      let accountId: string | undefined;
      let settled = false;
      try {
        accountId = await this.access.bestMtprotoAccountId(
          workspaceId,
          channel.id,
          TelegramChannelDataType.INVITE_LINKS,
        );
        if (!accountId) throw new Error('No invite-capable account.');
        let remote: TelegramInviteLinksResult = {
          scope: 'PARTIAL_ADMINS',
          expectedTotalLinks: null,
          admins: [],
          links: [],
          warnings: [],
        };
        let reader: InviteReader | null = null;
        let failure: unknown;
        let timedOut = false;
        const stop = (id: string, signals: unknown[]) => {
          stopped.add(id);
          if (signals.some((signal) => inviteReadStop(signal)?.kind === 'timeout')) timedOut = true;
        };
        let limited = budget.deferred(accountId);
        if (!limited) {
          try {
            const account = await this.access.connectedAccount(
              workspaceId,
              channel.id,
              accountId,
            );
            await this.budget.pace();
            remote = await this.mtprotoClient.getAllChannelInviteLinks({
              ...this.access.accountCredentials(account),
              channel: this.access.mtprotoChannelReference(channel),
              createdFrom: channel.inviteLinksSyncFrom,
              sharedInviteRead: true,
            });
            limited = budget.recordFloodWait(accountId, ...remote.warnings) || inviteReadStopped(remote.warnings);
            if (inviteReadStopped(remote.warnings)) stop(accountId, remote.warnings);
            if (!limited) reader = account;
          } catch (error) {
            this.budget.recordFloodWait(accountId, error);
            if (inviteReadStopped([error])) stop(accountId, [error]);
            failure = error;
          }
        }
        // Without a complete owner read every other administrator is asked too.
        const other = await addLinksOfOtherAdmins(
          {
            sources: this.access,
            access: this.access,
            telegram: this.mtprotoClient,
          },
          {
            workspaceId,
            channelId: channel.id,
            accountId,
            channel: this.access.mtprotoChannelReference(channel),
            createdFrom: channel.inviteLinksSyncFrom,
            remote,
            budget,
            onStopped: stop,
          },
        );
        // Preserve Telegram's structured error for flood-wait handling upstream.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        if (failure && !other.answered) throw failure;
        counts.imported += await this.insertMissing(
          workspaceId,
          channel.id,
          remote.links,
          () =>
            (maps ??= this.attribution.buildInviteAttributionMaps(workspaceId)),
        );
        // This run reads the live queue anyway: dropping it left the number of
        // the last full sync on screen after requests had been approved.
        if (
          await savePendingJoinRequests(
            this.prisma,
            workspaceId,
            channel.id,
            remote.pendingJoinRequestsCount,
          )
        ) {
          // The full sync skips its audience point when the number is already stored.
          await this.support.createAudienceSnapshotSafely(
            channel.id,
            'invite-links',
          );
        }
        reader ??= other.reader;
        if (!reader && timedOut && (!failure || other.answered)) {
          counts.partial += 1;
          settled = true;
        } else if (!reader) {
          // Cut short by a rate limit: links found are kept, the rest waits.
          counts.deferred += 1;
        } else {
          const membership = await this.recordMembership(workspaceId, channel, reader, stop);
          counts.withoutLink += membership?.withoutLink ?? 0;
          settled = true;
          if (remote.scope === 'ALL_ADMINS') {
            counts.complete += 1;
          } else {
            // Links found are kept, but the channel's coverage was incomplete.
            counts.partial += 1;
            this.logger.warn(
              `Invite-link discovery read only part of channel=${channel.id}: ${remote.warnings.length} warnings`,
            );
            if (remote.warnings.some((warning) => warning.startsWith('INVITE_READ_TIMEOUT: Telegram exported chat invites request'))) {
              this.logger.warn(`Invite-link discovery channel=${channel.id}: Telegram exported chat invites request timed out`);
            }
          }
        }
      } catch (error) {
        // A FLOOD_WAIT defers the account's channels until the wait is over.
        const limited =
          accountId !== undefined &&
          (this.budget.recordFloodWait(accountId, error) ||
            (error instanceof Error &&
              /already in progress|temporarily unavailable after timeout/.test(
                error.message,
              )));
        counts[limited ? 'deferred' : 'failed'] += 1;
        settled = !limited;
        this.logger.warn(
          `Invite-link discovery ${limited ? 'rate-limited' : 'failed'} for channel=${channel.id}: ${sanitizeOperationalError(error, 'unknown error')}`,
        );
      }
      if (settled) {
        settledChannels += 1;
        await this.markChecked(workspaceId, channel.id);
      }
    }
    const remaining = due.length - settledChannels;
    const { complete, partial, deferred, failed, imported, withoutLink } = counts;
    const summary = `Checked invite links of ${complete}/${eligible.length} channels; ${imported} new links${
      partial ? `, ${partial} partial` : ''
    }${deferred ? `, ${deferred} deferred by rate limit` : ''}${
      failed ? `, ${failed} failed` : ''
    }${withoutLink ? `, ${withoutLink} without link` : ''}.`;
    // Isolated channel problems keep the run going, but a run in which no
    // channel could be read completely must surface as a failed task.
    if (!remaining && !complete && (partial || failed)) {
      throw new Error(`Invite-link discovery incomplete. ${summary}`);
    }
    return {
      summary,
      details: {
        channels: eligible.length,
        selected: channels.length,
        remaining,
        ...counts,
      },
      // An unfinished pass continues in a later batch, after a pause.
      ...(remaining
        ? { continueAfterMs: this.budget.continuationDelayMs() }
        : {}),
    };
  }

  /** Persists the pass cursor; a failure only repeats one read later. */
  private async markChecked(workspaceId: string, channelId: string) {
    try {
      await this.prisma.telegramChannel.updateMany({
        where: { id: channelId, workspaceId },
        data: { inviteDiscoveryCheckedAt: this.budget.checkedAt() },
      });
    } catch (error) {
      this.logger.warn(
        `Invite-link discovery cursor not saved for channel=${channelId}: ${sanitizeOperationalError(error, 'unknown error')}`,
      );
    }
  }

  /**
   * Joins and leaves per link come from the channel admin log, which Telegram
   * keeps for about 48 hours; this run reads it so they are not lost. A read
   * failure never fails link discovery, it only waits for the next run.
   */
  private async recordMembership(
    workspaceId: string,
    channel: Parameters<
      TelegramChannelAccessService['mtprotoChannelReference']
    >[0] & {
      id: string;
      inviteMembershipLastEventId: bigint | null;
    },
    account: InviteReader,
    onStopped: (accountId: string, signals: unknown[]) => void,
  ) {
    try {
      await this.budget.pace();
      const read = await this.mtprotoClient.getChannelInviteMembershipEvents({
        ...this.access.accountCredentials(account),
        channel: this.access.mtprotoChannelReference(channel),
        minEventId: channel.inviteMembershipLastEventId?.toString() ?? null,
      });
      const counts = await this.membership.record(workspaceId, channel.id, read.events);
      if (read.truncated || (read.diagnostics?.events ?? 0) > 0) {
        this.logger.warn(
          `Invite membership channel=${channel.id} diagnostics=${JSON.stringify(read.diagnostics ?? {})} counts=${JSON.stringify(counts ?? {})}`,
        );
      }
      if (read.truncated) {
        // The unread tail lies below the pages read: moving the position up
        // would skip it for good, so keep it and reread (events are idempotent).
        this.logger.warn(
          `Invite membership read of channel=${channel.id} hit the page cap; position not advanced.`,
        );
        return counts;
      }
      // Saved only after the events are recorded, so a failed run rereads them.
      if (read.newestEventId) {
        await this.prisma.telegramChannel.updateMany({
          where: { id: channel.id, workspaceId },
          data: { inviteMembershipLastEventId: BigInt(read.newestEventId) },
        });
      }
      return counts;
    } catch (error) {
      const limited = this.budget.recordFloodWait(account.id, error);
      if (limited || inviteReadStopped([error])) onStopped(account.id, [error]);
      this.logger.warn(
        `Invite membership read failed for channel=${channel.id}: ${sanitizeOperationalError(error, 'unknown error')}`,
      );
    }
  }

  /** Create-only insert: a row created concurrently is left untouched. */
  private async insertMissing(
    workspaceId: string,
    channelId: string,
    links: TelegramInviteLinksResult['links'],
    maps: () => Promise<Awaited<InviteAttributionMaps>>,
  ) {
    const newLinks = await this.linksMissingFromCatalog(
      workspaceId,
      channelId,
      links,
    );
    if (!newLinks.length) return 0;
    const resolvedMaps = await maps();
    const observedAt = new Date();
    const { count } = await this.prisma.telegramInviteLink.createMany({
      data: newLinks.map((link) => {
        const { payload } = remoteInviteLinkPayload({
          link,
          maps: resolvedMaps,
          existing: null,
          observedAt,
        });
        // With no existing row an unobserved counter is left unset.
        return {
          workspaceId,
          telegramChannelId: channelId,
          url: link.url,
          ...payload,
          joinedCount: payload.joinedCount ?? undefined,
          requestedCount: payload.requestedCount ?? undefined,
        };
      }),
      skipDuplicates: true,
    });
    return count;
  }

  /** One bounded lookup per channel; legacy joinchat rows match `+hash`. */
  private async linksMissingFromCatalog<T extends { url: string }>(
    workspaceId: string,
    channelId: string,
    links: T[],
  ) {
    if (!links.length) return [];
    const key = (url: string) => normalizeTelegramInviteLink(url) ?? url;
    const variants = links.flatMap(({ url }) => {
      const canonical = key(url);
      return [
        url,
        canonical,
        canonical.replace('https://t.me/+', 'https://t.me/joinchat/'),
      ];
    });
    const known = await this.prisma.telegramInviteLink.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        url: { in: [...new Set(variants)] },
      },
      select: { url: true },
    });
    const knownKeys = new Set(known.map(({ url }) => key(url)));
    return links.filter(({ url }) => !knownKeys.has(key(url)));
  }
}
