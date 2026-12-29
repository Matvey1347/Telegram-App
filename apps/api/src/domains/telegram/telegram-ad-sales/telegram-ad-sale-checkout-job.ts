import {
  ConflictException,
  HttpException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type {
  TelegramAdSaleCheckoutJobResult,
  WorkspaceJobStepFailure,
} from '@telegram-system/shared';
import { structuredErrorPayload } from '../../../common/http/structured-http-error';
import { resolveForWorkspace } from '../../../common/workspace-scoped-provider';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobAccessTarget,
  type WorkspaceJobResultTarget,
  type WorkspaceJobRunContext,
  type WorkspaceJobRunResult,
} from '../../operations/workspace-jobs/workspace-job-registry.service';
import type { CreatePlacementManagedPostDto } from './dto';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

/**
 * A passed time is still sent this soon after it, or after the request when it
 * had passed already. Attempts cannot tell: a retry starts them over.
 */
const LATE_SEND_MS = 15 * 60_000;

/** A placement whose post waits for its time or is out. */
const SCHEDULED = ['SCHEDULED', 'PUBLISHED', 'COMPLETED'];
/** Statuses of a post whose sending was never tried. */
const UNSENT = ['DRAFT', 'SCHEDULED'];

export type TelegramAdSaleCheckoutPorts = {
  sales: Pick<
    TelegramAdSalesService,
    'getSale' | 'createManagedPostFromPlacement' | 'scheduleSale'
  >;
  channels: (ids: string[]) => Promise<{ id: string; title: string }[]>;
};

export type TelegramAdSaleCheckoutPayload = {
  drafts: Record<string, CreatePlacementManagedPostDto>;
  admittedAt: string;
};

type Placement = {
  id: string;
  telegramChannelId: string;
  scheduledAt: string;
  status: string;
  managedPostId: string | null;
  managedPost?: { status: string } | null;
};

/**
 * Second step of a durable checkout (ADR 0002): makes and schedules the post
 * of each placement, the nearest first. What is done is read from the domain
 * records, so a repeated or resumed run adds no second post or message.
 */
