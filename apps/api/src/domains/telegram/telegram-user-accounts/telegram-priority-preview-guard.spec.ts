import { TelegramUserAccountsService } from './telegram-user-accounts.service';

it('refuses priority publishing while an invite preview owns the session', async () => {
  const tx = {
    telegramUserAccountIntegration: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      update: jest.fn(),
    },
  };
  const prisma = {
    telegramUserAccountIntegration: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ isActive: true, status: 'connected' }),
    },
    $transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
  };
  const service = new TelegramUserAccountsService(
    prisma as never,
    { resolveWorkspaceIdForUser: () => 'workspace' } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  await expect(
    service.update('user', 'reader', { isPriorityPublisher: true }),
  ).rejects.toThrow('preview');
});
