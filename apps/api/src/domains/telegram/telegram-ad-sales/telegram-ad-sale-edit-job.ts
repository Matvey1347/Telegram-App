import {
  ConflictException,
  HttpException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  TelegramAdSale,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import {
  structuredErrorPayload,
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramChannelsService } from '../telegram-channels/telegram-channels.service';
import { authorizeAdSaleJob } from './telegram-ad-sale-job-access';
import {
  isTooLateToSend,
  SCHEDULED,
  UNSENT,
} from './telegram-ad-sale-checkout-job';
import {
  paymentEditState,
  placementEditState,
  pricingSaved,
  saleEditSteps,
  type SaleEditPayload,
  type SaleEditStep,
} from './telegram-ad-sale-edit-plan';
import { EDIT_SALE_KIND } from './telegram-ad-sales-edit-admission.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const FAILED = 'AD_SALE_EDIT_FAILED';
const refusal = (code: string, message: string) =>
  new StructuredHttpException(409, { code, message });
const changed = () =>
  refusal(
    'AD_SALE_EDIT_CHANGED',
    'Ad sale data changed since it was opened. Reload the deal and retry.',
  );
const timePassed = () =>
  refusal('AD_SALE_EDIT_TIME_PASSED', 'The publication time has passed');

export type SaleEditPorts = {
  sales: Pick<
    TelegramAdSalesService,
    | 'getSale'
    | 'updateSale'
    | 'updatePayment'
    | 'updatePlacement'
    | 'createManagedPostFromPlacement'
    | 'schedulePlacement'
    | 'attachManagedPost'
    | 'convertDeal'
  >;
  posts: Pick<TelegramChannelsService, 'updateManagedPost'>;
  channel: (id: string) => Promise<{ id: string; title: string } | null>;
};

/**
 * Saves the edits of a deal one by one. The first refusal ends the job, as the
 * later edits rest on the earlier ones; what is saved stays. A run after a
 * restart tells its own finished edits from the records.
 */
@Injectable()
export class TelegramAdSaleEditJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: EDIT_SALE_KIND,
      authorize: (userId, job, action) =>
        authorizeAdSaleJob(this.moduleRef, userId, job, action),
      run: async (context) => {
        const { workspaceId } = context.job;
        // Request-scoped: injecting them would keep this job unregistered.
        const [sales, posts] = await Promise.all([
          resolveForWorkspace(
            this.moduleRef,
            TelegramAdSalesService,
            workspaceId,
          ),
          resolveForWorkspace(
            this.moduleRef,
            TelegramChannelsService,
            workspaceId,
          ),
        ]);
        return this.run(context, {
          sales,
          posts,
          channel: (id) =>
            this.prisma.telegramChannel.findFirst({
              where: { id, workspaceId },
              select: { id: true, title: true },
            }),
        });
      },
    });
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    ports: SaleEditPorts,
  ): Promise<WorkspaceJobRunResult> {
    const { actorUserId: userId } = job;
    const saleId = job.subjectId ?? '';
    const payload = job.payload as SaleEditPayload;
    const read = async () =>
      (await ports.sales.getSale(userId, saleId)) as TelegramAdSale;
    let sale: TelegramAdSale;
    try {
      sale = await read();
    } catch (error) {
      // The sale was deleted, or its author no longer reaches it.
      if (!(error instanceof HttpException)) throw error;
      return { status: 'FAILED', errorCode: FAILED };
    }
    const { pricing } = payload.edit;
    // Already there from an earlier run or from somebody else, which proves
    // nothing about the other steps. It has replaced the prices they compare.
    const repriced =
      pricing?.dealKind === 'LEADS' && pricingSaved(sale, pricing);

    let completed = 0;
    for (const step of saleEditSteps(payload)) {
      await checkpoint();
      try {
        // Posts go out and change behind the deal: read right before sending.
        if (step.type === 'schedule') sale = await read();
        await this.save(
          step,
          { userId, saleId, sale, payload, repriced, read },
          ports,
        );
      } catch (error) {
        const failure = await this.failure(step, error, payload, ports);
        return {
          status: completed ? 'PARTIAL' : 'FAILED',
          failures: [failure],
          errorCode: failure.error.code,
        };
      }
      completed += 1;
      await progress({ phase: step.phase, completed });
    }
    return { status: 'SUCCEEDED' };
  }

  private async save(
    step: SaleEditStep,
    {
      userId,
      saleId,
      sale,
      payload: { before, admittedAt },
      repriced,
      read,
    }: {
      userId: string;
      saleId: string;
      sale: TelegramAdSale;
      payload: SaleEditPayload;
      /** The deal already has the price per lead that was asked for. */
      repriced: boolean;
      read: () => Promise<TelegramAdSale>;
    },
    { sales, posts }: SaleEditPorts,
  ): Promise<unknown> {
    if (step.type === 'sale') {
      if (repriced && step.data.externalAgreedAmount !== undefined) return;
      return sales.updateSale(userId, saleId, step.data);
    }
    if (step.type === 'pricing') {
      if (pricingSaved(sale, step.data)) return;
      return sales.convertDeal(userId, saleId, step.data);
    }
    const { id } = step.edit;
    if (step.type === 'payment') {
      const now = sale.payments?.find((item) => item.id === id);
      const saved = before.payments.find((item) => item.id === id);
      if (!now || !saved) throw changed();
      const state = paymentEditState(step.edit, saved, now);
      if (state === 'CHANGED') throw changed();
      if (state === 'SAVED') return;
      return sales.updatePayment(userId, saleId, id, {
        ...step.edit,
        expectedUpdatedAt: now.updatedAt,
      });
    }
    const now = sale.placements.find((item) => item.id === id);
    const saved = before.placements.find((item) => item.id === id);
    if (!now || !saved) throw changed();
    const edit = repriced
      ? { ...step.edit, agreedPrice: Number(now.agreedPrice) }
      : step.edit;
    const state = placementEditState(edit, saved, now);
    const draft = edit.managedPostDraft;
    switch (step.type) {
      case 'post': {
        if (state === 'CHANGED' || now.managedPostId !== saved.managedPostId) {
          throw changed();
        }
        return posts.updateManagedPost(
          userId,
          saved.telegramChannelId,
          saved.managedPostId!,
          {
            title: draft!.title,
            text: draft!.text,
            imageUrls: draft!.imageUrls,
            mediaItems: draft!.mediaItems,
            buttonRows: draft!.buttonRows,
            assignedMemberId: draft!.assignedMemberId ?? undefined,
            icon: draft!.icon,
            inPlaceOnly: true,
          },
        );
      }
      case 'placement': {
        if (state === 'CHANGED') throw changed();
        if (state === 'SAVED') return;
        // A job taken up late must not move a waiting post to a passed time.
        if (
          now.status === 'SCHEDULED' &&
          Date.parse(now.scheduledAt) !== Date.parse(edit.scheduledAt) &&
          isTooLateToSend(edit.scheduledAt, admittedAt)
        ) {
          throw timePassed();
        }
        return sales.updatePlacement(userId, saleId, id, {
          expectedUpdatedAt: now.updatedAt,
          scheduledAt: edit.scheduledAt,
          timezone: edit.timezone,
          agreedPrice: edit.agreedPrice,
          recommendedPrice: edit.recommendedPrice ?? undefined,
          minimumPrice: edit.minimumPrice ?? undefined,
          currency: edit.currency,
          manualPriceReason: edit.manualPriceReason,
          postPlan: edit.postPlan,
          telegramAdProductId: edit.telegramAdProductId,
          topDurationMinutes: edit.topDurationMinutes,
          feedDurationHours: edit.feedDurationHours,
          isPermanent: edit.isPermanent,
        });
      }
      case 'newPost': {
        // Made by a run that was cut short: the post and its link are one write.
        if (now.managedPostId) return;
        if (now.status === 'CANCELLED') throw changed();
        try {
          return await sales.createManagedPostFromPlacement(
            userId,
            saleId,
            id,
            draft!,
          );
        } catch (error) {
          if (!(error instanceof ConflictException)) throw error;
          const again = (await read()).placements.find(
            (item) => item.id === id,
          );
          if (!again?.managedPostId) throw error;
          return;
        }
      }
      case 'schedule': {
        if (SCHEDULED.includes(now.status)) return;
        if (now.status === 'CANCELLED') throw changed();
        // Never resent blindly: the sending journal of the post decides.
        if (!UNSENT.includes(now.managedPost?.status ?? '')) {
          throw refusal(
            'AD_SALE_EDIT_NEEDS_CHECK',
            'Check the post before sending it again',
          );
        }
        if (isTooLateToSend(edit.scheduledAt, admittedAt)) throw timePassed();
        return sales.schedulePlacement(userId, saleId, id, {
          scheduledAt: edit.scheduledAt,
        });
      }
      case 'attachment': {
        const { managedPostId, telegramPostId } = edit.postAttachment!;
        const linked = telegramPostId
          ? now.telegramPostId === telegramPostId
          : managedPostId
            ? now.managedPostId === managedPostId
            : now.telegramPostId !== saved.telegramPostId;
        if (linked) return;
        return sales.attachManagedPost(
          userId,
          saleId,
          id,
          edit.postAttachment!,
        );
      }
    }
  }

  private async failure(
    step: SaleEditStep,
    error: unknown,
    { before }: SaleEditPayload,
    { channel }: SaleEditPorts,
  ): Promise<WorkspaceJobStepFailure> {
    const id = 'edit' in step ? step.edit.id : 'sale';
    const placement = before.placements.find((item) => item.id === id);
    const found = placement
      ? await channel(placement.telegramChannelId).catch(() => null)
      : null;
    const { code, message, params } = structuredErrorPayload(
      error,
      FAILED,
      'Could not save the deal',
    );
    return {
      stepKey: `${id}:${step.type}`,
      channel: found ? { ...found, avatarPresentation: null } : null,
      error: { code, message, ...(params ? { params } : {}) },
      retryable: code === FAILED,
    };
  }
}
