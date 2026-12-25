import { TelegramChannelDataType } from '@prisma/client';
import { TelegramSourceAccessService } from '../../../telegram/shared/imports/telegram-source-access.service';
import { publishingDb } from './__fixtures__/publishing-invite-readers.fixture';
import { PublishingInviteReaders, STOP_MS } from './publishing-invite-readers';
import { TelegramChannelAccessService } from './telegram-channel-access.service';

type Actor = {
  id: string;
  publishing: boolean;
  owner?: boolean;
  invites?: boolean;
  unreachable?: string;
};

const NOW = Date.parse('2026-12-26T00:00:00Z');

/** `recorded` accounts have a stored source row; `discoverable` ones only exist in the workspace. */
function fixture(
  recorded: Actor[],
  discoverable: Actor[] = [],
  upcoming = jest.fn().mockResolvedValue(null),
) {
  const db = publishingDb(upcoming);
  const nightly = (now = NOW) =>
    new PublishingInviteReaders(db as never, () => now);
  const publishers = nightly();
  const actors = new Map(
    [...recorded, ...discoverable].map((actor) => [actor.id, actor]),
  );
  const rights = ({ owner, invites = true }: Actor) => ({
    isCreator: Boolean(owner),
    adminRights: { inviteUsers: invites },
    canViewStats: false,
  });
  const prisma = {
    telegramChannel: {
      findFirst: async () => ({ inviteOwnerProbeAfterId: null }),
    },
    telegramUserAccountIntegration: {
      findMany: async () => discoverable.map(({ id }) => ({ id })),
    },
  };
  const catalog = new TelegramSourceAccessService(prisma as never);
  jest.spyOn(catalog, 'sourcesForChannel').mockResolvedValue(
    recorded.map((actor) => ({
      sourceId: actor.id,
      sourceType: 'MTPROTO',
      mtprotoPublishingEnabled: actor.publishing,
      ...catalog.normalizeMtprotoPermissions(rights(actor)),
    })) as never,
  );
  jest.spyOn(catalog, 'upsertAccess').mockResolvedValue({} as never);
  const probe = jest.fn(async ({ session }: { session: string }) => {
    const actor = actors.get(session)!;
    if (actor.unreachable) throw new Error(actor.unreachable);
    return { kind: 'channel', telegramChatId: '423', ...rights(actor) };
  });
  const access = new TelegramChannelAccessService(
    prisma as never,
    {} as never,
    { getPublicChannelInfo: probe } as never,
    catalog,
    {} as never,
    {} as never,
    {} as never,
    { normalizeChatId: String } as never,
  );
  jest.spyOn(access, 'connectedAccount').mockImplementation(
    async (_w, _c, id) =>
      ({
        id,
        sessionEncrypted: id,
        mtprotoPublishingEnabled: actors.get(id!)!.publishing,
      }) as never,
  );
  jest
    .spyOn(access, 'accountCredentials')
    .mockImplementation(({ sessionEncrypted }) => ({
      apiId: '1',
      apiHash: 'fixture',
      session: sessionEncrypted!,
    }));
  return {
    db,
    nightly,
    options: () => probe.mock.calls.map(([input]) => input),
    probed: () => probe.mock.calls.map(([{ session }]) => session),
    publishers,
    select: (readers: PublishingInviteReaders | null = publishers) =>
      access.verifiedSyncAccount(
        'w',
        { id: 'c', username: null, telegramChatId: '423' },
        TelegramChannelDataType.INVITE_LINKS,
        undefined,
        undefined,
        readers ?? undefined,
      ),
  };
}

