import { TelegramMtprotoInviteAdminReader } from './telegram-mtproto-invite-admin-reader';

const seconds = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

function createReader() {
  const profilePhotoDataUrl = jest.fn(
    (_client: unknown, user: { id: string }) =>
      Promise.resolve(`photo:${user.id}`),
  );
  const reader = new TelegramMtprotoInviteAdminReader({
    entityAccessHashValue: () => null,
    getTelegramErrorCode: () => null,
    logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
    maxInviteLinkPages: 5,
    profilePhotoDataUrl,
    telegramResolveTimeoutMs: 1_000,
    toBigInt: (value: unknown) =>
      value == null ? null : BigInt(value as string),
    toFiniteNumber: (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? value : null,
    toTelegramDate: (value: unknown) =>
      typeof value === 'number' ? new Date(value * 1000) : null,
    unwrapExportedChatInvite: (invite: unknown) => invite,
    withTimeout: (promise: Promise<unknown>) => promise,
  } as never);
  return { reader, profilePhotoDataUrl };
}

describe('TelegramMtprotoInviteAdminReader.collectInviteLinksForAdmin', () => {
  it('downloads creator photos only for links kept after the cutoff', async () => {
    const { reader, profilePhotoDataUrl } = createReader();
    const recent = {
      link: 'https://t.me/+recent',
      adminId: '101',
      date: seconds('2026-12-05T10:00:00Z'),
      usage: 3,
    };
    const old = {
      link: 'https://t.me/+old',
      adminId: '202',
      date: seconds('2026-01-05T10:00:00Z'),
      usage: 9,
    };
    const invoke = jest
      .fn()
      .mockResolvedValueOnce({ invites: [recent, old], users: [], count: 2 })
      .mockResolvedValue({ invites: [], users: [], count: 2 });
    const knownUsers = new Map([
      ['101', { id: '101', firstName: 'Recent' }],
      ['202', { id: '202', firstName: 'Old' }],
    ]);

    const result = await reader.collectInviteLinksForAdmin({
      client: { invoke } as never,
      peer: {} as never,
      adminId: {} as never,
      adminUser: { id: '101' } as never,
      knownUsers: knownUsers as never,
      revoked: false,
      createdFrom: new Date('2026-12-01T00:00:00Z'),
      warnings: [],
    });

    expect(result.links.map((link) => link.url)).toEqual([recent.link]);
    expect(result.links[0]).toMatchObject({
      creatorFirstName: 'Recent',
      creatorPhotoUrl: 'photo:101',
    });
    expect(profilePhotoDataUrl).toHaveBeenCalledTimes(1);
    expect(profilePhotoDataUrl).toHaveBeenCalledWith(
      expect.anything(),
      knownUsers.get('101'),
      true,
      true,
    );
  });
});
