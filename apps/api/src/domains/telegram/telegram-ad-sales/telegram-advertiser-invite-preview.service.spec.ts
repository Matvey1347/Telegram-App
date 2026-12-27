import { TelegramAdvertiserInvitePreviewService } from './telegram-advertiser-invite-preview.service';

describe('client channel invite preview', () => {
  it('fills missing private-invite details using a reserved account', async () => {
    const page = {
      read: jest
        .fn()
        .mockResolvedValue({
          title: 'Public',
          photoUrl: null,
          subscribers: null,
        }),
    };
    const accounts = {
      findFirst: jest.fn().mockResolvedValue({ id: 'reader' }),
    };
    const guard = {
      reserve: jest
        .fn()
        .mockResolvedValue({ id: 'reader', token: 'reservation' }),
      release: jest.fn().mockResolvedValue(undefined),
    };
    const telegram = {
      read: jest
        .fn()
        .mockImplementation(async (_credentials, _hash, closed) => {
          await closed();
          return { title: 'Private', photoUrl: 'photo', subscribers: 123 };
        }),
    };
    const service = new TelegramAdvertiserInvitePreviewService(
      { telegramUserAccountIntegration: accounts } as never,
      page as never,
      { credentials: () => ({ session: 'test' }) } as never,
      telegram as never,
      guard as never,
    );
    await expect(service.read('workspace', '+SyntheticHash1')).resolves.toEqual(
      { title: 'Public', photoUrl: 'photo', subscribers: 123 },
    );
    expect(guard.reserve).toHaveBeenCalledWith('workspace');
    expect(guard.release).toHaveBeenCalledWith(
      'workspace',
      'reader',
      'reservation',
    );
  });

  it('does not contact Telegram when no suitable account can be reserved', async () => {
    const telegram = { read: jest.fn() };
    const service = new TelegramAdvertiserInvitePreviewService(
      {} as never,
      { read: jest.fn().mockResolvedValue(null) } as never,
      {} as never,
      telegram as never,
      { reserve: jest.fn().mockResolvedValue(null) } as never,
    );
    await expect(
      service.read('workspace', '+SyntheticHash1'),
    ).resolves.toBeNull();
    expect(telegram.read).not.toHaveBeenCalled();
  });
});
