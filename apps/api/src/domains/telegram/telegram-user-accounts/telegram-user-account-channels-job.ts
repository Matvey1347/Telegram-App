import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  hasWorkspacePermission,
  type WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { sanitizeStoredFailureReason } from '../../../common/security/operational-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobAccessTarget,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import type { ImportUserAccountChannelItemDto } from './dto';
import type { AccountDialogs } from './telegram-user-account-channel-import';
import { TelegramUserAccountsService } from './telegram-user-accounts.service';

export const ACCOUNT_CHANNELS_KIND = 'channels.import_account';
const FAILED = 'TELEGRAM_CHANNEL_IMPORT_FAILED';

/** The channel is there, but its history is not: a retry reads it again. */
const unread = (reason: string | undefined) =>
  reason === undefined
    ? null
    : {
        code: 'TELEGRAM_CHANNEL_SYNC_FAILED',
        message: sanitizeStoredFailureReason(reason, 'Channel sync failed'),
      };

export type AccountChannelsPayload = {
  channels: {
    item: Pick<
      ImportUserAccountChannelItemDto,
      keyof ImportUserAccountChannelItemDto
    >;
    title: string;
    done?: true;
  }[];
};

/**
 * Adds channels of an account to the workspace one after another and reads
 * each of them. Adding a channel again updates the one that is there, so the
 * only record is the payload: a run after a restart or a retry takes the rest.
 */
@Injectable()
export class TelegramUserAccountChannelsJob implements OnModuleInit {
  constructor(
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: ACCOUNT_CHANNELS_KIND,
      // Reads for minutes: posts and ads must not wait for it.
      background: true,
      authorize: async (userId, job, action) =>
        action === 'view' || (await this.allowed(userId, job)),
      run: async (context) =>
        this.run(
          context,
          // Request-scoped: injecting it would keep this job unregistered.
          await resolveForWorkspace(
            this.moduleRef,
            TelegramUserAccountsService,
            context.job.workspaceId,
          ),
        ),
    });
  }

  /** The rule of `TelegramUserAccountsGuard`, which sees only requests. */
  private async allowed(
    userId: string,
    { workspaceId, subjectId }: Omit<WorkspaceJobAccessTarget, 'id'>,
  ) {
    const authorization = await resolveForWorkspace(
      this.moduleRef,
      WorkspaceAuthorizationService,
      workspaceId,
    );
    const access = await authorization.context(userId);
    if (hasWorkspacePermission(access, 'mtproto.manageAny')) return true;
    if (!subjectId || !hasWorkspacePermission(access, 'mtproto.manageOwn'))
      return false;
    const account = await this.prisma.telegramUserAccountIntegration.findFirst({
      where: { id: subjectId, workspaceId },
      select: { assignedMemberId: true },
    });
    return Boolean(account && account.assignedMemberId === access.memberId);
  }

  async run(
    { job, checkpoint, progress, keep }: WorkspaceJobKeepingContext,
    accounts: Pick<TelegramUserAccountsService, 'importChannels'>,
  ): Promise<WorkspaceJobRunResult> {
    const channels = (job.payload as AccountChannelsPayload).channels.map(
      (channel) => ({ ...channel }),
    );
    const failures: WorkspaceJobStepFailure[] = [];
    if (!(await this.allowed(job.actorUserId, job))) {
      return { status: 'FAILED', errorCode: 'FORBIDDEN' };
    }
    const report = () =>
      progress({
        phase: 'SYNCING',
        completed: channels.filter(({ done }) => done).length,
        failed: failures.length,
      });
    await report();
    // One read of the account's dialogs for the whole run.
    const known: AccountDialogs = {};
    for (const channel of channels) {
      if (channel.done) continue;
      await checkpoint();
      const error = await accounts
        .importChannels(
          job.actorUserId,
          job.subjectId ?? '',
          { channels: [channel.item] },
          undefined,
          known,
        )
        .then((result) =>
          result.channels.length
            ? unread(result.channels[0].readError)
            : result.success
              ? {
                  code: 'TELEGRAM_CHANNEL_IMPORT_NOT_FOUND',
                  message: 'The account no longer manages this channel',
                }
              : {
                  code: 'TELEGRAM_ACCOUNT_NOT_CONNECTED',
                  message: result.message,
                },
        )
        .catch((cause: unknown) => ({
          code: structuredErrorPayload(cause, FAILED, '').code,
          message: sanitizeStoredFailureReason(cause, 'Channel import failed'),
        }));
      if (error) {
        failures.push({
          stepKey: channel.item.telegramChannelId,
          title: channel.title,
          channel: null,
          error,
          retryable: true,
        });
      } else {
        channel.done = true;
        keep({ channels });
      }
      await report();
    }
    if (!failures.length) return { status: 'SUCCEEDED' };
    return failures.length < channels.length
      ? { status: 'PARTIAL', failures }
      : {
          status: 'FAILED',
          failures,
          errorCode: failures[0].error.code,
        };
  }
}
