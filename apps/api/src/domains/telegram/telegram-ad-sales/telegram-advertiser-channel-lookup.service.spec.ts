import { TelegramAdvertiserChannelLookupService } from './telegram-advertiser-channel-lookup.service';

const url = 'https://t.me/+Hash_1';
const seen = (over: object = {}) => ({
  title: 'Seen',
  photoUrl: null,
  telegramChatId: null,
  admin: false,
  ...over,
});

function setup(accounts: number, answers: object[] = []) {
  const prisma = {
    telegramChannel: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramChannelAdminLink: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramUserAccountIntegration: {
      findMany: jest.fn(({ take }: { take: number }) =>
        Promise.resolve(
          Array.from({ length: Math.min(accounts, take) }, (_, index) => ({
            apiId: String(index),
          })),
        ),
      ),
    },
  };
  const previews = { read: jest.fn() };
  for (const answer of answers) previews.read.mockResolvedValueOnce(answer);
  const service = new TelegramAdvertiserChannelLookupService(
    prisma as never,
    { decrypt: () => 'x' } as never,
    previews as never,
  );
  return { service, prisma, previews };
}

describe('what a client link leads to', () => {
  it('knows our own channel without asking Telegram', async () => {
    const { service, prisma, previews } = setup(2);
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'own',
      title: 'Our channel',
      photoUrl: null,
      telegramChatId: '-10042',
    });
    prisma.telegramChannelAdminLink.findFirst.mockResolvedValue({ id: 'a' });
    await expect(service.find('w', url)).resolves.toMatchObject({
      title: 'Our channel',
      telegramChannelId: 'own',
      telegramChatId: '42',
      access: 'ADMIN',
    });
    expect(prisma.telegramChannel.findFirst.mock.calls[0]).toEqual([
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'w' }) as unknown,
      }),
    ]);
    expect(previews.read).not.toHaveBeenCalled();
  });

  it('asks the accounts one by one until an admin is found', async () => {
    const { service, previews } = setup(3, [
      seen(),
      seen({ telegramChatId: '7', admin: true }),
    ]);
    await expect(service.find('w', url)).resolves.toMatchObject({
      title: 'Seen',
      telegramChatId: '7',
      access: 'ADMIN',
    });
    expect(previews.read).toHaveBeenCalledTimes(2);
  });

  it('says there is no access only when every account was asked', async () => {
    const all = setup(2, [seen(), seen()]);
    expect((await all.service.find('w', url)).access).toBe('NONE');
    const one = setup(2, [seen(), { problem: 'UNAVAILABLE' }]);
    expect((await one.service.find('w', url)).access).toBeUndefined();
    const many = setup(9, Array<object>(9).fill(seen()));
    expect((await many.service.find('w', url)).access).toBeUndefined();
    expect(many.previews.read).toHaveBeenCalledTimes(5);
  });

  it.each(['EXPIRED', 'NOT_FOUND', 'LIMITED'])(
    'stops at %s: other accounts would hear the same',
    async (problem) => {
      const { service, previews } = setup(3, [{ problem }]);
      await expect(service.find('w', url)).resolves.toEqual({ problem });
      expect(previews.read).toHaveBeenCalledTimes(1);
    },
  );

  it('tells why nothing could be read', async () => {
    await expect(setup(0).service.find('w', url)).resolves.toEqual({
      problem: 'NO_ACCOUNT',
    });
    await expect(setup(1).service.find('w', 'example.com/x')).resolves.toEqual({
      problem: 'NOT_TELEGRAM',
    });
  });

  it('asks Telegram nothing when the person named the channel', async () => {
    const { service, previews } = setup(1);
    await expect(service.find('w', url, false)).resolves.toEqual({});
    expect(previews.read).not.toHaveBeenCalled();
  });
});
