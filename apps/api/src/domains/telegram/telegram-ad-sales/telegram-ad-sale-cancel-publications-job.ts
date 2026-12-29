import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { WorkspaceJobStepFailure } from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { authorizeAdSaleJob } from './telegram-ad-sale-job-access';
import { hasPublicationToCancel } from './telegram-ad-sales-publication-cancellation';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

export const CANCEL_PUBLICATIONS_KIND = 'ad_sale.cancel_publications';
const FAILED = 'AD_SALE_CANCEL_PUBLICATIONS_FAILED';
const PUBLISHED = 'AD_SALE_CANCEL_PUBLICATIONS_PUBLISHED';

export type CancelPublicationsPayload = { placementIds: string[] };

export type CancelPublicationsPorts = {
  sales: Pick<TelegramAdSalesService, 'getPublications' | 'cancelPublication'>;
  channels: (ids: string[]) => Promise<{ id: string; title: string }[]>;
};

/**
 * Cancels the publications of a sale that are not out yet, the nearest first.
 * What is done is read from the placements, so a run after a restart takes only
 * the ones that are left, and none that were added after the request.
 */
@Injectable()
export class TelegramAdSaleCancelPublicationsJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: CANCEL_PUBLICATIONS_KIND,
      authorize: (userId, job, action) =>
        authorizeAdSaleJob(this.moduleRef, userId, job, action),
      run: async (context) => {
        const { workspaceId } = context.job;
        return this.run(context, {
          // Request-scoped: injecting it would keep this job unregistered.
          sales: await resolveForWorkspace(
            this.moduleRef,
            TelegramAdSalesService,
            workspaceId,
          ),
          channels: (ids) =>
            this.prisma.telegramChannel.findMany({
              where: { id: { in: ids }, workspaceId },
              select: { id: true, title: true },
            }),
        });
      },
    });
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    { sales, channels }: CancelPublicationsPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { actorUserId: userId } = job;
    const saleId = job.subjectId ?? '';
    const { placementIds } = job.payload as CancelPublicationsPayload;
    let publications: Awaited<ReturnType<typeof sales.getPublications>>;
    try {
      publications = await sales.getPublications(userId, saleId);
    } catch (error) {
      // The sale was deleted, or its author no longer reaches it.
      if (!(error instanceof HttpException)) throw error;
      return { status: 'FAILED', errorCode: FAILED };
    }
    const asked = publications.placements
      .filter(({ id }) => placementIds.includes(id))
      .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
    const failed: {
      placement: (typeof asked)[number];
      failure: Omit<WorkspaceJobStepFailure, 'channel'>;
    }[] = [];
    // A placement that is no longer in the sale has nothing left to cancel.
    let completed = placementIds.length - asked.length;
    const report = () =>
      progress({ phase: 'DELETING', completed, failed: failed.length });
    const fail = (
      placement: (typeof asked)[number],
      code: string,
      message: string,
    ) =>
      failed.push({
        placement,
        failure: {
          stepKey: placement.id,
          error: { code, message },
          retryable: code !== PUBLISHED,
        },
      });

    for (const placement of asked) {
      if (['PUBLISHED', 'COMPLETED'].includes(placement.status)) {
        fail(placement, PUBLISHED, 'The post is already published');
      } else if (!hasPublicationToCancel(placement)) {
        completed += 1;
      } else {
        // Outside the `try`: a stop must end the run, not count as a failure.
        await checkpoint();
        try {
          await sales.cancelPublication(userId, saleId, placement.id);
          completed += 1;
        } catch (error) {
          const { message } = structuredErrorPayload(
            error,
            FAILED,
            'Could not cancel the publication',
          );
          fail(placement, FAILED, message ?? '');
        }
      }
      await report();
    }
    if (!failed.length) return { status: 'SUCCEEDED' };

    const titles = await channels(
      failed.map(({ placement }) => placement.telegramChannelId),
    ).catch(() => []);
    const failures = failed.map(({ placement, failure }) => {
      const channel = titles.find(
        ({ id }) => id === placement.telegramChannelId,
      );
      return {
        ...failure,
        channel: channel ? { ...channel, avatarPresentation: null } : null,
      };
    });
    if (completed) return { status: 'PARTIAL', failures };
    const allOut = failures.every(({ error }) => error.code === PUBLISHED);
    return {
      status: 'FAILED',
      failures,
      errorCode: allOut ? PUBLISHED : FAILED,
    };
  }
}
