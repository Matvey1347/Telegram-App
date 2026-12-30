import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA } from '@nestjs/common/constants';
import type { TelegramAdSale } from '@telegram-system/shared';
import { WorkspaceJobStop } from '../../operations/workspace-jobs/workspace-job-registry.service';
import { TelegramAdSaleEditJob } from './telegram-ad-sale-edit-job';
import {
  saleEditPayload,
  saleEditSteps,
  type SaleEdit,
} from './telegram-ad-sale-edit-plan';
import { TelegramAdSaleIdleGuard } from './telegram-ad-sale-idle.guard';
import { TelegramAdSaleJobsController } from './telegram-ad-sale-jobs.controller';
import { TelegramAdSalesEditAdmissionService } from './telegram-ad-sales-edit-admission.service';

const V1 = '2026-12-29T10:00:00.000Z';
const NOW = new Date('2026-12-29T12:00:00.000Z');
const OLD_TIME = '2026-12-30T12:00:00.000Z';
const NEW_TIME = '2026-12-31T12:00:00.000Z';

type Placement = TelegramAdSale['placements'][number];
type Payment = NonNullable<TelegramAdSale['payments']>[number];

const savedPlacement = (changes: Partial<Placement> = {}) =>
  ({
    id: 'a',
    telegramChannelId: 'c-a',
    status: 'RESERVED',
    updatedAt: V1,
    scheduledAt: OLD_TIME,
    timezone: 'Europe/Warsaw',
    agreedPrice: '10',
    recommendedPrice: '12',
    minimumPrice: '5',
    currency: 'USD',
    manualPriceReason: null,
    postPlan: null,
    telegramAdProductId: null,
    topDurationMinutesSnapshot: null,
    feedDurationHoursSnapshot: null,
    isPermanentSnapshot: false,
    managedPostId: null,
    telegramPostId: null,
    ...changes,
  }) as Placement;

const savedPayment = () =>
  ({
    id: 'p',
    updatedAt: V1,
    accountId: 'acc',
    amount: '10',
    currency: 'USD',
    paidAt: V1,
    notes: null,
    allocations: [{ telegramAdSalePlacementId: 'a', amount: '10' }],
  }) as Payment;

const placementEdit = (changes: object = {}) =>
  ({
    id: 'a',
    expectedUpdatedAt: V1,
    scheduledAt: OLD_TIME,
    timezone: 'Europe/Warsaw',
    agreedPrice: 10,
    currency: 'USD',
    ...changes,
  }) as SaleEdit['placements'][number];
const paymentEdit = (changes: object = {}) =>
  ({
    id: 'p',
    expectedUpdatedAt: V1,
    accountId: 'acc',
    amount: 10,
    currency: 'USD',
    paidAt: V1,
    allocations: [{ placementId: 'a', amount: 10 }],
    ...changes,
  }) as SaleEdit['payments'][number];
const draft = { title: 'Ad', text: 'Text', imageUrls: [], buttonRows: [] };

