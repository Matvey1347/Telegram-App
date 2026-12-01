import { TelegramChannelAccessService } from './telegram-channel-access.service';

describe('recovery reader selection', () => {
  it('uses the priority publisher even when an obsolete administrator is listed first', async () => {
    const sources = {
      sourcesForChannel: jest.fn().mockResolvedValue([
        {
          sourceId: 'obsolete',
          sourceType: 'MTPROTO',
          permissions: { canPostMessages: true, canDeleteMessages: true },
          mtprotoPublishingEnabled: true,
          isPriorityPublisher: false,
        },
        {
          sourceId: 'priority',
          sourceType: 'MTPROTO',
          permissions: { canPostMessages: true, canDeleteMessages: true },
          mtprotoPublishingEnabled: true,
          isPriorityPublisher: true,
        },
      ]),
    };
    const service = new TelegramChannelAccessService(
      {} as never,
      {} as never,
      {} as never,
      sources as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(service.recoveryPublisherIds('workspace', 'channel'))
      .resolves.toEqual(['priority', 'obsolete']);
  });

  it('excludes a priority administrator without permission to replace a schedule', async () => {
    const sources = {
      sourcesForChannel: jest.fn().mockResolvedValue([
        {
          sourceId: 'priority',
          sourceType: 'MTPROTO',
          permissions: { canPostMessages: true, canDeleteMessages: false },
          mtprotoPublishingEnabled: true,
          isPriorityPublisher: true,
        },
      ]),
    };
    const service = new TelegramChannelAccessService(
      {} as never,
      {} as never,
      {} as never,
      sources as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(service.recoveryPublisherIds('workspace', 'channel')).resolves.toEqual([]);
  });
});
