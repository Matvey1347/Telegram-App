import { HttpException, Logger } from '@nestjs/common';
import { planHoldTable } from './__fixtures__/plan-hold-table';
import { activatePlanJob } from './cross-promotion-plan-lock';

function setup() {
  const table = planHoldTable((planId) =>
    planId.startsWith('plan-') ? 'w1' : undefined,
  );
  /** The write of the job row; says on which connection it was made. */
  const activate = jest.fn((db: unknown) => {
    table.events.push(
      `job ${db === table.tx ? 'in' : 'outside'} the transaction`,
    );
    return Promise.resolve('job-1');
  });
  const admit = (planId = 'plan-1') =>
    activatePlanJob(
      table.prisma as never,
      { workspaceId: 'w1', subjectId: planId },
      activate,
    );
  const mark = (heldUntil: Date, planId = 'plan-1') =>
    table.prisma.crossPromotionPlanHold.create({ data: { planId, heldUntil } });
  return { ...table, activate, admit, mark };
}

const refusalOf = (error: unknown) => ({
  status: (error as HttpException).getStatus(),
  code: ((error as HttpException).getResponse() as { code: string }).code,
});

describe('activatePlanJob', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-12T10:00Z') }));
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  // A job row written on another connection would outlive a transaction that
  // timed out and lost the lock: a request could then mark the plan as well.
  it('writes the job in the transaction that holds the row lock of the plan', async () => {
    const { admit, events } = setup();

    await expect(admit()).resolves.toBe('job-1');

    expect(events).toEqual([
      'begin {"isolationLevel":"ReadCommitted"}',
      "SET LOCAL lock_timeout = '2s'",
      'lock plan-1',
      'job in the transaction',
    ]);
  });

  it('refuses the job while a request outside a job is changing the plan', async () => {
    const { admit, mark, activate } = setup();
    await mark(new Date(Date.now() + 1_000));
    // A request on another plan does not hold this one.
    await mark(new Date(Date.now() + 1_000), 'plan-2');

    const refused = await admit().catch((error: unknown) => error);

    expect(refusalOf(refused)).toEqual({
      status: 409,
      code: 'CROSS_PROMOTION_PLAN_HELD',
    });
    expect(activate).not.toHaveBeenCalled();
  });

  it('admits the job once the mark of a stopped process has run out', async () => {
    const { admit, mark } = setup();
    await mark(new Date(Date.now() - 1));

    await expect(admit()).resolves.toBe('job-1');
  });

  it('answers 404 for a plan that is gone or belongs to another workspace', async () => {
    const { admit, activate } = setup();

    const refused = await admit('foreign').catch((error: unknown) => error);

    expect(refusalOf(refused)).toEqual({
      status: 404,
      code: 'CROSS_PROMOTION_PLAN_NOT_FOUND',
    });
    expect(activate).not.toHaveBeenCalled();
  });

  // The job layer tells a duplicate key from a busy item by this error.
  it('passes on the error of the write itself untouched', async () => {
    const { admit, activate } = setup();
    const duplicate = Object.assign(new Error('Unique'), { code: 'P2002' });
    activate.mockRejectedValueOnce(duplicate);

    await expect(admit()).rejects.toBe(duplicate);
  });

  // Nothing was written: the caller hears "try again", not a server error.
  it('answers 503 when the transaction runs out of time under the write', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { admit, activate } = setup();
    activate.mockRejectedValueOnce(
      Object.assign(new Error('Transaction already closed'), { code: 'P2028' }),
    );

    const refused = await admit().catch((error: unknown) => error);

    expect(refusalOf(refused)).toEqual({
      status: 503,
      code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE',
    });
  });

  it('answers 503 when the lock of the plan cannot be taken', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { admit, prisma, activate } = setup();
    prisma.$queryRaw.mockRejectedValueOnce(
      Object.assign(new Error('lock timeout'), { code: 'P2010' }),
    );

    const refused = await admit().catch((error: unknown) => error);

    expect(refusalOf(refused)).toEqual({
      status: 503,
      code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE',
    });
    expect(activate).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      'CROSS_PROMOTION_PLAN_LOCK_FAILED plan-1 P2010',
    );
  });
});