/** A deal whose writes change its records, as the real ones do. */
const setup = (edit: Partial<SaleEdit>, placement: Partial<Placement> = {}) => {
  const sale = {
    id: 's1',
    title: 'Deal',
    dealKind: 'PLACEMENT',
    placements: [savedPlacement(placement)],
    payments: [savedPayment()],
  } as unknown as TelegramAdSale;
  const payload = JSON.parse(
    JSON.stringify(
      saleEditPayload({ placements: [], payments: [], ...edit }, sale, NOW),
    ),
  ) as ReturnType<typeof saleEditPayload>;
  const [row] = sale.placements;
  const [payment] = sale.payments!;
  const calls: string[] = [];
  let version = Date.parse(V1);
  const touch = <T extends object>(target: T, changes: object) =>
    Object.assign(target, changes, {
      updatedAt: new Date((version += 1000)).toISOString(),
    });
  const write =
    (name: string, change: (...args: never[]) => void = () => undefined) =>
    (...args: never[]) => {
      calls.push(name);
      change(...args);
      return Promise.resolve({});
    };
  const sales = {
    getSale: jest.fn(() =>
      Promise.resolve(JSON.parse(JSON.stringify(sale)) as TelegramAdSale),
    ),
    updateSale: jest.fn(write('sale')),
    updatePayment: jest.fn(
      write('payment', (_u, _s, _id, dto: { amount: number }) =>
        touch(payment, { amount: String(dto.amount) }),
      ),
    ),
    updatePlacement: jest.fn(
      write(
        'placement',
        (
          _u,
          _s,
          _id,
          dto: {
            scheduledAt: string;
            agreedPrice: number;
            manualPriceReason?: string;
          },
        ) =>
          touch(row, {
            scheduledAt: dto.scheduledAt,
            agreedPrice: String(dto.agreedPrice),
            manualPriceReason: dto.manualPriceReason ?? null,
          }),
      ),
    ),
    createManagedPostFromPlacement: jest.fn(
      write('newPost', () =>
        touch(row, { managedPostId: 'm', managedPost: { status: 'DRAFT' } }),
      ),
    ),
    schedulePlacement: jest.fn(
      write('schedule', () => touch(row, { status: 'SCHEDULED' })),
    ),
    attachManagedPost: jest.fn(
      write('attachment', () => touch(row, { telegramPostId: 't' })),
    ),
    convertDeal: jest.fn(
      write('pricing', () => {
        Object.assign(sale, {
          dealKind: 'LEADS',
          leadCount: 3,
          leadUnitPrice: '4',
        });
        touch(row, { agreedPrice: '12' });
      }),
    ),
  };
  const posts = { updateManagedPost: jest.fn(write('post')) };
  const progress = jest.fn().mockResolvedValue(undefined);
  const checkpoint = jest.fn().mockResolvedValue(undefined);
  const none = {} as never;
  const run = () =>
    new TelegramAdSaleEditJob(none, none, none).run(
      {
        job: { actorUserId: 'u1', subjectId: 's1', payload } as never,
        checkpoint,
        progress,
      },
      {
        sales: sales as never,
        posts: posts as never,
        channel: (id) => Promise.resolve({ id, title: `Ch ${id}` }),
      },
    );
  return {
    run,
    calls,
    sales,
    posts,
    row,
    payment,
    progress,
    checkpoint,
    touch,
  };
};

