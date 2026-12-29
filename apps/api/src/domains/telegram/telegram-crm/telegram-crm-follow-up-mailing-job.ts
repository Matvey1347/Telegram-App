import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  hasWorkspacePermission,
  type WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import { getTelegramFloodWaitSeconds } from '@api/telegram/shared/mtproto/telegram-session-errors';
import { sanitizeStoredFailureReason } from '../../../common/security/operational-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  isRejectedSend,
  TelegramCrmManualSendService,
} from './telegram-crm-manual-send.service';
import { CRM_RUNTIME_ELSEWHERE } from './telegram-crm-runtime-operations';

export const FOLLOW_UP_MAILING_KIND = 'crm.follow_up_mailing';
export const FOLLOW_UP_MAILING_PERMISSION = 'adSales.crm.sendManualMessages';

export type FollowUpMailingPayload = {
  text: string;
  recipients: {
    conversationId: string;
    waterline: string;
    title: string;
    done?: true;
  }[];
};

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : '';

/** Telegram refuses this account for a while: the next client gets the same. */
const limited = (error: unknown) =>
  Boolean(getTelegramFloodWaitSeconds(error)) ||
  (error instanceof HttpException && error.getStatus() === 429) ||
  /FLOOD|RATE_LIMIT/i.test(messageOf(error));

/** Why one client was left without a message that is known to be sent. */
function refusal(error: unknown) {
  const reason = messageOf(error);
  if (reason === 'CRM_FOLLOW_UP_NO_LONGER_ELIGIBLE') {
    return {
      retryable: false,
      error: { code: reason, message: 'The client no longer waits for us' },
    };
  }
  // An earlier attempt left no receipt: it is never sent a second time.
  const claimed = /OUTCOME_UNKNOWN|OPERATION_CONFLICT/.test(reason);
  const refused =
    isRejectedSend(error) ||
    (error instanceof HttpException && error.getStatus() < 500);
  return {
    retryable: !claimed,
    error: {
      code:
        refused && !claimed ? 'CRM_MAILING_REFUSED' : 'CRM_MAILING_UNCONFIRMED',
      message: sanitizeStoredFailureReason(error, 'Message was not confirmed'),
    },
  };
}

/**
 * Sends one text to every client who did not reply, one after another. The key
 * of a message is the client's last message from us, and `send` keeps a claim
 * for that key: a message asked for twice, after a restart or by a retry, is
 * never sent twice.
 */
@Injectable()
export class TelegramCrmFollowUpMailingJob implements OnModuleInit {
  constructor(
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: FOLLOW_UP_MAILING_KIND,
      // Up to an hour without a post time: posts and ads must not wait for it.
      background: true,
      // The failures name clients of the author, maybe not of another member.
      authorize: async (userId, { workspaceId, actorUserId }) => {
        const authorization = await resolveForWorkspace(
          this.moduleRef,
          WorkspaceAuthorizationService,
          workspaceId,
        );
        const access = await authorization.context(userId);
        const can = (permission: string) =>
          hasWorkspacePermission(access, permission);
        return (
          can(FOLLOW_UP_MAILING_PERMISSION) &&
          (can('adSales.crm.viewAny') ||
            (userId === actorUserId && can('adSales.crm.viewOwn')))
        );
      },
      run: async (context) =>
        this.run(
          context,
          // Request-scoped: injecting it would keep this job unregistered.
          await resolveForWorkspace(
            this.moduleRef,
            TelegramCrmManualSendService,
            context.job.workspaceId,
          ),
        ),
    });
  }

  /** `send` checks the author's rights and the client again for each message. */
  async run(
    { job, checkpoint, progress, keep }: WorkspaceJobKeepingContext,
    messages: Pick<TelegramCrmManualSendService, 'send'>,
  ): Promise<WorkspaceJobRunResult> {
    const { text, ...payload } = job.payload as FollowUpMailingPayload;
    const recipients = payload.recipients.map((item) => ({ ...item }));
    const failures: WorkspaceJobStepFailure[] = [];
    const sent = () => recipients.filter(({ done }) => done).length;
    const report = () =>
      progress({
        phase: 'SENDING',
        completed: sent(),
        failed: failures.length,
      });
    const finish = (errorCode?: string): WorkspaceJobRunResult => {
      if (!failures.length) return { status: 'SUCCEEDED' };
      return sent()
        ? { status: 'PARTIAL', failures, errorCode }
        : {
            status: 'FAILED',
            failures,
            errorCode: errorCode ?? failures[0].error.code,
          };
    };
    await report();
    for (const recipient of recipients) {
      if (recipient.done) continue;
      const { conversationId, waterline, title } = recipient;
      await checkpoint();
      try {
        await messages.send(job.actorUserId, conversationId, {
          text,
          clientIdempotencyKey: `follow-up:${waterline}`,
          followUpWaterline: waterline,
        });
        recipient.done = true;
        keep({ text, recipients });
      } catch (error) {
        if (messageOf(error) === CRM_RUNTIME_ELSEWHERE) {
          // Nobody was written to: closes the step, so the job runs later.
          await report();
          throw error;
        }
        const stop = limited(error);
        failures.push({
          stepKey: conversationId,
          title,
          channel: null,
          ...(stop
            ? {
                retryable: true,
                error: {
                  code: 'CRM_MAILING_LIMITED',
                  message: 'Telegram limits messages of this account',
                },
              }
            : refusal(error)),
        });
        if (stop) {
          await report();
          return finish('CRM_MAILING_LIMITED');
        }
      }
      await report();
    }
    return finish();
  }
}
