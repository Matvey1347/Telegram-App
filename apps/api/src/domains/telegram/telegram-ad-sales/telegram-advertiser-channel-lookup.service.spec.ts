import { TelegramAdvertiserChannelLookupService } from './telegram-advertiser-channel-lookup.service';

const url = 'https://t.me/+Hash_1';
const seen = (over: object = {}) => ({
  title: 'Seen',
  photoUrl: null,
  telegramChatId: null,
  admin: false,
  ...over,
});

function setup(accounts: number, answers: object[] = [], publishing = 0) {
  const connected = Array.from({ length: accounts }, (_, index) => ({
    telegramUserId: `person-${index}`,
    apiId: String(index),
  }));
  const prisma = {
    telegramChannel: { findFirst: jest.fn().mockResolvedValue(null) },
    telegramChannelSourceAccess: { findMany: jest.fn().mockResolvedValue([]) },
    telegramUserAccountIntegration: {
      findMany: jest
        .fn()
        .mockResolvedValueOnce(connected)
        .mockResolvedValueOnce(connected.slice(0, publishing)),
      findFirst: jest.fn().mockResolvedValue({ id: 'a' }),
    },
    scheduledTaskLease: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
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
    prisma.telegramChannelSourceAccess.findMany.mockResolvedValue([
      { sourceId: 'a' },
    ]);
    await expect(service.find('w', [url])).resolves.toMatchObject({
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
    await expect(service.find('w', [url])).resolves.toMatchObject({
      title: 'Seen',
      telegramChatId: '7',
      access: 'ADMIN',
    });
    expect(previews.read).toHaveBeenCalledTimes(2);
  });

  it('says there is no access only when every account was asked', async () => {
    const all = setup(2, [seen(), seen()]);
    expect((await all.service.find('w', [url])).access).toBe('NONE');
    const one = setup(2, [seen(), { problem: 'UNAVAILABLE' }]);
    expect((await one.service.find('w', [url])).access).toBeUndefined();
    const many = setup(9, Array<object>(9).fill(seen()));
    expect((await many.service.find('w', [url])).access).toBeUndefined();
    expect(many.previews.read).toHaveBeenCalledTimes(5);
  });

  it('leaves the access unknown while some account publishes', async () => {
    const { service, previews } = setup(3, [seen(), seen()], 1);
    expect((await service.find('w', [url])).access).toBeUndefined();
    expect(previews.read).toHaveBeenCalledTimes(2);
  });

  it.each(['EXPIRED', 'NOT_FOUND'])(
    'stops at %s: other accounts would hear the same',
    async (problem) => {
      const { service, previews } = setup(3, [{ problem }]);
      await expect(service.find('w', [url])).resolves.toEqual({ problem });
      expect(previews.read).toHaveBeenCalledTimes(1);
    },
  );

  it('goes on to the next link of the channel when one has expired', async () => {
    const { service, previews } = setup(1, [
      { problem: 'EXPIRED' },
      seen({ admin: true }),
    ]);
    const found = await service.find('w', [url, 'https://t.me/+Hash_2']);
    expect(found).toMatchObject({ title: 'Seen', access: 'ADMIN' });
    expect(previews.read).toHaveBeenLastCalledWith(
      expect.anything(),
      { inviteHash: 'Hash_2' },
      true,
    );
  });

  it('asks the next account when one is limited', async () => {
    const { service, previews } = setup(2, [
      { problem: 'LIMITED', waitSeconds: 5 },
      seen(),
    ]);
    const found = await service.find('w', [url]);
    expect(found).toMatchObject({ title: 'Seen' });
    expect(found.access).toBeUndefined();
    expect(previews.read).toHaveBeenCalledTimes(2);
  });

  it('tells why nothing could be read', async () => {
    await expect(setup(0).service.find('w', [url])).resolves.toEqual({
      problem: 'NO_ACCOUNT',
    });
    await expect(
      setup(1).service.find('w', ['example.com/x']),
    ).resolves.toEqual({
      problem: 'NOT_TELEGRAM',
    });
  });

  it('asks Telegram nothing when the person named the channel', async () => {
    const { service, previews } = setup(1);
    await expect(service.find('w', [url], false)).resolves.toEqual({});
    expect(previews.read).not.toHaveBeenCalled();
  });
});