describe('TelegramAdSaleEditJob', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  const everything: Partial<SaleEdit> = {
    sale: { returnComment: 'ok' },
    placements: [
      placementEdit({ scheduledAt: NEW_TIME, managedPostDraft: draft }),
    ],
    payments: [paymentEdit({ amount: 9 })],
  };

  it('saves the deal, its placements with their posts and the payments', async () => {
    const { run, calls, progress } = setup(everything);
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual([
      'sale',
      'placement',
      'newPost',
      'schedule',
      'payment',
    ]);
    expect(progress).toHaveBeenLastCalledWith({
      phase: 'SAVING',
      completed: 5,
    });
  });

  it.each([1, 2, 3, 4])(
    'finishes after a stop past step %i without repeating a post, a price or money',
    async (steps) => {
      const { run, calls, checkpoint } = setup(everything);
      for (let step = 0; step < steps; step += 1)
        checkpoint.mockResolvedValueOnce(undefined);
      checkpoint.mockRejectedValueOnce(new WorkspaceJobStop('shutdown'));
      await expect(run()).rejects.toThrow(WorkspaceJobStop);

      await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
      for (const once of ['placement', 'newPost', 'schedule', 'payment'])
        expect(calls.filter((call) => call === once)).toHaveLength(1);
    },
  );

  it('does not repeat a saved payment edit when its account was hidden', async () => {
    const { run, calls } = setup({
      payments: [paymentEdit({ accountId: undefined, amount: 9 })],
    });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual(['payment']);
  });

  it('ends at once when only the end of the last step was lost', async () => {
    const { run, calls } = setup({
      placements: [placementEdit({ manualPriceReason: 'x' })],
      pricing: {
        dealKind: 'LEADS',
        expectedAmount: 10,
        count: 3,
        unitPrice: 4,
      },
    });
    await run();
    expect(calls).toEqual(['placement', 'pricing']);
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toHaveLength(2);
  });

  it('makes the edits left when the deal got the asked pricing from somebody else', async () => {
    const pricing = {
      dealKind: 'LEADS' as const,
      expectedAmount: 10,
      count: 3,
      unitPrice: 4,
    };
    const { run, sales, row, calls } = setup({
      placements: [placementEdit({ scheduledAt: NEW_TIME })],
      pricing,
    });
    sales.updatePlacement.mockRejectedValueOnce(new BadRequestException('No'));
    await expect(run()).resolves.toMatchObject({ status: 'FAILED' });
    await sales.convertDeal();
    calls.length = 0;

    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual(['placement']);
    // The price the pricing has set stays.
    expect(row).toMatchObject({ scheduledAt: NEW_TIME, agreedPrice: '12' });
  });

  it.each([
    ['went out', { status: 'PUBLISHED', publishedAt: OLD_TIME }],
    ['went out a moment ago', { managedPost: { status: 'PUBLISHED' } }],
    ['was cancelled', { status: 'CANCELLED' }],
  ])(
    'does not write a new time to a placement that %s',
    async (_case, change) => {
      const edit = {
        placements: [
          placementEdit({ scheduledAt: NEW_TIME, managedPostDraft: draft }),
        ],
      };
      const waiting = { status: 'SCHEDULED', managedPostId: 'm' } as const;
      const late = setup(edit, waiting);
      late.touch(late.row, change);
      await expect(late.run()).resolves.toMatchObject({
        status: 'FAILED',
        errorCode: 'AD_SALE_EDIT_CHANGED',
      });
      expect(late.calls).toEqual([]);

      // Moved by an earlier run and only then over: the edit is saved.
      const moved = setup(edit, waiting);
      await moved.run();
      moved.touch(moved.row, change);
      await expect(moved.run()).resolves.toEqual({ status: 'SUCCEEDED' });
      expect(moved.calls.filter((call) => call === 'placement')).toHaveLength(
        1,
      );
    },
  );

  it('still corrects a placement that was already out when it was edited', async () => {
    const { run, row } = setup(
      { placements: [placementEdit({ agreedPrice: 8 })] },
      { status: 'PUBLISHED', publishedAt: OLD_TIME },
    );
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(row.agreedPrice).toBe('8');
  });

  it('finishes a move whose new format alone was saved before the stop', async () => {
    const { run, row, touch, sales } = setup({
      placements: [
        placementEdit({ scheduledAt: NEW_TIME, telegramAdProductId: 'f' }),
      ],
    });
    const { updatedAt } = touch(row, { telegramAdProductId: 'f' });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(sales.updatePlacement).toHaveBeenCalledWith(
      'u1',
      's1',
      'a',
      expect.objectContaining({
        scheduledAt: NEW_TIME,
        expectedUpdatedAt: updatedAt,
      }),
    );
  });

  it('keeps what somebody else has saved meanwhile', async () => {
    const { run, row, touch, calls } = setup({
      placements: [placementEdit({ scheduledAt: NEW_TIME })],
    });
    touch(row, { agreedPrice: '77' });
    await expect(run()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'AD_SALE_EDIT_CHANGED',
      failures: [
        {
          stepKey: 'a:placement',
          channel: { id: 'c-a', title: 'Ch c-a' },
          retryable: false,
        },
      ],
    });
    expect(calls).toEqual([]);
  });

  it('keeps a payment that somebody else has changed', async () => {
    const { run, payment, touch, calls } = setup({
      payments: [paymentEdit({ amount: 9 })],
    });
    touch(payment, { amount: '3' });
    await expect(run()).resolves.toMatchObject({
      errorCode: 'AD_SALE_EDIT_CHANGED',
    });
    expect(calls).toEqual([]);
  });

  it('is not stopped by a change of something it does not edit', async () => {
    const { run, row, touch, calls } = setup({
      placements: [placementEdit({ scheduledAt: NEW_TIME })],
    });
    touch(row, { status: 'SCHEDULED' });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toEqual(['placement']);
  });

  it('stops at the first refusal and tells its reason', async () => {
    const { run, sales, calls } = setup(everything);
    sales.schedulePlacement.mockRejectedValueOnce(
      new BadRequestException('No right to post'),
    );
    await expect(run()).resolves.toMatchObject({
      status: 'PARTIAL',
      errorCode: 'AD_SALE_EDIT_FAILED',
      failures: [
        {
          stepKey: 'a:schedule',
          retryable: true,
          error: { message: 'No right to post' },
        },
      ],
    });
    expect(calls).not.toContain('payment');
  });

  it('uses the post a placement got meanwhile', async () => {
    const { run, sales, row, calls } = setup(everything);
    sales.createManagedPostFromPlacement.mockImplementationOnce(() => {
      Object.assign(row, {
        managedPostId: 'other',
        managedPost: { status: 'DRAFT' },
      });
      return Promise.reject(new ConflictException());
    });
    await expect(run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(calls).toContain('schedule');
  });

  it('never sends a post again when an earlier sending has no answer', async () => {
    const { run, sales, row } = setup(everything);
    sales.createManagedPostFromPlacement.mockImplementationOnce(() => {
      Object.assign(row, {
        managedPostId: 'm',
        managedPost: { status: 'FAILED' },
      });
      return Promise.resolve({});
    });
    await expect(run()).resolves.toMatchObject({
      errorCode: 'AD_SALE_EDIT_NEEDS_CHECK',
    });
    expect(sales.schedulePlacement).not.toHaveBeenCalled();
  });

  it('neither sends nor moves a post to a time that passed while it waited', async () => {
    const soon = '2026-12-29T12:05:00.000Z';
    const move = setup(
      { placements: [placementEdit({ scheduledAt: soon })] },
      { status: 'SCHEDULED', managedPostId: 'm' },
    );
    const send = setup({
      placements: [
        placementEdit({ scheduledAt: soon, managedPostDraft: draft }),
      ],
    });
    jest.setSystemTime(new Date('2026-12-29T12:30:00.000Z'));
    for (const { run, calls } of [move, send]) {
      await expect(run()).resolves.toMatchObject({
        errorCode: 'AD_SALE_EDIT_TIME_PASSED',
      });
      expect(calls).not.toContain('schedule');
    }
    expect(move.calls).toEqual([]);
  });

  it('writes the content of the post the deal had, not of another one', async () => {
    const edit = { placements: [placementEdit({ managedPostDraft: draft })] };
    const own = setup(edit, { status: 'SCHEDULED', managedPostId: 'm' });
    await expect(own.run()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(own.posts.updateManagedPost).toHaveBeenCalledWith(
      'u1',
      'c-a',
      'm',
      expect.objectContaining({ text: 'Text', inPlaceOnly: true }),
    );
    const other = setup(edit, { status: 'SCHEDULED', managedPostId: 'm' });
    other.row.managedPostId = 'other';
    await expect(other.run()).resolves.toMatchObject({
      errorCode: 'AD_SALE_EDIT_CHANGED',
    });
    expect(other.calls).toEqual([]);
  });

  it('ends when the deal is gone and retries when the database is', async () => {
    const gone = setup(everything);
    gone.sales.getSale.mockRejectedValue(new NotFoundException());
    await expect(gone.run()).resolves.toEqual({
      status: 'FAILED',
      errorCode: 'AD_SALE_EDIT_FAILED',
    });
    const down = setup(everything);
    down.sales.getSale.mockRejectedValue(new Error('db'));
    await expect(down.run()).rejects.toThrow('db');
  });
});

