import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type {
  TelegramAdSale,
  TelegramAdSaleCheckoutAdmission,
  TelegramAdSaleCheckoutJobResult,
} from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { WORKSPACE_JOB_RETENTION_MS } from '../../operations/workspace-jobs/workspace-job.mapper';
import { WorkspaceJobsService } from '../../operations/workspace-jobs/workspace-jobs.service';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';
import { assertCheckoutReplayMatches } from './telegram-ad-sales-checkout-replay';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const KIND = 'ad_sale.checkout';
export const MAX_DRAFT_BYTES = 256 * 1024;

const target = (channelId: string, scheduledAt: string) =>
  `${channelId}:${Date.parse(scheduledAt)}`;

/**
 * What the person asked for. Left out: what the browser works out anew before
 * each sending, and `rejectReplay`, which is about the sending itself.
 */
function askedFor(dto: CreateTelegramAdSaleCheckoutDto) {
  return {
    ...dto,
    rejectReplay: undefined,
    placements: dto.placements.map((item) => ({
      ...item,
      recommendedPrice: undefined,
      minimumPrice: undefined,
      expectedViews: undefined,
      // A share of the total, worked out from the figures above.
      agreedPrice: dto.priceAllocation ? undefined : item.agreedPrice,
    })),
  };
}

/**
 * First step of a durable checkout (ADR 0002): the sale, payment and places are
 * saved before the answer, then a job takes the post drafts. The request key
 * is the key of the deal and of the job, so a repeat finds both.
 */
@Injectable()
export class TelegramAdSalesCheckoutAdmissionService {
  constructor(
    private readonly workspace: WorkspaceService,
    private readonly checkout: TelegramAdSalesCheckoutService,
    private readonly sales: TelegramAdSalesService,
    private readonly jobs: WorkspaceJobsService,
  ) {}

  async admit(
    userId: string,
    dto: CreateTelegramAdSaleCheckoutDto,
    idempotencyKey: string | undefined,
  ): Promise<TelegramAdSaleCheckoutAdmission> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    // A validated body is a class instance; the job layer compares plain data.
    const intent = JSON.parse(
      JSON.stringify({
        ...dto,
        idempotencyKey,
        payment: dto.payment && { ...dto.payment, idempotencyKey },
      }),
    ) as CreateTelegramAdSaleCheckoutDto;
    const request = {
      workspaceId,
      actorUserId: userId,
      kind: KIND,
      idempotencyKey,
      fingerprint: askedFor(intent),
    } as const;
    const replay = await this.jobs
      .findReplay(request)
      .catch((error: unknown) => this.refuse(userId, request, intent, error));
    if (replay) {
      const sale = (await this.sales.getSale(
        userId,
        replay.job.subject!.id,
      )) as TelegramAdSale;
      if (intent.rejectReplay) {
        assertCheckoutReplayMatches(sale, intent, request.idempotencyKey!);
      }
      return {
        ...replay,
        sale,
        result: (await this.jobs.result(
          workspaceId,
          replay.job.id,
        )) as TelegramAdSaleCheckoutJobResult | null,
      };
    }
    const drafted = intent.placements.filter((item) => item.managedPostDraft);
    const bytes = Buffer.byteLength(
      JSON.stringify(drafted.map((item) => item.managedPostDraft)),
    );
    if (bytes > MAX_DRAFT_BYTES) {
      throw new BadRequestException('The post drafts are too large');
    }
    // A saved place is found by its channel and time, so a draft needs both
    // to itself.
    const targets = intent.placements.map((item) =>
      target(item.telegramChannelId, item.scheduledAt),
    );
    const shared = drafted.some((item) => {
      const own = target(item.telegramChannelId, item.scheduledAt);
      return targets.indexOf(own) !== targets.lastIndexOf(own);
    });
    if (shared) {
      throw new BadRequestException(
        'A post cannot be made for two places of one channel at one time',
      );
    }
    const sale = await this.checkout.create(userId, intent);
    // The job of so old a sale is no longer kept. A new one could schedule
    // again a post the user has since removed.
    if (Date.now() - Date.parse(sale.createdAt) > WORKSPACE_JOB_RETENTION_MS) {
      return { sale, job: null, result: null, replayed: true };
    }
    const placements = new Map(
      sale.placements.map((item) => [
        target(item.telegramChannelId, item.scheduledAt),
        item.id,
      ]),
    );
    const drafts = Object.fromEntries(
      drafted.map((item) => [
        placements.get(target(item.telegramChannelId, item.scheduledAt))!,
        item.managedPostDraft,
      ]),
    );
    const admission = await this.jobs.admit({
      ...request,
      subject: {
        type: 'TELEGRAM_AD_SALE',
        id: sale.id,
        title: sale.title || sale.advertiserName,
      },
      payload: {
        drafts,
        admittedAt: new Date().toISOString(),
      } as unknown as Prisma.InputJsonValue,
      // A post and its scheduling for every placement with a draft. A sale
      // without any still gets its job: it keeps the request's fingerprint.
      total: drafted.length * 2,
      phase: drafted.length ? 'CREATING_POSTS' : 'SAVING',
      deadlineAt: drafted.length
        ? new Date(
            Math.min(...drafted.map((item) => Date.parse(item.scheduledAt))),
          )
        : null,
    });
    return { ...admission, sale, result: null };
  }

  /**
   * The key belongs to another request. When its deal differs, or lacks only
   * the post now asked for, the answer says so, as the checkout itself does.
   */
  private async refuse(
    userId: string,
    {
      workspaceId,
      idempotencyKey,
    }: { workspaceId: string; idempotencyKey?: string },
    intent: CreateTelegramAdSaleCheckoutDto,
    error: unknown,
  ): Promise<never> {
    const found =
      error instanceof HttpException &&
      error.getStatus() === Number(HttpStatus.CONFLICT) &&
      idempotencyKey
        ? await this.checkout.findAttempt(workspaceId, idempotencyKey)
        : null;
    if (found && idempotencyKey) {
      const sale = await this.sales.getSale(userId, found.saleId);
      assertCheckoutReplayMatches(
        sale as TelegramAdSale,
        intent,
        idempotencyKey,
      );
    }
    throw error;
  }
}
