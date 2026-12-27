import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import { TelegramAdvertiserChannelsController } from './telegram-advertiser-channels.controller';

jest.mock('./telegram-advertiser-channel-access', () => ({
  readChannelAccess: jest.fn().mockResolvedValue(new Map()),
}));

it('saves the client channel price within its workspace without rounding the decimal', async () => {
  const row = {
    id: 'channel',
    advertiserId: 'client',
    title: 'Client channel',
    photoUrl: null,
    telegramChannelId: null,
    telegramChatId: null,
    archivedAt: null,
    links: [],
    leadUnitPrice: { toFixed: () => '12.34' },
    leadCurrency: 'UAH',
  };
  const db = {
    telegramAdvertiser: {
      findFirst: jest.fn().mockResolvedValue({ id: 'client' }),
    },
    telegramAdvertiserChannel: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(row),
    },
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace'),
  };
  const service = new TelegramAdvertiserChannelsService(
    db as never,
    workspace as never,
    {} as never,
  );
  const saved = await service.setLeadPrice(
    'user',
    'client',
    'channel',
    '12.34',
    'UAH',
  );
  expect(saved).toMatchObject({ leadUnitPrice: '12.34', leadCurrency: 'UAH' });
  const calls = db.telegramAdvertiserChannel.updateMany.mock
    .calls as unknown as Array<[{ where: Record<string, unknown> }]>;
  const request = calls[0][0];
  expect(request.where).toMatchObject({
    workspaceId: 'workspace',
    advertiserId: 'client',
    id: 'channel',
  });
});

it.each(['0', '-1', '0.125', '0.000000001', 'nan'])(
  'rejects invalid lead price %s',
  async (price) => {
    const service = new TelegramAdvertiserChannelsService(
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.setLeadPrice('user', 'client', 'channel', price, 'UAH'),
    ).rejects.toThrow('Enter a positive price and currency');
  },
);

it('requires contact edit permission before changing its channel price', async () => {
  const authorization = {
    requireEditContact: jest.fn().mockRejectedValue(new Error('forbidden')),
  };
  const channels = { setLeadPrice: jest.fn() };
  const controller = new TelegramAdvertiserChannelsController(
    channels as never,
    {} as never,
    authorization as never,
  );
  await expect(
    controller.setLeadPrice({ sub: 'user' } as never, 'client', 'channel', {
      price: '1',
      currency: 'UAH',
    }),
  ).rejects.toThrow('forbidden');
  expect(channels.setLeadPrice).not.toHaveBeenCalled();
});

it('cannot change a channel outside the current workspace or client', async () => {
  const db = {
    telegramAdvertiser: {
      findFirst: jest.fn().mockResolvedValue({ id: 'client' }),
    },
    telegramAdvertiserChannel: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const service = new TelegramAdvertiserChannelsService(
    db as never,
    { resolveWorkspaceIdForUser: () => 'workspace' } as never,
    {} as never,
  );
  await expect(
    service.setLeadPrice('user', 'client', 'foreign', '1', 'UAH'),
  ).rejects.toThrow('Channel not found');
  const calls = db.telegramAdvertiserChannel.updateMany.mock
    .calls as unknown as Array<[{ where: Record<string, unknown> }]>;
  const request = calls[0][0];
  expect(request.where).toMatchObject({
    workspaceId: 'workspace',
    advertiserId: 'client',
    id: 'foreign',
  });
});
