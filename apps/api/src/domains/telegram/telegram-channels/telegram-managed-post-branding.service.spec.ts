import { Logger } from '@nestjs/common';
import { managedPostDeliveryContext } from './telegram-managed-post-delivery-context';
import { TelegramManagedPostBrandingService } from './telegram-managed-post-branding.service';

const link = 'https://t.me/+Main1';
const ending = `📣  [Ментор](${link})`;
const external = 'https://i.pinimg.com/736x/photo.jpg';
const prepared =
  'https://s3.example.com/bucket/telegram/post-images/aa/bb/photo.jpg';
const uploaded =
  'https://s3.example.com/bucket/telegram/post-uploads/aa/bb/photo.jpg';
const input = {
  workspaceId: 'workspace-1',
  channelId: 'channel-1',
  postId: 'post-1',
  actorUserId: 'user-1',
};

function setup(options: {
  post?: Record<string, unknown> | null;
  config?: Record<string, unknown> | null;
  render?: jest.Mock;
}) {
  const url = (options.post?.url as string) ?? external;
  const post =
    options.post === null
      ? null
      : {
          id: 'post-1',
          telegramChannelId: 'channel-1',
          text: 'Старий текст',
          imageUrls: [url],
          mediaItems: [{ kind: 'PHOTO', url }],
          updatedAt: new Date('2026-12-28T10:00:00Z'),
          ...options.post,
        };
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findFirst = jest.fn().mockResolvedValue(post);
  const prisma = {
    telegramManagedPost: { findFirst, updateMany },
    telegramAiPostingSettings: {
      findFirst: jest.fn().mockResolvedValue(
        options.config === null
          ? null
          : {
              configuration: {
                ending: '',
                useChannelAvatarInMedia: true,
                channelAvatarWatermarkGlass: false,
                channelAvatarWatermarkLook: 'light',
                ...options.config,
              },
            },
      ),
    },
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({
        title: 'Ментор',
        username: null,
        description: null,
        inviteLink: null,
        photoUrl: 'data:image/png;base64,AAAA',
        defaultInviteLink: { url: link, isRevoked: false },
        publicInviteLink: null,
        presentationIcon: null,
      }),
    },
    telegramInviteLink: {
      findMany: jest.fn().mockResolvedValue([{ url: link }]),
    },
  };
  const renderBotWatermark =
    options.render ?? jest.fn().mockResolvedValue(prepared);
  const createManagedPostRevision = jest.fn();
  const service = new TelegramManagedPostBrandingService(
    prisma as never,
    { renderBotWatermark } as never,
    { createManagedPostRevision } as never,
  );
  return {
    service,
    findFirst,
    updateMany,
    renderBotWatermark,
    createManagedPostRevision,
  };
}

describe('TelegramManagedPostBrandingService', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'warn').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('gives an old post the channel ending and watermark (R240)', async () => {
    const {
      service,
      updateMany,
      renderBotWatermark,
      createManagedPostRevision,
    } = setup({ post: { text: `Старий текст\n\n${link}` } });

    const updatedAt = await service.apply(input);

    expect(updatedAt).toBeInstanceOf(Date);
    expect(renderBotWatermark).toHaveBeenCalledWith(
      external,
      'data:image/png;base64,AAAA',
      { size: 12, opacity: 100, x: 100, y: 100, glass: false, look: 'light' },
    );
    expect(createManagedPostRevision).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'post-1',
        updatedAt: new Date('2026-12-28T10:00:00Z'),
      }),
      data: {
        text: `Старий текст\n\n${ending}`,
        mediaItems: [{ kind: 'PHOTO', url: prepared, mimeType: 'image/jpeg' }],
        imageUrls: [prepared],
        updatedAt,
      },
    });
  });

  it('watermarks a photo a person uploaded', async () => {
    const { service, renderBotWatermark } = setup({
      post: { text: ending, url: uploaded },
    });
    await service.apply(input);
    expect(renderBotWatermark).toHaveBeenCalledTimes(1);
  });

  it('writes nothing for a post that already has both', async () => {
    const {
      service,
      updateMany,
      renderBotWatermark,
      createManagedPostRevision,
    } = setup({ post: { text: `Текст\n\n${ending}`, url: prepared } });
    await expect(service.apply(input)).resolves.toBeUndefined();
    expect(renderBotWatermark).not.toHaveBeenCalled();
    expect(createManagedPostRevision).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('respects a channel that keeps its photos clean', async () => {
    const { service, updateMany, renderBotWatermark } = setup({
      config: { useChannelAvatarInMedia: false },
    });
    await service.apply(input);
    expect(renderBotWatermark).not.toHaveBeenCalled();
    expect(updateMany.mock.calls[0][0].data).not.toHaveProperty('imageUrls');
  });

  it('still adds the ending when the watermark fails', async () => {
    const { service, updateMany } = setup({
      render: jest.fn().mockRejectedValue(new Error('storage is down')),
    });
    await service.apply(input);
    expect(updateMany.mock.calls[0][0].data).toEqual({
      text: `Старий текст\n\n${ending}`,
      updatedAt: expect.any(Date),
    });
  });

  it('does not hold a publication for a hanging watermark', async () => {
    jest.useFakeTimers();
    try {
      const { service, updateMany } = setup({
        render: jest.fn(() => new Promise(() => undefined)),
      });
      const applied = service.apply(input);
      await jest.advanceTimersByTimeAsync(10_000);
      await applied;
      expect(updateMany).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('never stops a publication when the database fails', async () => {
    const { service, findFirst } = setup({});
    findFirst.mockRejectedValue(new Error('connection lost'));
    await expect(service.apply(input)).resolves.toBeUndefined();
  });

  it('selects only organic, unsent posts: ads, VP and batches are out', async () => {
    const { service, findFirst, updateMany } = setup({ post: null });
    await service.apply(input);
    expect(findFirst.mock.calls[0][0].where).toMatchObject({
      origin: 'SYSTEM',
      status: { in: ['DRAFT', 'FAILED'] },
      adSalePlacements: { none: {} },
      mutualPromotionDelivery: { is: null },
      postBatchDelivery: { is: null },
      botAdLink: { is: null },
      telegramMessageIds: { isEmpty: true },
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('leaves a draft that changed after its review to the publisher', async () => {
    const { service, updateMany } = setup({});
    await service.apply({
      ...input,
      reviewedUpdatedAt: new Date('2026-12-28T09:00:00Z'),
    });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('never runs inside a due delivery', async () => {
    const { service, findFirst } = setup({});
    await managedPostDeliveryContext.run(
      { postId: 'post-1', owner: 'x', signal: new AbortController().signal },
      () => service.apply(input),
    );
    expect(findFirst).not.toHaveBeenCalled();
  });
});
