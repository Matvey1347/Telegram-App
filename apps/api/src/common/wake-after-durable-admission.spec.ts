import { ConflictException } from '@nestjs/common';
import { wakeAfterDurableAdmission } from './wake-after-durable-admission';
import { TelegramImportDueWorker } from '../domains/telegram/telegram-channels/telegram-import-due-worker';

describe('durable admission wake', () => {
  it('recovers committed work on an idle worker without another client command', async () => {
    jest.useFakeTimers();
    let committed = false;
    let executed = 0;
    const worker = new TelegramImportDueWorker(
      async () => {
        if (!committed) return false;
        committed = false;
        executed += 1;
        return true;
      },
      async () => null,
      jest.fn(),
    );
    try {
      worker.start();
      await jest.advanceTimersByTimeAsync(0);
      const admit = jest.fn(async () => {
        committed = true;
        throw new Error('DB ACK lost');
      });
      await expect(wakeAfterDurableAdmission(admit, () => worker.wake())).rejects.toThrow('DB ACK lost');
      await jest.advanceTimersByTimeAsync(0);
      expect(executed).toBe(1);
      expect(admit).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(60000);
      expect(executed).toBe(1);
    } finally {
      worker.stop();
      jest.useRealTimers();
    }
  });

  it('wakes for a receipt but does not scan for an explicit conflict', async () => {
    const wake = jest.fn();
    await expect(wakeAfterDurableAdmission(async () => 'receipt', wake)).resolves.toBe('receipt');
    await expect(wakeAfterDurableAdmission(async () => { throw new ConflictException('conflict'); }, wake)).rejects.toThrow('conflict');
    expect(wake).toHaveBeenCalledTimes(1);
  });
});
