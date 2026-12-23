import { richPhotoCaptionRepair } from './managed-post-rich-photo-caption';

const emoji = '![📣](tg://emoji?id=123)';
const setup = (text: string, hasButtons = false) => {
  const restore = jest.fn(async (params: { onEdited(): Promise<unknown> }) => {
    await params.onEdited();
  });
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const count = jest.fn().mockResolvedValue(1);
  const run = richPhotoCaptionRepair({
    prisma: { telegramManagedPost: { updateMany, count } } as never,
    repair: { restoreCustomEmojiAfterBotDelivery: restore } as never,
    postId: 'post',
    text,
    captionHtml: '<b>caption</b>',
    photoUrl: 'https://cdn.example.test/photo.jpg',
    hasButtons,
    target: {
      workspaceId: 'w',
      channelId: 'c',
      channel: { username: null, telegramChatId: '-1001' },
      sources: [],
      messageIds: ['7'],
    },
  });
  return { run, restore, updateMany, count };
};

describe('richPhotoCaptionRepair', () => {
  it('turns a long Rich photo post into a premium photo caption', async () => {
    const { run, restore, updateMany } = setup(`Text\n\n${emoji}`);
    await run!();
    expect(restore).toHaveBeenCalledWith(
      expect.objectContaining({
        messageIds: ['7'],
        imageCount: 1,
        replacementPhotoUrl: 'https://cdn.example.test/photo.jpg',
        captionHtml: '<b>caption</b>',
      }),
    );
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ publishMode: 'MEDIA_WITH_CAPTION' }),
      }),
    );
  });

  it('keeps the recorded mode when the Premium edit fails', async () => {
    const { run, restore, updateMany } = setup(emoji);
    restore.mockRejectedValue(new Error('no premium'));
    await expect(run!()).rejects.toThrow('no premium');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('does not overwrite a post edited since delivery', async () => {
    const { run, restore, count } = setup(emoji);
    count.mockResolvedValue(0);
    await run!();
    expect(restore).not.toHaveBeenCalled();
  });

  it('leaves buttons, rich layouts and plain posts as Rich Messages', () => {
    expect(setup(emoji, true).run).toBeUndefined();
    expect(setup(`# Title\n${emoji}`).run).toBeUndefined();
    expect(setup('no emoji').run).toBeUndefined();
  });
});