@Injectable()
export class TelegramAdSaleCheckoutJob implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit() {
    this.registry.register({
      kind: 'ad_sale.checkout',
      authorize: (userId, job, action) => this.authorize(userId, job, action),
      result: (job, failures) => this.result(job, failures),
      run: async (context) =>
        this.run(context, {
          // Request-scoped: injecting it would keep this job unregistered.
          sales: await resolveForWorkspace(
            this.moduleRef,
            TelegramAdSalesService,
            context.job.workspaceId,
          ),
          channels: (ids) =>
            this.prisma.telegramChannel.findMany({
              where: {
                id: { in: ids },
                workspaceId: context.job.workspaceId,
              },
              select: { id: true, title: true },
            }),
        }),
    });
  }

  /** Whoever sees the sale sees its job; acting on it needs to edit it. */
  async authorize(
    userId: string,
    { workspaceId, subjectId }: WorkspaceJobAccessTarget,
    action: 'view' | 'manage',
  ) {
    const access = await resolveForWorkspace(
      this.moduleRef,
      TelegramAdSalesHttpAuthorizationService,
      workspaceId,
    );
    try {
      await access.requireSale(
        userId,
        subjectId ?? '',
        action === 'view' ? 'view' : 'edit',
      );
      return true;
    } catch (error) {
      if (error instanceof HttpException) return false;
      throw error;
    }
  }

  /**
   * What the domain records say of each step. After a cancel or a crash
   * (`failures` is null) an unconfirmed step may still have happened.
   */
  async result(
    { workspaceId, subjectId, payload }: WorkspaceJobResultTarget,
    failures: WorkspaceJobStepFailure[] | null,
  ): Promise<TelegramAdSaleCheckoutJobResult> {
    const { drafts = {} } = (payload ??
      {}) as Partial<TelegramAdSaleCheckoutPayload>;
    const ids = Object.keys(drafts);
    const placements = ids.length
      ? await this.prisma.telegramAdSalePlacement.findMany({
          where: {
            workspaceId,
            telegramAdSaleId: subjectId ?? '',
            id: { in: ids },
          },
          select: {
            id: true,
            status: true,
            managedPostId: true,
            managedPost: { select: { status: true } },
          },
        })
      : [];
    return Object.fromEntries(
      ids.map((id) => {
        const saved = placements.find((item) => item.id === id);
        const scheduled = SCHEDULED.includes(saved?.status ?? '');
        // Past this a send was tried, and a lost answer of Telegram also ends
        // as an error: the post may be in the channel.
        const sent =
          saved?.managedPost && !UNSENT.includes(saved.managedPost.status);
        const outcome = (step: 'post' | 'schedule', done: boolean) => {
          if (done) return 'DONE';
          const failure = failures?.find(
            (item) => item.stepKey === `${id}:${step}`,
          );
          if (failure) {
            return failure.error.code === 'AD_SALE_CHECKOUT_NEEDS_CHECK' ||
              (step === 'schedule' && sent)
              ? 'UNKNOWN'
              : 'FAILED';
          }
          return failures && saved ? 'NOT_STARTED' : 'UNKNOWN';
        };
        return [
          id,
          {
            post: outcome('post', scheduled || Boolean(saved?.managedPostId)),
            schedule: outcome('schedule', scheduled),
          },
        ];
      }),
    );
  }

  async run(
    { job, checkpoint, progress }: WorkspaceJobRunContext,
    { sales, channels }: TelegramAdSaleCheckoutPorts,
  ): Promise<WorkspaceJobRunResult> {
    const userId = job.actorUserId;
    const saleId = job.subjectId ?? '';
    const { drafts, admittedAt } = job.payload as TelegramAdSaleCheckoutPayload;
    const read = async () =>
      (await sales.getSale(userId, saleId)) as unknown as {
        placements: Placement[];
      };
    let sale: Awaited<ReturnType<typeof read>>;
    try {
      sale = await read();
    } catch (error) {
      // The sale was deleted, or its author no longer reaches it.
      if (!(error instanceof HttpException)) throw error;
      return { status: 'FAILED', errorCode: 'AD_SALE_CHECKOUT_FAILED' };
    }
    const failed: (Omit<WorkspaceJobStepFailure, 'channel'> & {
      channelId: string;
    })[] = [];
    let completed = 0;
    const report = (phase: 'CREATING_POSTS' | 'SCHEDULING') =>
      progress({ phase, completed, failed: failed.length });
    const fail = (
      id: string,
      step: 'post' | 'schedule',
      code: string,
      message: string,
      retryable: boolean,
    ) =>
      failed.push({
        stepKey: `${id}:${step}`,
        channelId:
          sale.placements.find((item) => item.id === id)?.telegramChannelId ??
          '',
        error: { code: `AD_SALE_CHECKOUT_${code}`, message },
        retryable,
      });

    const find = (id: string) => sale.placements.find((item) => item.id === id);
    const gone = (id: string, step: 'post' | 'schedule') =>
      fail(
        id,
        step,
        'PLACEMENT_GONE',
        'The placement was removed or cancelled',
        false,
      );
    const time = (id: string) => Date.parse(find(id)?.scheduledAt ?? '') || 0;
    const ids = Object.keys(drafts).sort((a, b) => time(a) - time(b));
    for (const id of ids) {
      let placement = find(id);
      if (!placement || placement.status === 'CANCELLED') {
        gone(id, 'post');
        await report('CREATING_POSTS');
        continue;
      }
      // Done before, and maybe untied from its post since: it needs no new one.
      if (SCHEDULED.includes(placement.status)) {
        completed += 2;
        await report('SCHEDULING');
        continue;
      }
      if (!placement.managedPostId) {
        await checkpoint();
        try {
          const draft = drafts[id];
          await sales.createManagedPostFromPlacement(userId, saleId, id, {
            ...draft,
            buttonRows: draft.buttonRows ?? [],
          });
        } catch (error) {
          // A conflict: the placement got its post meanwhile.
          if (!(error instanceof ConflictException)) {
            const { message } = structuredErrorPayload(
              error,
              'AD_SALE_CHECKOUT_POST_FAILED',
              'Could not create the post',
            );
            fail(id, 'post', 'POST_FAILED', message ?? '', true);
            await report('CREATING_POSTS');
            continue;
          }
        }
      }
      completed += 1;
      await report('CREATING_POSTS');
      await checkpoint();
      // Read right before sending: it may have been cancelled or sent since.
      sale = await read();
      placement = find(id);
      if (!placement || placement.status === 'CANCELLED') {
        gone(id, 'schedule');
      } else if (SCHEDULED.includes(placement.status)) {
        completed += 1;
      } else if (!UNSENT.includes(placement.managedPost?.status ?? '')) {
        // Never resent blindly: the sending journal of the post decides.
        fail(
          id,
          'schedule',
          'NEEDS_CHECK',
          'Check the post before sending it again',
          false,
        );
      } else if (
        Date.now() -
          Math.max(Date.parse(placement.scheduledAt), Date.parse(admittedAt)) >
        LATE_SEND_MS
      ) {
        fail(
          id,
          'schedule',
          'TIME_PASSED',
          'The publication time has passed',
          false,
        );
      } else {
        const { results } = await sales.scheduleSale(userId, saleId, {
          placements: [{ placementId: id }],
        });
        if (results[0]?.success) completed += 1;
        else {
          fail(
            id,
            'schedule',
            'SCHEDULE_FAILED',
            String(results[0]?.error ?? 'Could not schedule the post'),
            true,
          );
        }
      }
      await report('SCHEDULING');
    }
    if (!failed.length) return { status: 'SUCCEEDED' };
    const titles = await channels(failed.map((item) => item.channelId));
    const failures = failed.map(({ channelId, ...failure }) => {
      const channel = titles.find((item) => item.id === channelId);
      return {
        ...failure,
        channel: channel ? { ...channel, avatarPresentation: null } : null,
      };
    });
    return completed
      ? { status: 'PARTIAL', failures }
      : { status: 'FAILED', failures, errorCode: 'AD_SALE_CHECKOUT_FAILED' };
  }
}