describe('saleEditSteps', () => {
  const steps = (edit: Partial<SaleEdit>) =>
    saleEditSteps(
      saleEditPayload(
        { placements: [], payments: [], ...edit },
        {
          placements: [savedPlacement()],
          payments: [savedPayment()],
        } as unknown as TelegramAdSale,
        NOW,
      ),
    ).map(({ type }) => type);

  it('clears payments before a price cut and the external amount last', () => {
    const free = {
      sale: { externalAgreedAmount: 0, returnComment: 'x' },
      placements: [placementEdit({ agreedPrice: 0 })],
      payments: [paymentEdit({ amount: 0, allocations: [] })],
    } as Partial<SaleEdit>;
    expect(steps(free)).toEqual(['sale', 'payment', 'placement', 'sale']);
    const raise = {
      ...free,
      sale: undefined,
      placements: [placementEdit({ agreedPrice: 20 })],
    };
    expect(steps(raise)).toEqual(['placement', 'payment']);
  });

  it('has none for pricing the deal already has', () => {
    const sale = {
      dealKind: 'PLACEMENT',
      placements: [],
      payments: [],
    } as unknown as TelegramAdSale;
    const pricing = { dealKind: 'PLACEMENT' as const, expectedAmount: 1 };
    expect(
      saleEditSteps(
        saleEditPayload({ placements: [], payments: [], pricing }, sale, NOW),
      ),
    ).toEqual([]);
  });

  it('does not repeat a deferred price without a lead count', () => {
    const sale = {
      dealKind: 'LEADS',
      financeSkipped: false,
      leadCount: null,
      leadUnitPrice: '6.5',
      placements: [],
      payments: [],
    } as unknown as TelegramAdSale;
    const pricing = {
      dealKind: 'LEADS' as const,
      paymentLater: true as const,
      unitPrice: 6.5,
      expectedAmount: 0,
    };
    expect(
      saleEditSteps(
        saleEditPayload({ placements: [], payments: [], pricing }, sale, NOW),
      ),
    ).toEqual([]);
  });

  it('applies immediate pricing when the same lead values were deferred', () => {
    const sale = {
      dealKind: 'LEADS',
      financeSkipped: false,
      leadCount: 10,
      leadUnitPrice: '5',
      totalAgreedAmount: '0',
      placements: [],
      payments: [],
    } as unknown as TelegramAdSale;
    const pricing = {
      dealKind: 'LEADS' as const,
      unitPrice: 5,
      count: 10,
      expectedAmount: 0,
    };
    expect(
      saleEditSteps(
        saleEditPayload({ placements: [], payments: [], pricing }, sale, NOW),
      ),
    ).toMatchObject([{ type: 'pricing', data: pricing }]);
  });
});

