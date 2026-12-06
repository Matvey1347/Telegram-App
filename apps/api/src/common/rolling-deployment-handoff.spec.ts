import { RollingDeploymentHandoff } from './rolling-deployment-handoff';
import { scheduledTaskWakeNotifier } from './scheduled-task-wake-notifier';
import { TelegramImportDueWorker } from '../domains/telegram/telegram-channels/telegram-import-due-worker';
import { railwayHandoffWindowMs } from '../config/deployment-config';

describe('single-replica rolling replacement handoff', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('recovers work admitted by the retiring process after successor boot and disarms after the drain bound', async () => {
    const handoff = new RollingDeploymentHandoff();
    let committed = false;
    const executed = jest.fn();
    const nextDue = jest.fn(() => Promise.resolve(null));
    const worker = new TelegramImportDueWorker(
      () => {
        if (!committed) return Promise.resolve(false);
        committed = false;
        executed();
        return Promise.resolve(true);
      },
      nextDue,
      jest.fn(),
    );
    try {
      worker.start();
      await jest.advanceTimersByTimeAsync(0);
      expect(executed).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
      handoff.ready(5_000);
      await jest.advanceTimersByTimeAsync(1_000);
      // Another process committed, but did not signal this process before exit.
      committed = true;
      await jest.advanceTimersByTimeAsync(1_000);
      expect(executed).toHaveBeenCalledTimes(1);
      // A repeated health check must not extend this finite window.
      handoff.ready(5_000);
      await jest.advanceTimersByTimeAsync(3_000);
      expect(jest.getTimerCount()).toBe(0);
      const scans = nextDue.mock.calls.length;
      await jest.advanceTimersByTimeAsync(60_000);
      expect(nextDue).toHaveBeenCalledTimes(scans);
    } finally {
      worker.stop();
      handoff.onApplicationShutdown();
    }
  });

  it('does not run on ordinary local health checks and cancels all handoff work on shutdown', async () => {
    const handoff = new RollingDeploymentHandoff();
    const listener = jest.fn();
    scheduledTaskWakeNotifier.on('rolling-handoff', listener);
    try {
      handoff.ready(0);
      expect(listener).not.toHaveBeenCalled();
      handoff.ready(5_000);
      expect(listener).toHaveBeenCalledTimes(1);
      handoff.onApplicationShutdown();
      await jest.advanceTimersByTimeAsync(20_000);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      handoff.onApplicationShutdown();
      scheduledTaskWakeNotifier.off('rolling-handoff', listener);
    }
  });

  it('uses explicit Railway overlap and draining bounds without local polling', () => {
    expect(railwayHandoffWindowMs({})).toBe(0);
    expect(railwayHandoffWindowMs({ RAILWAY_DEPLOYMENT_ID: 'synthetic' })).toBe(
      15_000,
    );
    expect(
      railwayHandoffWindowMs({
        RAILWAY_DEPLOYMENT_ID: 'synthetic',
        RAILWAY_DEPLOYMENT_OVERLAP_SECONDS: '20',
        RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '30',
      }),
    ).toBe(55_000);
  });
});
