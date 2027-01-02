import {
  onAudienceRepairWake,
  wakeAudienceRepairAfterCommit,
} from './telegram-crm-audience-repair-wake';

describe('purchase event wake', () => {
  it('wakes again after a purchase arrives just before both existing timers fire', async () => {
    jest.useFakeTimers();
    const wake = jest.fn();
    const unsubscribe = onAudienceRepairWake(wake);
    try {
      wakeAudienceRepairAfterCommit();
      await jest.advanceTimersByTimeAsync(39_000);
      wakeAudienceRepairAfterCommit();
      await jest.advanceTimersByTimeAsync(5_900);
      wakeAudienceRepairAfterCommit();
      await jest.advanceTimersByTimeAsync(300);
      wake.mockClear();
      await jest.advanceTimersByTimeAsync(5_800);
      expect(wake).toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(100_000);
      wake.mockClear();
      await jest.advanceTimersByTimeAsync(100_000);
      expect(wake).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      jest.useRealTimers();
    }
  });
});
