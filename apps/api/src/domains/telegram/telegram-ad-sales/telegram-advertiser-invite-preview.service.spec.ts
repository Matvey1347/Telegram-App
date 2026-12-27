import { TelegramAdvertiserInvitePreviewService } from './telegram-advertiser-invite-preview.service';

describe('client channel invite preview', () => {
  it('fills missing private-invite details when a public page is incomplete', async () => {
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
    const sessions = {
      credentials: jest.fn().mockReturnValue({ session: 'test' }),
    };
    const telegram = {
      read: jest
        .fn()
        .mockResolvedValue({
          title: 'Private',
          photoUrl: 'photo',
          subscribers: 123,
        }),
    };
    const service = new TelegramAdvertiserInvitePreviewService(
      { telegramUserAccountIntegration: accounts } as never,
      page as never,
      sessions as never,
      telegram as never,
    );
    await expect(service.read('workspace', '+SyntheticHash1')).resolves.toEqual(
      { title: 'Public', photoUrl: 'photo', subscribers: 123 },
    );
  });
  it('uses a non-publishing account when the public page has no data', async () => {
    const page = { read: jest.fn().mockResolvedValue(null) };
    const accounts = {
      findFirst: jest.fn().mockResolvedValue({ id: 'reader' }),
    };
    const sessions = {
      credentials: jest.fn().mockReturnValue({ session: 'test' }),
    };
    const telegram = {
      read: jest.fn().mockResolvedValue({
        title: 'News',
        photoUrl: 'data:image/webp;base64,abc',
        subscribers: 123,
      }),
    };
    const service = new TelegramAdvertiserInvitePreviewService(
      { telegramUserAccountIntegration: accounts } as never,
      page as never,
      sessions as never,
      telegram as never,
    );
    await expect(service.read('workspace', '+SyntheticHash1')).resolves.toEqual(
      {
        title: 'News',
        photoUrl: 'data:image/webp;base64,abc',
        subscribers: 123,
      },
    );
    expect(accounts.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace',
          mtprotoPublishingEnabled: false,
          isActive: true,
        }),
      }),
    );
    expect(telegram.read).toHaveBeenCalledTimes(1);
  });

  it('does not contact Telegram when no suitable account exists', async () => {
    const telegram = { read: jest.fn() };
    const service = new TelegramAdvertiserInvitePreviewService(
      {
        telegramUserAccountIntegration: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      } as never,
      { read: jest.fn().mockResolvedValue(null) } as never,
      {} as never,
      telegram as never,
    );
    await expect(
      service.read('workspace', '+SyntheticHash1'),
    ).resolves.toBeNull();
    expect(telegram.read).not.toHaveBeenCalled();
  });
});
