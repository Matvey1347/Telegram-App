import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramAdSaleCancelPublicationsJob } from './telegram-ad-sale-cancel-publications-job';
import { TelegramAdSaleIdleGuard } from './telegram-ad-sale-idle.guard';
import { TelegramAdSaleJobsController } from './telegram-ad-sale-jobs.controller';
import { PublicationAlreadyOutException } from './telegram-ad-sales-publication-cancellation';
import { PostBeingRemovedException } from './telegram-ad-sales-sold-post';
import { TelegramAdSalesCancelPublicationsAdmissionService } from './telegram-ad-sales-cancel-publications-admission.service';

type Placement = {
  id: string;
  telegramChannelId: string;
  scheduledAt: Date;
  status: string;
  managedPostId: string | null;
};

const placement = (
  id: string,
  changes: Partial<Placement> = {},
): Placement => ({
  id,
  telegramChannelId: `c-${id}`,
  scheduledAt: new Date('2026-12-30T12:00:00Z'),
  status: 'SCHEDULED',
  managedPostId: `m-${id}`,
  ...changes,
});

const ADMITTED = '2026-12-29T12:00:00.000Z';
const setup = (
  placements: Placement[],
  ids = placements.map((p) => p.id),
  attemptCount = 1,
) => {
  const calls: string[] = [];
  const sales = {
    getPublications: jest.fn(() =>
      Promise.resolve({
        title: 'Deal',
        placements: placements.map((p) => ({ ...p })),
      }),
    ),
    cancelPublication: jest.fn((_user: string, _sale: string, id: string) => {
      calls.push(id);
      const row = placements.find((item) => item.id === id)!;
      Object.assign(row, { status: 'CANCELLED', managedPostId: null });
      return Promise.resolve();
    }),
  };
  const progress = jest.fn().mockResolvedValue(undefined);
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const none = {} as never;
  const run = () =>
    new TelegramAdSaleCancelPublicationsJob(none, none, none).run(
      {
        job: {
          actorUserId: 'u1',
          subjectId: 's1',
          attemptCount,
          payload: { placementIds: ids, admittedAt: ADMITTED },
        } as never,
        checkpoint,
        progress,
      },
      {
        sales: sales as never,
        channels: (wanted) =>
          Promise.resolve(wanted.map((id) => ({ id, title: `Ch ${id}` }))),
      },
    );
  return { run, calls, sales, progress, checkpoint };
};

describe('TelegramAdSaleCancelPublicationsJob', () => {
  it('cancels one publication at a time, the nearest first', async () => {
    const { run, calls, progress, checkpoint } = setup([
      placement('later', { scheduledAt: new Date('2026-12-31T12:00:00Z') }),
      placement('soon'),
    ]);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual(['soon', 'later']);
    expect(checkpoint).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenLastCalledWith({
      phase: 'DELETING',
      completed: 2,
    });
  });

  it('goes on after a restart with the ones that are left', async () => {
    const { run, calls, progress } = setup([
      placement('done', { status: 'CANCELLED', managedPostId: null }),
      // Its post was removed right before the process stopped.
      placement('half', { managedPostId: null }),
      placement('left'),
    ]);

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(calls).toEqual(['half', 'left']);
    expect(progress).toHaveBeenLastCalledWith(
      expect.objectContaining({ completed: 3 }),
    );
  });

  it('counts no failure while a publication waits, so a later success is clean', async () => {
    const { run, sales, progress } = setup([placement('a'), placement('b')]);
    sales.cancelPublication
      .mockRejectedValueOnce(new Error('Telegram is away'))
      .mockRejectedValueOnce(new PostBeingRemovedException());
    await expect(run()).rejects.toThrow('still being taken off');
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    for (const [update] of progress.mock.calls as [object][])
      expect(update).not.toHaveProperty('failed');
  });

  it('touches only the placements the request was made for', async () => {
    const { run, calls } = setup([placement('a'), placement('added')], ['a']);
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual(['a']);
  });

  it('names a publication that went out meanwhile and cancels the others', async () => {
    const { run, calls } = setup([
      placement('out', { status: 'PUBLISHED' }),
      placement('waiting'),
    ]);

    await expect(run()).resolves.toEqual({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'out',
          channel: { id: 'c-out', title: 'Ch c-out', avatarPresentation: null },
          error: {
            code: 'AD_SALE_CANCEL_PUBLICATIONS_PUBLISHED',
            message: 'The post is already published',
          },
          retryable: false,
        },
      ],
    });
    expect(calls).toEqual(['waiting']);
  });

  it('keeps the reason of a refusal and goes on', async () => {
    const { run, sales } = setup([placement('a'), placement('b')]);
    sales.cancelPublication.mockRejectedValueOnce(
      new ConflictException('Reconcile the post'),
    );

    const result = await run();

    expect(result).toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'a',
          error: {
            code: 'AD_SALE_CANCEL_PUBLICATIONS_FAILED',
            message: 'Reconcile the post',
          },
          retryable: true,
        },
      ],
    });
    expect(sales.cancelPublication).toHaveBeenCalledTimes(2);
  });

  it('says that a publication went out while the others were being cancelled', async () => {
    const { run, sales } = setup([placement('a'), placement('b')]);
    sales.cancelPublication.mockRejectedValueOnce(
      new PublicationAlreadyOutException(),
    );
    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      failures: [
        {
          stepKey: 'a',
          error: { code: 'AD_SALE_CANCEL_PUBLICATIONS_PUBLISHED' },
          retryable: false,
        },
      ],
    });
  });

  it('runs again when a removal has yet to end, after cancelling the others', async () => {
    const { run, calls, sales, progress } = setup([
      placement('a'),
      placement('b'),
    ]);
    sales.cancelPublication.mockRejectedValueOnce(
      new PostBeingRemovedException(),
    );
    await expect(run()).rejects.toThrow('still being taken off');
    expect(calls).toEqual(['b']);
    // The step is closed by `progress`, so the runner may repeat the job.
    expect(progress).toHaveBeenLastCalledWith({
      phase: 'DELETING',
      completed: 1,
    });
    // Its own hold is told from another's by the time of the request.
    expect(sales.cancelPublication).toHaveBeenLastCalledWith(
      'u1',
      's1',
      'b',
      new Date(ADMITTED),
    );
  });

  it('tells about it on the last attempt instead of waiting for ever', async () => {
    const { run, sales } = setup([placement('a')], ['a'], 5);
    sales.cancelPublication.mockRejectedValue(new PostBeingRemovedException());
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      failures: [{ stepKey: 'a', retryable: true }],
    });
  });

  it('fails when nothing was cancelled', async () => {
    const { run, sales } = setup([placement('a')]);
    sales.cancelPublication.mockRejectedValue(new ConflictException('No'));
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'AD_SALE_CANCEL_PUBLICATIONS_FAILED',
    });
  });

  it('ends when the deal is gone', async () => {
    const { run, sales } = setup([placement('a')]);
    sales.getPublications.mockRejectedValue(new NotFoundException());
    await expect(run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'AD_SALE_CANCEL_PUBLICATIONS_FAILED',
    });
  });

  it('stops before the next publication and is not a failure of it', async () => {
    const { run, calls, checkpoint } = setup([placement('a'), placement('b')]);
    checkpoint
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new WorkspaceJobStop('shutdown'));
    await expect(run()).rejects.toBeInstanceOf(WorkspaceJobStop);
    expect(calls).toEqual(['a']);
  });
});

