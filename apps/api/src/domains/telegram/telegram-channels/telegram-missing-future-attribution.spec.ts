import { assertOtherMessagesOwned } from './telegram-missing-future-attribution';

it.each(['hasMedia', 'groupedId'])(
  'does not attribute a publication whose %s is missing',
  async (missing) => {
    const owner = {
      id: 'other',
      origin: 'SYSTEM',
      remoteImportKey: null,
      jsonImportKey: null,
      status: 'PUBLISHED',
      telegramIdVerificationStatus: 'VERIFIED',
      text: 'Different',
      imageUrls: [],
      mediaItems: [],
      telegramMessageIds: ['201'],
    };
    const tx = {
      telegramManagedPostSendOperation: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramManagedPost: { findMany: jest.fn().mockResolvedValue([owner]) },
    };
    const message: Record<string, unknown> = {
      id: '201',
      text: 'Different',
      hasMedia: false,
      groupedId: null,
    };
    delete message[missing];
    await expect(
      assertOtherMessagesOwned(
        tx as never,
        {
          id: 'post',
          workspaceId: 'ws',
          telegramChannelId: 'channel',
          sourceId: 'sender',
        },
        {
          queuedIds: [],
          publishedIds: ['201'],
          publishedMessages: [message as never],
        },
      ),
    ).rejects.toThrow(
      'Other Telegram messages could not be attributed safely.',
    );
  },
);
