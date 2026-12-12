import { ScheduledTaskWakeTimer } from './scheduled-task-wake-timer';

const now = new Date('2026-08-19T08:00:00.000Z');

describe('ScheduledTaskWakeTimer', () => {
  beforeAll(() => jest.useFakeTimers());
  beforeEach(() => {
    jest.clearAllTimers();
    jest.setSystemTime(now);
  });
  afterAll(() => jest.useRealTimers());

  it('waits for a live claim to expire without querying in a zero-delay loop', async () => {
    const claimExpiresAt = new Date(now.getTime() + 20_000);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        nextScheduledRunAt: new Date(now.getTime() - 60_000),
        scheduledClaimExpiresAt: claimExpiresAt,
      });
    const onWake = jest.fn().mockResolvedValue(undefined);
    const timer = new ScheduledTaskWakeTimer(
      { scheduledTaskConfig: { findFirst } } as never,
      onWake,
      jest.fn(),
    );

    await timer.scheduleNext();

    expect(jest.getTimerCount()).toBe(1);
    await jest.advanceTimersByTimeAsync(19_999);
    expect(findFirst).toHaveBeenCalledTimes(2);
    expect(onWake).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(onWake).toHaveBeenCalledTimes(1);
    timer.destroy();
  });
  it('rechecks a long foreign claim within 30 seconds', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        nextScheduledRunAt: new Date(now.getTime() - 60_000),
        scheduledClaimExpiresAt: new Date(now.getTime() + 600_000),
      });
    const onWake = jest.fn().mockResolvedValue(undefined);
    const timer = new ScheduledTaskWakeTimer(
      { scheduledTaskConfig: { findFirst } } as never,
      onWake,
      jest.fn(),
    );
    await timer.scheduleNext();
    await jest.advanceTimersByTimeAsync(29_999);
    expect(onWake).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(onWake).toHaveBeenCalledTimes(1);
    timer.destroy();
  });

  it('keeps the publication wake and error recovery independent', async () => {
    const publicationAt = new Date(now.getTime() + 10_000);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({
        nextScheduledRunAt: publicationAt,
      })
      .mockResolvedValueOnce(null);
    const onWake = jest.fn().mockResolvedValue(undefined);
    const timer = new ScheduledTaskWakeTimer(
      { scheduledTaskConfig: { findFirst } } as never,
      onWake,
      jest.fn(),
    );

    timer.armRecovery(30_000);
    await timer.scheduleNext();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(onWake).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(20_000);
    expect(onWake).toHaveBeenCalledTimes(2);
    timer.destroy();
  });
  it('excludes active executions while arming a future publication wake', async () => {
    const publicationAt = new Date(now.getTime() + 30_000);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ nextScheduledRunAt: publicationAt })
      .mockResolvedValueOnce(null);
    const onWake = jest.fn().mockResolvedValue(undefined);
    const timer = new ScheduledTaskWakeTimer(
      { scheduledTaskConfig: { findFirst } } as never,
      onWake,
      jest.fn(),
      () => ['hung-maintenance'],
    );
    await timer.scheduleNext();
    for (const [query] of findFirst.mock.calls)
      expect(query.where.id).toEqual({ notIn: ['hung-maintenance'] });
    await jest.advanceTimersByTimeAsync(30_000);
    expect(onWake).toHaveBeenCalledTimes(1);
    timer.destroy();
  });
  it('preserves the known deadline when a recovery recomputation fails', async () => {
    const publicationAt = new Date(now.getTime() + 35_000);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ nextScheduledRunAt: publicationAt })
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValueOnce(null);
    const onWake = jest.fn().mockResolvedValue(undefined);
    const onError = jest.fn();
    const timer = new ScheduledTaskWakeTimer(
      { scheduledTaskConfig: { findFirst } } as never,
      onWake,
      onError,
    );
    await timer.scheduleNext();
    timer.armRecovery(30_000, () => timer.scheduleNext());
    await jest.advanceTimersByTimeAsync(30_000);
    expect(onError).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(onWake).toHaveBeenCalledTimes(1);
    timer.destroy();
  });
  it('cancels recovery and rejects late timer rearming after destruction', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      nextScheduledRunAt: new Date(now.getTime() + 60_000),
    });
    const onWake = jest.fn().mockResolvedValue(undefined);
    const timer = new ScheduledTaskWakeTimer(
      { scheduledTaskConfig: { findFirst } } as never,
      onWake,
      jest.fn(),
    );
    const pending = timer.scheduleNext();
    timer.armRecovery(30_000);
    timer.destroy();
    await pending;
    await timer.scheduleNext();
    timer.armRecovery(30_000);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(jest.getTimerCount()).toBe(0);
    expect(onWake).not.toHaveBeenCalled();
  });
});
