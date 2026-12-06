import { TelegramDraftImportWorker } from './telegram-draft-import-worker.service';

describe('TelegramDraftImportWorker', () => {
  it('disarms after checking an empty queue on startup and after an explicit wake', async () => {
    jest.useFakeTimers();
    const prisma = { $queryRaw: jest.fn(() => Promise.resolve([])) };
    const worker = new TelegramDraftImportWorker(prisma as never, {} as never);
    try {
      worker.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(0);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
      expect(jest.getTimerCount()).toBe(0);

      worker.wake();
      await jest.advanceTimersByTimeAsync(0);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
      await jest.advanceTimersByTimeAsync(60_000);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(4);
    } finally {
      worker.onApplicationShutdown();
      jest.useRealTimers();
    }
  });
});
