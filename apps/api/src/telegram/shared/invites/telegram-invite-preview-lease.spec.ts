import { TelegramInvitePreviewLease } from './telegram-invite-preview-lease';

it('allows only one process to use an account until its transport has closed', async () => {
  let owner: string | null = null;
  const store = {
    acquire: jest.fn(({ ownerId }: { ownerId: string }) => {
      if (owner) return Promise.resolve(false);
      owner = ownerId;
      return Promise.resolve(true);
    }),
    renew: jest.fn(() => Promise.resolve({ count: 1 })),
    release: jest.fn((_key: string, ownerId: string) => {
      if (owner === ownerId) owner = null;
      return Promise.resolve();
    }),
  };
  const first = new TelegramInvitePreviewLease(store);
  const second = new TelegramInvitePreviewLease(store);
  const lease = await first.acquire('account', 0);
  expect(lease).not.toBeNull();
  await expect(second.acquire('account', 0)).resolves.toBeNull();
  await lease!.release();
  const next = await second.acquire('account', 0);
  expect(next).not.toBeNull();
  await next!.release();
});

it('does not open a preview after the acquisition deadline, even when the database answers late', async () => {
  jest.useFakeTimers();
  let grant!: (value: boolean) => void;
  const pending = new Promise<boolean>((resolve) => {
    grant = resolve;
  });
  const store = {
    acquire: jest.fn().mockReturnValue(pending),
    renew: jest.fn(),
    release: jest.fn().mockResolvedValue(undefined),
  };
  try {
    const request = new TelegramInvitePreviewLease(store).acquire(
      'account',
      500,
    );
    await jest.advanceTimersByTimeAsync(500);
    await expect(request).resolves.toBeNull();
    grant(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(store.release).toHaveBeenCalledTimes(1);
  } finally {
    grant(false);
    jest.useRealTimers();
  }
});

it('signals loss of exclusive ownership when renewal fails', async () => {
  jest.useFakeTimers();
  const store = {
    acquire: jest.fn().mockResolvedValue(true),
    renew: jest.fn().mockResolvedValue({ count: 0 }),
    release: jest.fn().mockResolvedValue(undefined),
  };
  try {
    const lease = await new TelegramInvitePreviewLease(store).acquire(
      'account',
      0,
    );
    await jest.advanceTimersByTimeAsync(20_000);
    expect(lease!.signal.aborted).toBe(true);
    await lease!.release();
  } finally {
    jest.useRealTimers();
  }
});
