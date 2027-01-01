import { TelegramCrmAudiencePurchaseEventService } from './telegram-crm-audience-purchase-event.service';
import { wakeAudienceRepairAfterCommit } from './telegram-crm-audience-repair-wake';

describe('purchase audience event recovery', () => {
  it('does not query an empty queue again while idle', async () => {
    jest.useFakeTimers();
    const prisma = {
      $transaction: jest.fn().mockResolvedValue(false),
      telegramCrmAudiencePurchaseEvent: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const worker = new TelegramCrmAudiencePurchaseEventService(prisma as never);
    try {
      worker.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(15 * 60_000);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    } finally {
      worker.onModuleDestroy();
      jest.useRealTimers();
    }
  });

  it('does not lose a purchase wake while a drain is running', async () => {
    jest.useFakeTimers();
    let finish!: (value: boolean) => void;
    const first = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    const prisma = {
      $transaction: jest
        .fn()
        .mockReturnValueOnce(first)
        .mockResolvedValue(false),
      telegramCrmAudiencePurchaseEvent: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const worker = new TelegramCrmAudiencePurchaseEventService(prisma as never);
    try {
      worker.onApplicationBootstrap();
      wakeAudienceRepairAfterCommit();
      await jest.advanceTimersByTimeAsync(6_000);
      finish(false);
      await jest.advanceTimersByTimeAsync(0);
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    } finally {
      finish?.(false);
      worker.onModuleDestroy();
      jest.useRealTimers();
    }
  });

  it('continues a full batch and becomes idle after the queue is empty', async () => {
    jest.useFakeTimers();
    const transaction = jest.fn();
    for (let i = 0; i < 50; i++) transaction.mockResolvedValueOnce(true);
    transaction.mockResolvedValue(false);
    const prisma = {
      $transaction: transaction,
      telegramCrmAudiencePurchaseEvent: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const worker = new TelegramCrmAudiencePurchaseEventService(prisma as never);
    try {
      worker.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(0);
      expect(transaction).toHaveBeenCalledTimes(50);
      await jest.advanceTimersByTimeAsync(250);
      expect(transaction).toHaveBeenCalledTimes(51);
      await jest.advanceTimersByTimeAsync(15 * 60_000);
      expect(transaction).toHaveBeenCalledTimes(51);
    } finally {
      worker.onModuleDestroy();
      jest.useRealTimers();
    }
  });
  it('retries after a transient database failure without a new purchase', async () => {
    jest.useFakeTimers();
    const prisma = {
      $transaction: jest
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(false),
      telegramCrmAudiencePurchaseEvent: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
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
