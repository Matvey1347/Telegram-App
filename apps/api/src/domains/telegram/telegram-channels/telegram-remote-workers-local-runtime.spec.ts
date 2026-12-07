import { TelegramPublicChannelImportWorker } from './telegram-public-channel-import-worker.service';
import { TelegramPrivateChannelImportWorker } from './telegram-private-channel-import-worker.service';
import { TelegramManualSyncWorker } from '../telegram-sync/telegram-manual-sync-worker.service';

describe('LOCAL bot runtime remote worker exclusion', () => {
  it('does not claim remote work on bootstrap, explicit wake or direct invocation', async () => {
    const original = process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
    process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = 'LOCAL';
    const prisma = { $queryRaw: jest.fn() };
    const workers = [
      new TelegramPublicChannelImportWorker(prisma as never, {} as never),
      new TelegramPrivateChannelImportWorker(prisma as never, {} as never, {} as never),
      new TelegramManualSyncWorker(prisma as never, {} as never),
    ];
    try {
      for (const worker of workers) {
        worker.onApplicationBootstrap();
        worker.wake();
        await expect(worker.processNext()).resolves.toBe(false);
      }
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    } finally {
      for (const worker of workers) worker.onApplicationShutdown();
      if (original === undefined) delete process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT;
      else process.env.TELEGRAM_BOT_RUNTIME_ENVIRONMENT = original;
    }
  });
});