describe('TelegramAdSalesCancelPublicationsAdmissionService', () => {
  const KEY = 'cancel-key-0001';
  const admission = (placements: Placement[], replay: object | null = null) => {
    const { sales } = setup(placements);
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(replay),
      admit: jest
        .fn()
        .mockResolvedValue({ job: { id: 'j1' }, replayed: false }),
    };
    const service = new TelegramAdSalesCancelPublicationsAdmissionService(
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      sales as never,
      jobs as never,
    );
    return { jobs, sales, admit: () => service.admit('u1', 's1', KEY) };
  };

  it('starts a job for the unpublished placements only', async () => {
    const { jobs, admit } = admission([
      placement('waiting'),
      placement('no-post', { status: 'RESERVED', managedPostId: null }),
      placement('out', { status: 'PUBLISHED' }),
      placement('cancelled', { status: 'CANCELLED', managedPostId: null }),
      placement('cancelled-with-post', { status: 'CANCELLED' }),
    ]);

    await expect(admit()).resolves.toEqual({
      job: { id: 'j1' },
      replayed: false,
    });

    expect(jobs.admit).toHaveBeenCalledWith({
      workspaceId: 'w1',
      actorUserId: 'u1',
      kind: 'ad_sale.cancel_publications',
      idempotencyKey: KEY,
      fingerprint: { saleId: 's1' },
      subject: { type: 'TELEGRAM_AD_SALE', id: 's1', title: 'Deal' },
      payload: {
        placementIds: ['waiting', 'no-post', 'cancelled-with-post'],
        admittedAt: expect.any(String) as string,
      },
      total: 3,
      phase: 'DELETING',
      deadlineAt: null,
    });
  });

  it('answers a repeated request with its job, whatever is left by now', async () => {
    const known = { job: { id: 'j1' }, replayed: true };
    const { jobs, admit } = admission([], known);
    await expect(admit()).resolves.toBe(known);
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('refuses when there is nothing to cancel', async () => {
    const { jobs, admit } = admission([
      placement('out', { status: 'PUBLISHED' }),
    ]);
    await expect(admit()).rejects.toMatchObject({ status: 400 });
    expect(jobs.admit).not.toHaveBeenCalled();
  });
});

describe('POST telegram-ad-sales/:saleId/cancel-publication-jobs', () => {
  const handler = Object.getOwnPropertyDescriptor(
    TelegramAdSaleJobsController.prototype,
    'cancelPublications',
  )?.value as object;

  it('answers 202, also to a repeat while its own job runs', () => {
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      ':saleId/cancel-publication-jobs',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(202);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, TelegramAdSaleJobsController),
    ).not.toContain(TelegramAdSaleIdleGuard);
  });

  it('checks the right to edit the deal before anything else', async () => {
    const access = {
      requireSale: jest.fn().mockRejectedValue(new NotFoundException()),
    };
    const admission = { admit: jest.fn() };
    const controller = new TelegramAdSaleJobsController(
      access as never,
      admission as never,
      {} as never,
    );
    await expect(
      controller.cancelPublications({ sub: 'u1' } as never, 's1', 'key-0001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(access.requireSale).toHaveBeenCalledWith('u1', 's1', 'edit');
    expect(admission.admit).not.toHaveBeenCalled();
  });
});