describe('invite-link reader when accounts also publish', () => {
  it('reads through a publishing administrator when the workspace has no other account', async () => {
    const { select } = fixture([
      { id: 'publisher1', publishing: true },
      { id: 'publisher2', publishing: true, invites: false },
    ]);
    await expect(select()).resolves.toMatchObject({ id: 'publisher1' });
  });

  it('prefers the verified owner among publishing accounts', async () => {
    const { select } = fixture([
      { id: 'admin', publishing: true },
      { id: 'owner', publishing: true, owner: true },
    ]);
    await expect(select()).resolves.toMatchObject({ id: 'owner' });
  });

  it('leaves publishing accounts alone while a non-publishing reader works', async () => {
    const { select, probed } = fixture([
      { id: 'publisher', publishing: true, owner: true },
      { id: 'reader', publishing: false },
    ]);
    await expect(select()).resolves.toMatchObject({ id: 'reader' });
    expect(probed()).toEqual(['reader']);
  });

  it('turns to a publishing account only after recorded and discovered readers fail', async () => {
    const { select, probed } = fixture(
      [
        { id: 'publisher', publishing: true },
        { id: 'reader', publishing: false, unreachable: 'CHANNEL_PRIVATE' },
      ],
      [{ id: 'found', publishing: false, invites: false }],
    );
    await expect(select()).resolves.toMatchObject({ id: 'publisher' });
    expect(probed()).toEqual(['reader', 'found', 'publisher']);
  });

  it('still refuses when no account may manage invite links', async () => {
    const { select, probed } = fixture([
      { id: 'publisher', publishing: true, invites: false },
    ]);
    await expect(select()).rejects.toThrow(
      'No connected Telegram account verified for INVITE_LINKS',
    );
    expect(probed()).toEqual([]);
  });

  it('leaves publishing accounts alone outside the nightly sync', async () => {
    const { select, probed } = fixture([
      { id: 'publisher', publishing: true, owner: true },
    ]);
    await expect(select(null)).rejects.toThrow(
      'No connected Telegram account verified for INVITE_LINKS',
    );
    expect(probed()).toEqual([]);
  });

  it.each([
    'A wait of 900 seconds is required',
    'Telegram lookup timed out after 60000ms',
  ])(
    'waits for the next night when the non-publishing reader is only busy (%s)',
    async (unreachable) => {
      const { select, probed } = fixture([
        { id: 'publisher', publishing: true },
        { id: 'reader', publishing: false, unreachable },
      ]);
      await expect(select()).rejects.toThrow('No connected Telegram account');
      expect(probed()).toEqual(['reader']);
    },
  );

  it('does not start a read when the account has a publication ahead', async () => {
    const upcoming = jest.fn().mockResolvedValue({ id: 'post' });
    const { select, probed } = fixture(
      [{ id: 'publisher', publishing: true }],
      [],
      upcoming,
    );
    await expect(select()).rejects.toThrow(
      'publishing account skipped: a publication is due soon',
    );
    expect(probed()).toEqual([]);
  });

  it('opens a careful connection for a publishing account only', async () => {
    const publishing = fixture([{ id: 'publisher', publishing: true }]);
    await publishing.select();
    expect(publishing.options()).toEqual([
      expect.objectContaining({ carefulRead: expect.any(Object) }),
    ]);
    const reading = fixture([{ id: 'reader', publishing: false }]);
    await reading.select();
    expect(reading.options()[0]).not.toHaveProperty('carefulRead');
  });

  it('keeps the stop after a restart and lifts it before the next night', async () => {
    const { select, publishers, nightly } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    publishers.observe('publisher', new Error('A wait of 45 seconds is required'));
    await publishers.blockedBy('publisher');
    await expect(select(nightly())).rejects.toThrow(
      'until the next nightly sync',
    );
    await expect(select(nightly(NOW + STOP_MS))).resolves.toMatchObject({
      id: 'publisher',
    });
  });

  it('stays stopped for as long as Telegram asked', async () => {
    const { select, publishers, nightly } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    publishers.observe('publisher', 'FLOOD_WAIT_172800: refused');
    await publishers.blockedBy('publisher');
    await expect(select(nightly(NOW + STOP_MS))).rejects.toThrow(
      'until the next nightly sync',
    );
  });

  it('stops the same Telegram account in every workspace', async () => {
    const { publishers, nightly } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    publishers.observe('publisher', 'FLOOD_WAIT_45: refused');
    await publishers.blockedBy('publisher');
    await expect(nightly().blockedBy('same-elsewhere')).resolves.toContain(
      'until the next nightly sync',
    );
    await expect(nightly().blockedBy('other')).resolves.toBeNull();
  });

  it('still stops this run when the stop cannot be stored', async () => {
    const { select, publishers, db } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    db.scheduledTaskLease.upsert.mockRejectedValue(new Error('no database'));
    publishers.observe('publisher', 'FLOOD_WAIT_45: refused');
    await expect(select()).rejects.toThrow('until the next nightly sync');
  });

  it('does not probe the account on the next channel after a rate-limited access check', async () => {
    const { select, probed } = fixture([
      {
        id: 'publisher',
        publishing: true,
        unreachable: 'A wait of 900 seconds is required',
      },
    ]);
    await expect(select()).rejects.toThrow('No connected Telegram account');
    await expect(select()).rejects.toThrow('until the next nightly sync');
    expect(probed()).toEqual(['publisher']);
  });

  it('checks for publications again on every channel', async () => {
    const upcoming = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ id: 'post' });
    const { select } = fixture(
      [{ id: 'publisher', publishing: true }],
      [],
      upcoming,
    );
    await expect(select()).resolves.toMatchObject({ id: 'publisher' });
    await expect(select()).rejects.toThrow('a publication is due soon');
  });

  it.each([
    new Error('A wait of 45 seconds is required'),
    'FLOOD_WAIT_45: a page could not be read.',
    new Error('Telegram channel history sync timed out after 60000ms'),
  ])('stops the account for the night after %s', async (signal) => {
    const { select, publishers } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    publishers.observe('publisher', 'An unrelated warning');
    await expect(select()).resolves.toMatchObject({ id: 'publisher' });
    publishers.observe('publisher', signal);
    await expect(select()).rejects.toThrow('until the next nightly sync');
  });
});
