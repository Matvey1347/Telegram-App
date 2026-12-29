import { HttpStatus, Injectable } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { StructuredHttpException } from '../../../common/http/structured-http-error';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  FOLLOW_UP_MAILING_KIND,
  FOLLOW_UP_MAILING_PERMISSION,
  type FollowUpMailingPayload,
} from './telegram-crm-follow-up-mailing-job';
import { TelegramCrmUnansweredFollowUpService } from './telegram-crm-unanswered-follow-up.service';

/** Accepts a text for every client who did not reply as one job. */
@Injectable()
export class TelegramCrmFollowUpMailingAdmissionService {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly unanswered: TelegramCrmUnansweredFollowUpService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    expectedWorkspaceId: string,
    text: string,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const { workspaceId } = await this.authorization.require(
      userId,
      FOLLOW_UP_MAILING_PERMISSION,
    );
    // Another tab has selected another workspace: those are other clients.
    if (workspaceId !== expectedWorkspaceId) {
      throw new StructuredHttpException(HttpStatus.CONFLICT, {
        code: 'CRM_WORKSPACE_CHANGED',
        message: 'The workspace was changed in another tab. Reload the page.',
      });
    }
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: FOLLOW_UP_MAILING_KIND,
      idempotencyKey,
      // Who has not replied may change before a lost answer is asked for again.
      fingerprint: { text },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const recipients: FollowUpMailingPayload['recipients'] = [];
    let cursor: string | undefined;
    do {
      const page = await this.unanswered.list(userId, workspaceId, cursor);
      recipients.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    if (!recipients.length) {
      throw new StructuredHttpException(HttpStatus.CONFLICT, {
        code: 'CRM_MAILING_NO_RECIPIENTS',
        message: 'There is nobody to write to: every client has replied.',
      });
    }
    const payload: FollowUpMailingPayload = { text, recipients };
    return this.jobs.admit({
      ...request,
      // One mailing of a workspace at a time: two would write to the same people.
      subject: { type: 'CRM_FOLLOW_UP', id: workspaceId, title: '' },
      payload,
      total: recipients.length,
      phase: 'SENDING',
    });
  }
}
