import { dueWakeDelay } from './db-due-sample';
import { TelegramImportDueWorker } from '../domains/telegram/telegram-channels/telegram-import-due-worker';

describe('database-clock worker timers', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([-3600_000, 3600_000])(
    'uses DB-relative delay with host skew of %dms and becomes idle after execution',
    async (skew) => {
      const dbNow = new Date('2030-01-01T00:00:00.000Z');
      jest.setSystemTime(dbNow.getTime() + skew);
      const sample = { dbNow, dueAt: new Date(dbNow.getTime() + 10_000) };
      const processNext = jest.fn().mockResolvedValue(false);
      const next = jest.fn().mockResolvedValueOnce(sample).mockResolvedValue(null);
      const worker = new TelegramImportDueWorker(processNext, next, jest.fn());
      worker.start();
      try {
        await jest.advanceTimersByTimeAsync(0);
        expect(processNext).toHaveBeenCalledTimes(1);
        expect(dueWakeDelay(sample)).toBe(10_000);
        await jest.advanceTimersByTimeAsync(9999);
        expect(processNext).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(processNext).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(60000);
        expect(processNext).toHaveBeenCalledTimes(2);
      } finally {
        worker.stop();
      }
    },
  );
});
