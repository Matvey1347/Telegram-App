import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { TelegramAdSaleEditJobDto } from './dto';
import { saleEditPayload, saleEditSteps } from './telegram-ad-sale-edit-plan';
import { MAX_DRAFT_BYTES } from './telegram-ad-sales-checkout-admission.service';
import { TelegramAdSalesEditWorkflowService } from './telegram-ad-sales-edit-workflow.service';

export const EDIT_SALE_KIND = 'ad_sale.edit';

/**
 * Accepts the edits of a deal as a job. What can be refused is refused here,
 * while the person still has the editor open.
 */
@Injectable()
export class TelegramAdSalesEditAdmissionService {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly workflow: TelegramAdSalesEditWorkflowService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    saleId: string,
    dto: TelegramAdSaleEditJobDto,
    idempotencyKey: string | undefined,
  ): Promise<WorkspaceJobAdmission> {
    // A validated body is a class instance; the job layer compares plain data.
    const edit = JSON.parse(JSON.stringify(dto)) as TelegramAdSaleEditJobDto;
    const request = {
      workspaceId: await this.workspace.resolveWorkspaceIdForUser(userId),
      actorUserId: userId,
      kind: EDIT_SALE_KIND,
      idempotencyKey,
      fingerprint: { saleId, edit },
    } as const;
    const replay = await this.jobs.findReplay(request);
    if (replay) return replay;
    if (Buffer.byteLength(JSON.stringify(edit)) > MAX_DRAFT_BYTES) {
      throw new BadRequestException('The post drafts are too large');
    }
    const sale = await this.workflow.validate(userId, saleId, edit);
    const payload = saleEditPayload(edit, sale, new Date());
    const steps = saleEditSteps(payload);
    if (!steps.length) {
      throw new BadRequestException('There is nothing to save');
    }
    // A post must neither miss its new time behind long jobs nor go out at the
    // time it is being moved from.
    const due = edit.placements.flatMap((item) => {
      const saved = payload.before.placements.find(({ id }) => id === item.id);
      const waits = saved?.status === 'SCHEDULED';
      return waits || item.managedPostDraft
        ? [item.scheduledAt, ...(waits ? [saved.scheduledAt] : [])].map((at) =>
            Date.parse(at),
          )
        : [];
    });
    return this.jobs.admit({
      ...request,
      subject: {
        type: 'TELEGRAM_AD_SALE',
        id: saleId,
        title: sale.title || sale.advertiserName,
      },
      payload: payload as unknown as Prisma.InputJsonValue,
      total: steps.length,
      phase: 'SAVING',
      deadlineAt: due.length ? new Date(Math.min(...due)) : null,
    });
  }
}
