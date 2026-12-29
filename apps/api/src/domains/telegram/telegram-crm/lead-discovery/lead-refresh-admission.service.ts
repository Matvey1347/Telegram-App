import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  LeadSourceView,
  WorkspaceJobAdmission,
} from '@telegram-system/shared';
import { StructuredHttpException } from '../../../../common/http/structured-http-error';
import { WorkspaceJobsService } from '../../../operations/workspace-jobs/workspace-jobs.service';
import { TelegramLeadPolicy } from './lead-policy.service';
import { TelegramLeadReadService } from './lead-read.service';
import {
  LEADS_REFRESH_KIND,
  type LeadsRefreshPayload,
} from './lead-refresh-job';

const readable = (source: LeadSourceView) =>
  Boolean(source.accountId && source.channelId) &&
  source.monitoringState !== 'DISABLED';

/** Accepts a refresh of one lead source, or of all, as a job. */
@Injectable()
export class TelegramLeadRefreshAdmissionService {
  constructor(
    private readonly policy: TelegramLeadPolicy,
    private readonly read: TelegramLeadReadService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    sourceId: string | null,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const { workspaceId } = await this.policy.access(userId, 'manage');
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: LEADS_REFRESH_KIND,
      idempotencyKey,
      fingerprint: { sourceId },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const found = sourceId
      ? [await this.read.source(userId, sourceId)]
      : await this.all(userId);
    const sources = found.filter(readable).map(({ id, title }) => ({
      id,
      title,
    }));
    if (!sources.length) {
      throw new StructuredHttpException(HttpStatus.CONFLICT, {
        code: 'LEAD_REFRESH_NOTHING_TO_READ',
        message: 'No connected source that is turned on.',
      });
    }
    const payload: LeadsRefreshPayload = { sources };
    return this.jobs.admit({
      ...request,
      subject: {
        type: 'LEAD_SOURCES',
        id: sourceId ?? workspaceId,
        title: sourceId ? sources[0].title : '',
      },
      payload,
      total: sources.length,
      phase: 'SYNCING',
    });
  }

  private async all(userId: string) {
    const sources: LeadSourceView[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.read.sources(userId, { limit: 50, cursor });
      sources.push(...page.items);
      cursor = (page.hasMore && page.nextCursor) || undefined;
    } while (cursor);
    return sources;
  }
}
