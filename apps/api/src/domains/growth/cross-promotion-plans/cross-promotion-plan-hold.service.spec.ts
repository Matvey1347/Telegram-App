import { ConflictException, Logger } from '@nestjs/common';
import { planHoldTable } from './__fixtures__/plan-hold-table';
import {
  CrossPromotionPlanHoldService,
  PLAN_HOLD_MS,
  PLAN_HOLD_RENEW_MS,
} from './cross-promotion-plan-hold.service';

function setup() {
  const table = planHoldTable((planId) =>
    planId.startsWith('plan-') ? 'w1' : 'w2',
  );
  /** Plans a job is working on. */
  const busy = new Set<string>();
  const jobs = {
    assertSubjectIdle: jest.fn((_user: string, subject: { id: string }) => {
      table.events.push(`job? ${subject.id}`);
      return busy.has(subject.id)
        ? Promise.reject(new ConflictException('WORKSPACE_JOB_SUBJECT_BUSY'))
        : Promise.resolve();
    }),
  };
  const service = new CrossPromotionPlanHoldService(
    table.prisma as never,
    { resolveWorkspaceIdForUser: () => Promise.resolve('w1') } as never,
    jobs as never,
  );
  return { ...table, busy, jobs, service };
}

describe('CrossPromotionPlanHoldService', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-12T10:00Z') }));
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('marks the plan for as long as the request runs', async () => {
    const { service, rows } = setup();

    const release = await service.hold('user-1', 'plan-1');
    expect(rows).toEqual([
      expect.objectContaining({
        planId: 'plan-1',
        heldUntil: new Date(Date.now() + PLAN_HOLD_MS),
      }),
    ]);
    expect(await service.held('plan-1')).toBe(true);
    expect(await service.held('plan-2')).toBe(false);

    await release();
    expect(rows).toEqual([]);
    expect(await service.held('plan-1')).toBe(false);
  });

  it('refuses the request while a job works on the plan and leaves no mark', async () => {
    const { service, rows, busy } = setup();
    busy.add('plan-1');

    await expect(service.hold('user-1', 'plan-1')).rejects.toThrow(
      'WORKSPACE_JOB_SUBJECT_BUSY',
    );
    expect(rows).toEqual([]);
  });

  // A job admitted while the request waited for the lock is seen only by a
  // check that begins after the lock is taken.
  it('looks for a job and writes the mark only under the row lock of the plan', async () => {
    const { service, events } = setup();

    await service.hold('user-1', 'plan-1');

    expect(events).toEqual(['lock plan-1', 'job? plan-1', 'mark plan-1']);
  });

  it('lets several requests hold one plan, each removing its own mark', async () => {
    const { service, rows } = setup();

    const first = await service.hold('user-1', 'plan-1');
    const second = await service.hold('user-1', 'plan-1');
    expect(rows).toHaveLength(2);

    await first();
    expect(await service.held('plan-1')).toBe(true);
    await second();
    expect(await service.held('plan-1')).toBe(false);
  });

  it('keeps the mark of a long request alive and stops when the request ends', async () => {
    const { service, rows, prisma } = setup();

    const release = await service.hold('user-1', 'plan-1');
    await jest.advanceTimersByTimeAsync(PLAN_HOLD_MS * 3);
    expect(await service.held('plan-1')).toBe(true);
    expect(rows[0].heldUntil.getTime()).toBeGreaterThan(Date.now());

    await release();
    const renewals = prisma.crossPromotionPlanHold.updateMany.mock.calls.length;
    await jest.advanceTimersByTimeAsync(PLAN_HOLD_RENEW_MS * 4);
    expect(prisma.crossPromotionPlanHold.updateMany).toHaveBeenCalledTimes(
      renewals,
    );
  });

  it('frees the plan of a process that stopped, once its time is out', async () => {
    const { service, rows, prisma } = setup();
    await service.hold('user-1', 'plan-1');
    // The process is gone: nothing renews the mark and nothing removes it.
    jest.clearAllTimers();

    jest.setSystemTime(Date.now() + PLAN_HOLD_MS - 1_000);
    expect(await service.held('plan-1')).toBe(true);
    jest.setSystemTime(Date.now() + 2_000);
    expect(await service.held('plan-1')).toBe(false);

    // The next request on the plan clears the leftover.
    await service.hold('user-1', 'plan-1');
    expect(rows).toHaveLength(1);
    expect(rows[0].heldUntil.getTime()).toBeGreaterThan(Date.now());
    expect(prisma.crossPromotionPlanHold.deleteMany).toHaveBeenCalledTimes(2);
  });

  it('leaves a plan of another workspace to the route: no mark and no job lookup', async () => {
    const { service, rows, jobs } = setup();

    const release = await service.hold('user-1', 'foreign');
    await release();

    expect(rows).toEqual([]);
    expect(jobs.assertSubjectIdle).not.toHaveBeenCalled();
  });

  it('does not fail the request when its mark cannot be removed', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, prisma } = setup();
    const release = await service.hold('user-1', 'plan-1');
    prisma.crossPromotionPlanHold.deleteMany.mockRejectedValueOnce(
      Object.assign(new Error('connection lost'), { code: 'P1001' }),
    );

    await expect(release()).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      'CROSS_PROMOTION_PLAN_HOLD_RELEASE_FAILED plan-1 P1001',
    );
  });
});
