import { TelegramCrmAudiencePurchaseEventService } from './telegram-crm-audience-purchase-event.service';

describe('purchase audience event recovery', () => {
  it('retries after a transient database failure without a new purchase', async () => {
    jest.useFakeTimers();
    const prisma = {
      $transaction: jest
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(false),
    };
    const worker = new TelegramCrmAudiencePurchaseEventService(prisma as never);
    try {
      worker.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(0);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(5 * 60_000);
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    } finally {
      worker.onModuleDestroy();
      jest.useRealTimers();
    }
  });
});
