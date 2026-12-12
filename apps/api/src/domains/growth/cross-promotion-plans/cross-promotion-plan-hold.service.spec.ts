import { ConflictException, HttpException, Logger } from '@nestjs/common';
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
    assertSubjectIdleIn: jest.fn(
      (db: unknown, workspaceId: string, subject: { id: string }) => {
        // On the connection that holds the lock, or the look proves nothing.
        table.events.push(
          `job? ${subject.id} ${workspaceId} ${db === table.tx ? 'in' : 'outside'} the transaction`,
        );
        return busy.has(subject.id)
          ? Promise.reject(new ConflictException('WORKSPACE_JOB_SUBJECT_BUSY'))
          : Promise.resolve();
      },
    ),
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
  // statement that begins after the lock is taken, at read committed. All of
  // it runs on the one connection of the transaction: a second connection
  // awaited under the lock would exhaust the pool under load.
  it('looks for a job and writes the mark only under the row lock of the plan', async () => {
    const { service, events } = setup();

    await service.hold('user-1', 'plan-1');

    expect(events).toEqual([
      'begin {"isolationLevel":"ReadCommitted"}',
      "SET LOCAL lock_timeout = '2s'",
      'lock plan-1',
      'job? plan-1 w1 in the transaction',
      'mark plan-1',
    ]);
  });

  // A request that ran without its mark could work beside a job.
  it('refuses the request with a repeatable answer when the plan cannot be marked', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const { service, rows, prisma } = setup();
    prisma.$queryRaw.mockRejectedValueOnce(
      Object.assign(new Error('lock timeout'), { code: 'P2010' }),
    );

    const refused = await service
      .hold('user-1', 'plan-1')
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(503);
    expect((refused as HttpException).getResponse()).toMatchObject({
      code: 'CROSS_PROMOTION_PLAN_HOLD_UNAVAILABLE',
    });
    expect(rows).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      'CROSS_PROMOTION_PLAN_LOCK_FAILED plan-1 P2010',
    );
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

  // A job may have been admitted once the mark ran out: a renewal that comes
  // late must not put the mark back beside it.
  it('does not revive a mark that ran out before its renewal came', async () => {
    const { service, rows } = setup();
    await service.hold('user-1', 'plan-1');
    // The process stood still for longer than the mark lives.
    jest.setSystemTime(Date.now() + PLAN_HOLD_MS + 1);

    await jest.advanceTimersByTimeAsync(PLAN_HOLD_RENEW_MS);

    expect(await service.held('plan-1')).toBe(false);
    expect(rows[0].heldUntil.getTime()).toBeLessThan(Date.now());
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
    expect(jobs.assertSubjectIdleIn).not.toHaveBeenCalled();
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
