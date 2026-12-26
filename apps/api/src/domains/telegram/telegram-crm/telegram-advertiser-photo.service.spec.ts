import { BadRequestException } from '@nestjs/common';
import {
  advertiserPhotoUrl,
  TelegramAdvertiserPhotoService,
} from './telegram-advertiser-photo.service';

const WEBP = 'data:image/webp;base64,AAAA';
const now = new Date('2026-12-24T12:00:00.000Z');

function setup(input: {
  rows?: Array<Record<string, unknown>>;
  peers?: Array<{ username: string; photoUrl: string }>;
  account?: { id: string } | null;
  resolve?: jest.Mock;
}) {
  const prisma = {
    telegramAdvertiser: {
      findMany: jest.fn().mockResolvedValue(input.rows ?? []),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    telegramCrmPeer: {
      findMany: jest.fn().mockResolvedValue(input.peers ?? []),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    telegramUserAccountIntegration: {
      findFirst: jest.fn().mockResolvedValue(input.account ?? null),
    },
  };
  const resolve = input.resolve ?? jest.fn();
  const runtime = {
    withAccountHandle: jest.fn(
      (_w: string, _a: string, _p: string, run: (handle: unknown) => unknown) =>
        run({ resolvePrivatePeerReference: resolve }),
    ),
  };
  const service = new TelegramAdvertiserPhotoService(
    prisma as never,
    runtime as never,
  );
  return { prisma, resolve, runtime, service };
}

const row = (extra: Record<string, unknown> = {}) => ({
  id: 'client-1',
  telegramUsername: 'dima',
  telegramPhotoCheckedAt: null,
  crmPeers: [],
  ...extra,
});
type Query = Array<
  Array<{ where: unknown; data: { telegramPhotoUrl?: string } }>
>;
const calls = (mock: jest.Mock) => mock.mock.calls as Query;
const saved = (prisma: ReturnType<typeof setup>['prisma']) =>
  calls(prisma.telegramAdvertiser.updateMany)
    .map(([call]) => call.data.telegramPhotoUrl)
    .filter(Boolean);

describe('advertiserPhotoUrl', () => {
  it('prefers the linked CRM peer photo and falls back to the stored one', () => {
    expect(
      advertiserPhotoUrl({
        crmPeers: [
          { photoUrl: null },
          { photoUrl: 'data:image/webp;base64,peer' },
        ],
        telegramPhotoUrl: 'own',
      }),
    ).toBe('data:image/webp;base64,peer');
    expect(
      advertiserPhotoUrl({
        crmPeers: [{ photoUrl: null }],
        telegramPhotoUrl: 'own',
      }),
    ).toBe('own');
    expect(advertiserPhotoUrl({ crmPeers: [] })).toBeNull();
  });
});

describe('TelegramAdvertiserPhotoService', () => {
  it('copies the photo of a CRM peer with the same username, ignoring case and "@", without Telegram', async () => {
    const { prisma, runtime, service } = setup({
      rows: [row({ telegramUsername: '@Dima' })],
      peers: [{ username: 'DIMA', photoUrl: WEBP }],
    });
    await service.fill('workspace-1', ['client-1'], now);
    expect(calls(prisma.telegramAdvertiser.findMany)[0][0].where).toMatchObject(
      {
        workspaceId: 'workspace-1',
        avatarIconId: null,
        telegramPhotoUrl: null,
      },
    );
    expect(calls(prisma.telegramCrmPeer.findMany)[0][0].where).toMatchObject({
      workspaceId: 'workspace-1',
      OR: [{ username: { equals: 'dima', mode: 'insensitive' } }],
    });
    expect(saved(prisma)).toEqual([WEBP]);
    expect(
      prisma.telegramUserAccountIntegration.findFirst,
    ).not.toHaveBeenCalled();
    expect(runtime.withAccountHandle).not.toHaveBeenCalled();
  });

  it('treats a public userpic address as no photo: loads the real one and puts it on the linked peer', async () => {
    const url = 'https://t.me/i/userpic/320/dima.jpg';
    expect(
      advertiserPhotoUrl({
        crmPeers: [{ photoUrl: url }],
        telegramPhotoUrl: WEBP,
      }),
    ).toBe(WEBP);
    expect(advertiserPhotoUrl({ crmPeers: [{ photoUrl: url }] })).toBe(url);
    const resolve = jest
      .fn()
      .mockResolvedValue({ telegramUserId: '7', photoUrl: WEBP });
    const { prisma, service } = setup({
      rows: [row({ crmPeers: [{ telegramUserId: '7', photoUrl: url }] })],
      account: { id: 'account-1' },
      resolve,
    });
    service.request('workspace-1', [
      { id: 'client-1', telegramUsername: 'dima', photoUrl: url },
    ]);
    await new Promise((done) => setImmediate(done));
    await new Promise((done) => setImmediate(done));
    expect(saved(prisma)).toEqual([WEBP]);
    expect(prisma.telegramCrmPeer.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', telegramUserId: '7' },
      data: { photoUrl: WEBP },
    });
  });

  it('does not take a same-username peer when the client already has a Telegram id', async () => {
    const { prisma, service } = setup({
      rows: [row({ crmPeers: [{ telegramUserId: '7', photoUrl: null }] })],
      peers: [{ username: 'dima', photoUrl: WEBP }],
    });
    await service.fill('workspace-1', ['client-1'], now);
    expect(prisma.telegramCrmPeer.findMany).not.toHaveBeenCalled();
    expect(saved(prisma)).toEqual([]);
  });

  it('loads a missing photo from Telegram once through a CRM account that does not publish first', async () => {
    const resolve = jest
      .fn()
      .mockResolvedValue({ telegramUserId: '7', photoUrl: WEBP });
    const { prisma, runtime, service } = setup({
      rows: [row()],
      account: { id: 'account-1' },
      resolve,
    });
    await service.fill('workspace-1', ['client-1'], now);
    expect(
      calls(prisma.telegramUserAccountIntegration.findFirst)[0][0],
    ).toMatchObject({
      where: {
        workspaceId: 'workspace-1',
        crmSyncEnabled: true,
        isActive: true,
      },
      orderBy: [{ mtprotoPublishingEnabled: 'asc' }, { id: 'asc' }],
    });
    expect(runtime.withAccountHandle).toHaveBeenCalledWith(
      'workspace-1',
      'account-1',
      'sync',
      expect.any(Function),
    );
    expect(resolve).toHaveBeenCalledWith('dima', { requirePhoto: true });
    expect(calls(prisma.telegramAdvertiser.updateMany)[0][0]).toMatchObject({
      where: { id: 'client-1', workspaceId: 'workspace-1' },
      data: { telegramPhotoCheckedAt: now },
    });
    expect(saved(prisma)).toEqual([WEBP]);
  });

  it('keeps the letter and waits a week when Telegram has no photo, the user is unknown or the id differs', async () => {
    const cases = [
      {
        resolve: jest.fn().mockResolvedValue({
          telegramUserId: '7',
          photoUrl: 'https://t.me/i/userpic/320/dima.jpg',
        }),
      },
      {
        resolve: jest
          .fn()
          .mockRejectedValue(
            new BadRequestException('Telegram peer is not a private user'),
          ),
      },
      {
        resolve: jest
          .fn()
          .mockRejectedValue(new Error('No user has "dima" as username')),
      },
      {
        resolve: jest
          .fn()
          .mockResolvedValue({ telegramUserId: '8', photoUrl: WEBP }),
        peers: [{ telegramUserId: '7', photoUrl: null }],
      },
    ];
    for (const item of cases) {
      const { prisma, service } = setup({
        rows: [row({ crmPeers: item.peers ?? [] })],
        account: { id: 'account-1' },
        resolve: item.resolve,
      });
      await service.fill('workspace-1', ['client-1'], now);
      expect(saved(prisma)).toEqual([]);
      expect(prisma.telegramAdvertiser.updateMany).toHaveBeenCalledTimes(1);
    }
  });

  it('does not ask Telegram again within a week of the last attempt', async () => {
    const { prisma, service } = setup({
      rows: [
        row({ telegramPhotoCheckedAt: new Date('2026-12-20T12:00:00.000Z') }),
      ],
      account: { id: 'account-1' },
    });
    await service.fill('workspace-1', ['client-1'], now);
    expect(
      prisma.telegramUserAccountIntegration.findFirst,
    ).not.toHaveBeenCalled();
    expect(prisma.telegramAdvertiser.updateMany).not.toHaveBeenCalled();
  });

  it('asks Telegram for at most three clients per pass and not again within two minutes', async () => {
    const resolve = jest
      .fn()
      .mockResolvedValue({ telegramUserId: '7', photoUrl: null });
    const rows = [1, 2, 3, 4, 5].map((n) =>
      row({ id: `client-${n}`, telegramUsername: `nick${n}` }),
    );
    const { service } = setup({ rows, account: { id: 'account-1' }, resolve });
    await service.fill(
      'workspace-1',
      rows.map(({ id }) => id),
      now,
    );
    expect(resolve).toHaveBeenCalledTimes(3);
    await service.fill(
      'workspace-1',
      rows.map(({ id }) => id),
      new Date(now.getTime() + 60_000),
    );
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  it('gives the attempt back and pauses the workspace after a Telegram failure such as a flood wait', async () => {
    const resolve = jest.fn().mockRejectedValue(new Error('FLOOD_WAIT_300'));
    const rows = [row(), row({ id: 'client-2', telegramUsername: 'nick2' })];
    const { prisma, service } = setup({
      rows,
      account: { id: 'account-1' },
      resolve,
    });
    await service.fill('workspace-1', ['client-1', 'client-2'], now);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(calls(prisma.telegramAdvertiser.updateMany)[1][0].data).toEqual({
      telegramPhotoCheckedAt: null,
    });
    await service.fill(
      'workspace-1',
      ['client-1', 'client-2'],
      new Date(now.getTime() + 30 * 60_000),
    );
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('retries a changed username and copies its CRM peer photo immediately', async () => {
    const { prisma, service } = setup({ rows: [] });
    prisma.telegramAdvertiser.findMany
      .mockResolvedValueOnce([row({ telegramUsername: 'missing-user' })])
      .mockResolvedValueOnce([
        row({ telegramUsername: 'crm-peer-with-photo' }),
      ]);
    prisma.telegramCrmPeer.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { username: 'crm-peer-with-photo', photoUrl: WEBP },
      ]);
    const shown = (telegramUsername: string) => [
      { id: 'client-1', telegramUsername },
    ];

    service.request('workspace-1', shown('missing-user'));
    await new Promise((done) => setImmediate(done));
    service.request('workspace-1', shown('crm-peer-with-photo'));
    await new Promise((done) => setImmediate(done));

    expect(prisma.telegramAdvertiser.findMany).toHaveBeenCalledTimes(2);
    expect(saved(prisma)).toEqual([WEBP]);
  });

  it('starts work only for shown clients with a username and neither a photo nor a manual picture, once', async () => {
    const { prisma, service } = setup({ rows: [] });
    service.request('workspace-1', [
      { id: 'photo', telegramUsername: 'a', photoUrl: WEBP },
      {
        id: 'manual',
        telegramUsername: 'b',
        avatarPresentation: { type: 'image' },
      },
      { id: 'no-nick', telegramUsername: ' ' },
      { id: null, telegramUsername: 'c' },
    ]);
    expect(prisma.telegramAdvertiser.findMany).not.toHaveBeenCalled();
    service.request('workspace-1', [
      { id: 'client-1', telegramUsername: 'dima' },
    ]);
    await new Promise((done) => setImmediate(done));
    service.request('workspace-1', [
      { id: 'client-1', telegramUsername: 'dima' },
    ]);
    await new Promise((done) => setImmediate(done));
    expect(prisma.telegramAdvertiser.findMany).toHaveBeenCalledTimes(1);
    const [[query]] = prisma.telegramAdvertiser.findMany.mock.calls as Array<
      Array<{ where: { id: unknown } }>
    >;
    expect(query.where.id).toEqual({ in: ['client-1'] });
  });

  it('writes a looked-up photo only while the client still has that username', async () => {
    const resolve = jest
      .fn()
      .mockResolvedValue({ telegramUserId: '7', photoUrl: WEBP });
    const { prisma, service } = setup({
      rows: [row({ crmPeers: [{ telegramUserId: '7', photoUrl: null }] })],
      account: { id: 'account-1' },
      resolve,
    });
    // The username changed while Telegram was answering: nothing matches.
    prisma.telegramAdvertiser.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await service.fill('workspace-1', ['client-1'], now);
    for (const [call] of calls(prisma.telegramAdvertiser.updateMany))
      expect(call.where).toMatchObject({ telegramUsername: 'dima' });
    expect(prisma.telegramCrmPeer.updateMany).not.toHaveBeenCalled();
  });
});