describe('admission of the edits of a deal', () => {
  const admission = (changes: Partial<Placement> = {}) => {
    const sale = {
      title: null,
      advertiserName: 'Buyer',
      placements: [savedPlacement(changes)],
      payments: [],
    };
    const validate = jest.fn().mockResolvedValue(sale);
    const jobs = {
      findReplay: jest.fn().mockResolvedValue(null),
      admit: jest.fn().mockResolvedValue({ replayed: false }),
    };
    const service = new TelegramAdSalesEditAdmissionService(
      { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
      { validate } as never,
      jobs as never,
    );
    const admit = (edit: Partial<SaleEdit>) =>
      service.admit(
        'u1',
        's1',
        { placements: [], payments: [], ...edit },
        'key',
      );
    return { admit, jobs, validate };
  };
  const move = { placements: [placementEdit({ scheduledAt: NEW_TIME })] };

  it('starts one job of the deal, due before its post would go out', async () => {
    const { admit, jobs } = admission({ status: 'SCHEDULED' });
    await admit(move);
    expect(jobs.admit).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'ad_sale.edit',
        idempotencyKey: 'key',
        subject: { type: 'TELEGRAM_AD_SALE', id: 's1', title: 'Buyer' },
        total: 1,
        deadlineAt: new Date(OLD_TIME),
      }),
    );
  });

  it('starts nothing when the edit is refused, empty or too large', async () => {
    const { admit, jobs, validate } = admission();
    await expect(admit({})).rejects.toThrow('nothing to save');
    await expect(
      admit({ sale: { returnComment: 'x'.repeat(300_000) } }),
    ).rejects.toThrow('too large');
    validate.mockRejectedValue(new ConflictException('stale'));
    await expect(admit(move)).rejects.toThrow('stale');
    expect(jobs.admit).not.toHaveBeenCalled();
  });

  it('answers a repeated request with its job before any check', async () => {
    const { admit, jobs, validate } = admission();
    jobs.findReplay.mockResolvedValue({ replayed: true });
    await expect(admit(move)).resolves.toEqual({ replayed: true });
    expect(validate).not.toHaveBeenCalled();
  });

  it('asks for the money right when payments or pricing change', async () => {
    const access = {
      requireSale: jest.fn().mockResolvedValue(undefined),
      requireExpectedAccount: jest.fn().mockResolvedValue(undefined),
    };
    const edits = { admit: jest.fn().mockResolvedValue('job') };
    const controller = new TelegramAdSaleJobsController(
      access as never,
      {} as never,
      edits as never,
    );
    const pricing = { dealKind: 'PLACEMENT', expectedAmount: 1 };
    const send = (body: object) =>
      controller.edit(
        { sub: 'u1' } as never,
        's1',
        { placements: [], payments: [], ...body },
        'key',
      );
    await expect(send({})).resolves.toBe('job');
    await send({ pricing });
    await send({ payments: [paymentEdit()] });
    expect(access.requireSale.mock.calls).toEqual([
      ['u1', 's1', 'edit', false],
      ['u1', 's1', 'edit', true],
      ['u1', 's1', 'edit', true],
    ]);
    access.requireExpectedAccount.mockRejectedValue(new Error('no account'));
    await expect(send({})).rejects.toThrow('no account');
    expect(edits.admit).toHaveBeenCalledTimes(3);
  });

  it('answers 202 and leaves a busy deal to the admission', () => {
    const edit = Object.getOwnPropertyDescriptor(
      TelegramAdSaleJobsController.prototype,
      'edit',
    )?.value as object;
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, edit)).toBe(202);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, TelegramAdSaleJobsController),
    ).not.toContain(TelegramAdSaleIdleGuard);
  });
});
