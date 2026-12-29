import { BadRequestException, Injectable } from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import { CANCEL_PUBLICATIONS_KIND } from './telegram-ad-sale-cancel-publications-job';
import { hasPublicationToCancel } from './telegram-ad-sales-publication-cancellation';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

/** Accepts the cancellation of the unpublished posts of a sale as a job. */
@Injectable()
export class TelegramAdSalesCancelPublicationsAdmissionService {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly sales: TelegramAdSalesService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    saleId: string,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    const request = {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
      actorUserId: userId,
      kind: CANCEL_PUBLICATIONS_KIND,
      idempotencyKey,
      fingerprint: { saleId },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    const { title, placements } = await this.sales.getPublications(
      userId,
      saleId,
    );
    const placementIds = placements
      .filter(hasPublicationToCancel)
      .map(({ id }) => id);
    if (!placementIds.length) {
      throw new BadRequestException(
        'This deal has no unpublished placements to cancel',
      );
    }
    return this.jobs.admit({
      ...request,
      subject: { type: 'TELEGRAM_AD_SALE', id: saleId, title },
      payload: { placementIds, admittedAt: new Date().toISOString() },
      total: placementIds.length,
      phase: 'DELETING',
      // Publications are served first: a removal never takes their place.
      deadlineAt: null,
    });
  }
}
