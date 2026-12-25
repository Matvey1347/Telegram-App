import { TelegramChannelDataType } from '@prisma/client';
import { TelegramSourceAccessService } from '../../../telegram/shared/imports/telegram-source-access.service';
import { carefulTelegramReader } from '../../../telegram/shared/mtproto/telegram-careful-reader';
import { publishingDb } from './__fixtures__/publishing-invite-readers.fixture';
import {
  NIGHTLY_REQUEST_LIMIT,
  PublishingInviteReaders,
  REQUEST_PAUSE_MS,
} from './publishing-invite-readers';
import { TelegramChannelAccessService } from './telegram-channel-access.service';

type Actor = {
  id: string;
  publishing: boolean;
  owner?: boolean;
  invites?: boolean;
  unreachable?: string;
};

const NOW = Date.parse('2026-12-26T00:00:00Z');
const NEXT_NIGHT = Date.parse('2026-12-26T20:00:00Z');

/** `recorded` accounts have a stored source row; `discoverable` ones only exist in the workspace. */
function fixture(
  recorded: Actor[],
  discoverable: Actor[] = [],
  upcoming = jest.fn().mockResolvedValue(null),
) {
  const db = publishingDb(upcoming);
  const nightly = (now = NOW) =>
    new PublishingInviteReaders(db as never, () => now);
  // Another process sees the same rows and remembers nothing.
  const restarted = (now = NOW) =>
    new PublishingInviteReaders({ ...db } as never, () => now);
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
    restarted,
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

  it('turns to the administrator whose connection is live', async () => {
    const unreachable = 'No live Telegram connection to join';
    const { select } = fixture([
      { id: 'owner', publishing: true, owner: true, unreachable },
      { id: 'other', publishing: true, unreachable },
      { id: 'publisher', publishing: true },
    ]);
    await expect(select()).resolves.toMatchObject({ id: 'publisher' });
  });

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

  it('keeps the stop after a restart and lifts it on the next night', async () => {
    const { select, publishers, restarted } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    await publishers.observe(
      'publisher',
      new Error('A wait of 3 seconds is required'),
    );
    await expect(select(restarted())).rejects.toThrow('until the next night');
    await expect(select(restarted(NEXT_NIGHT))).resolves.toMatchObject({
      id: 'publisher',
    });
  });

  it('stays stopped for as long as Telegram asked', async () => {
    const { select, publishers, restarted } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    await publishers.observe('publisher', 'FLOOD_WAIT_172800: refused');
    await expect(select(restarted(NEXT_NIGHT))).rejects.toThrow(
      'until the next night',
    );
  });

  it('closes the account for another running sync before the stop is written', async () => {
    const { publishers, nightly, db } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    const other = nightly();
    await expect(publishers.blockedBy('publisher')).resolves.toBeNull();
    await expect(other.blockedBy('same-elsewhere')).resolves.toBeNull();
    const { carefulRead } = other.readOptions({ id: 'same-elsewhere' });
    let write!: () => void;
    db.scheduledTaskLease.upsert.mockReturnValue(
      new Promise((resolve) => (write = () => resolve(new Map()))),
    );
    const stopped = jest.fn();
    const stopping = publishers
      .observe('publisher', 'FLOOD_WAIT_3: refused')
      .then(stopped);
    await Promise.resolve();
    expect(carefulRead!.stoppedBy()).toBeInstanceOf(Error);
    expect(stopped).not.toHaveBeenCalled();
    write();
    await stopping;
    await expect(other.blockedBy('same-elsewhere')).resolves.toContain(
      'until the next night',
    );
  });

  /** A read in progress: its own process, one connection stand-in. */
  async function reading(readers: PublishingInviteReaders, invoke: jest.Mock) {
    await expect(readers.blockedBy('publisher')).resolves.toBeNull();
    const { carefulRead } = readers.readOptions({ id: 'publisher' });
    return carefulTelegramReader({ invoke } as never, carefulRead!);
  }

  it('sends no further request after another process was rate limited', async () => {
    const { publishers, restarted } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    const limited = jest
      .fn()
      .mockRejectedValue(new Error('A wait of 45 seconds is required'));
    const sent = jest.fn().mockResolvedValue({});
    const first = await reading(publishers, limited);
    const other = restarted();
    const second = await reading(other, sent);
    await second.invoke({} as never);
    await expect(first.invoke({} as never)).rejects.toThrow('A wait of 45');
    await expect(second.invoke({} as never)).rejects.toThrow('stopped');
    expect(sent).toHaveBeenCalledTimes(1);
    await expect(other.blockedBy('publisher')).resolves.toContain(
      'until the next night',
    );
  });

  it('sends nothing and closes the account for the run when the stop cannot be read', async () => {
    const { publishers, nightly, db } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    const sent = jest.fn().mockResolvedValue({});
    const reader = await reading(publishers, sent);
    db.scheduledTaskLease.findUnique.mockRejectedValueOnce(
      new Error('no database'),
    );
    await expect(reader.invoke({} as never)).rejects.toThrow('unknown');
    await expect(reader.invoke({} as never)).rejects.toThrow('unknown');
    expect(sent).not.toHaveBeenCalled();
    await expect(publishers.blockedBy('publisher')).resolves.toContain(
      'did not answer',
    );
    await expect(nightly().blockedBy('publisher')).resolves.toBeNull();
  });

  it('stays closed while the stop cannot be stored and stores it later', async () => {
    const { select, publishers, nightly, restarted, db } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    const { upsert } = db.scheduledTaskLease;
    upsert
      .mockRejectedValueOnce(new Error('no database'))
      .mockRejectedValueOnce(new Error('no database'));
    await publishers.observe('publisher', 'FLOOD_WAIT_45: refused');
    await expect(select()).rejects.toThrow('until the next night');
    await expect(select(nightly())).rejects.toThrow('until the next night');
    expect(upsert).toHaveBeenCalledTimes(3);
    await expect(select(restarted())).rejects.toThrow('until the next night');
  });

  it.each([
    ['the day', '2026-12-26T06:56:00Z', false],
    ['the early evening', '2026-12-26T19:59:00Z', false],
    ['the late evening', '2026-12-26T20:00:00Z', true],
    ['the early morning', '2026-12-26T04:59:00Z', true],
  ])('reads at night only: %s', async (_name, time, allowed) => {
    const { nightly } = fixture([{ id: 'publisher', publishing: true }]);
    const reason = await nightly(Date.parse(time)).blockedBy('publisher');
    expect(reason === null).toBe(allowed);
  });

  it('ends a read that runs into the morning', async () => {
    const { db } = fixture([{ id: 'publisher', publishing: true }]);
    let now = Date.parse('2026-12-26T04:59:00Z');
    const readers = new PublishingInviteReaders(db as never, () => now);
    await expect(readers.blockedBy('publisher')).resolves.toBeNull();
    const { carefulRead } = readers.readOptions({ id: 'publisher' });
    expect(carefulRead!.stoppedBy()).toBeNull();
    now += 60_000;
    expect(carefulRead!.stoppedBy()).toBeInstanceOf(Error);
  });

  it('stops the same Telegram account in every workspace', async () => {
    const { publishers, nightly } = fixture([
      { id: 'publisher', publishing: true },
    ]);
    await publishers.observe('publisher', 'FLOOD_WAIT_45: refused');
    await expect(nightly().blockedBy('same-elsewhere')).resolves.toContain(
      'until the next night',
    );
    await expect(nightly().blockedBy('other')).resolves.toBeNull();
  });

  it('keeps the nightly request limit across runs and workspaces', async () => {
    const { nightly } = fixture([{ id: 'publisher', publishing: true }]);
    let sent = 0;
    // Every run is a restart that remembers nothing itself.
    for (let run = 0; run < 20; run += 1) {
      const id = run % 2 ? 'publisher' : 'same-elsewhere';
      const readers = nightly();
      if (await readers.blockedBy(id)) break;
      const { carefulRead } = readers.readOptions({ id });
      while (!carefulRead!.stoppedBy()) {
        carefulRead!.spend();
        sent += 1;
      }
    }
    expect(sent).toBe(NIGHTLY_REQUEST_LIMIT);
    await expect(nightly().blockedBy('publisher')).resolves.toContain('limit');
    await expect(nightly().blockedBy('other')).resolves.toBeNull();
    await expect(
      nightly(NEXT_NIGHT).blockedBy('publisher'),
    ).resolves.toBeNull();
  });

  it('gives a long run more requests before each read', async () => {
    const { publishers } = fixture([{ id: 'publisher', publishing: true }]);
    const { carefulRead } = publishers.readOptions({ id: 'publisher' });
    // Nothing may be sent before the first permission.
    expect(carefulRead!.stoppedBy()).toBeInstanceOf(Error);
    for (let read = 0; read < 5; read += 1) {
      await expect(publishers.blockedBy('publisher')).resolves.toBeNull();
      for (let sent = 0; sent < 100; sent += 1) {
        expect(carefulRead!.stoppedBy()).toBeNull();
        carefulRead!.spend();
      }
    }
  });

  it('spaces the requests of one account', async () => {
    jest.useFakeTimers({ now: NOW });
    try {
      const { db } = fixture([{ id: 'publisher', publishing: true }]);
      // Two syncs at once: the same Telegram account in two workspaces.
      const [own, elsewhere] = await Promise.all(
        ['publisher', 'same-elsewhere'].map(async (id) => {
          const readers = new PublishingInviteReaders(db as never);
          await readers.blockedBy(id);
          return readers.readOptions({ id }).carefulRead!;
        }),
      );
      await own.pause();
      const done = jest.fn();
      void elsewhere.pause().then(done);
      await jest.advanceTimersByTimeAsync(REQUEST_PAUSE_MS - 1);
      expect(done).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(done).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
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
    await expect(select()).rejects.toThrow('until the next night');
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
    await publishers.observe('publisher', 'An unrelated warning');
    await expect(select()).resolves.toMatchObject({ id: 'publisher' });
    await publishers.observe('publisher', signal);
    await expect(select()).rejects.toThrow('until the next night');
  });
});
