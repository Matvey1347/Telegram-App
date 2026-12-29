import { TelegramManagedPostPresentationService } from '../telegram-channels/telegram-managed-post-presentation.service';
import { TelegramSystemBotHandlerService } from './telegram-system-bot-handler.service';
import { TelegramSystemBotPromoFlowService } from './telegram-system-bot-promo-flow.service';

describe('promo creation through System Bot updates', () => {
  it('routes post callbacks to the post workflow even when promo creation is enabled', async () => {
    const api = {
      answerCallbackQuery: jest.fn(),
      sendChatAction: jest.fn().mockResolvedValue(undefined),
    };
    const post = {
      isCallback: (value: string) => value.startsWith('sbp:'),
      callback: jest.fn(),
    };
    const promo = new TelegramSystemBotPromoFlowService(
      { token: 'test' } as any,
      api as any,
      {} as any,
      {} as any,
      {} as any,
      new TelegramManagedPostPresentationService({} as never),
    );
    const handler = new TelegramSystemBotHandlerService(
      { token: 'test' } as any,
      api as any,
      {
        requireEnabledConnection: async () => ({
          id: 'conn',
          userId: 'user',
          telegramUserId: '44',
        }),
        requireCurrentWorkspace: async () => ({
          workspaceId: 'workspace',
          workspace: { name: 'Test', timezone: 'UTC' },
        }),
      } as any,
      {} as any,
      {} as any,
      post as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      promo,
    );
    for (const action of ['confirm', 'cancel']) {
      await handler.handle({
        callback_query: {
          id: 'q',
          data: `sbp:post:1:${action}`,
          from: { id: 44 },
          message: { chat: { id: 44, type: 'private' } },
        },
      });
      expect(post.callback).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: 'workspace' }),
        `sbp:post:1:${action}`,
      );
    }
  });
  it('creates one client promo with every link replaced, even if Save is pressed twice', async () => {
    let row: any;
    const saved: any[] = [];
    const store = {
      activeWithoutPostImport: jest.fn(async () =>
        row?.status === 'ACTIVE' ? row : null,
      ),
      active: jest.fn(async () => (row?.status === 'ACTIVE' ? row : null)),
      create: jest.fn(
        async (input) =>
          (row = { ...input, id: 'flow', version: 1, status: 'ACTIVE' }),
      ),
      get: jest.fn(async () => row),
      transition: jest.fn(
        async (input) =>
          (row = {
            ...row,
            step: input.step,
            payload: input.payload,
            version: row.version + 1,
          }),
      ),
      cancel: jest.fn(),
    };
    const prisma = {
      $transaction: async (fn: any) =>
        fn({
          workspaceMember: { findFirstOrThrow: async () => ({ id: 'member' }) },
          telegramSystemBotWorkflow: {
            updateMany: async ({ where }: any) => {
              if (row.status !== 'ACTIVE' || row.version !== where.version)
                return { count: 0 };
              row = { ...row, status: 'COMPLETED', version: row.version + 1 };
              return { count: 1 };
            },
          },
          promo: {
            create: async ({ data }: any) => {
              saved.push(data);
              return data;
            },
          },
        }),
    };
    const api = {
      sendMessage: jest.fn().mockResolvedValue({ message_id: 1 }),
      answerCallbackQuery: jest.fn(),
      sendChatAction: jest.fn().mockResolvedValue(undefined),
    };
    const content = {
      capture: jest.fn().mockResolvedValue({
        ok: true,
        content: {
          text: 'See https://old.test',
          plainText: 'See https://old.test',
          formattedHtml: '<a href="https://old.test">See</a>',
          imageUrls: [],
          mediaItems: [],
          buttonRows: [
            [{ text: 'Open', url: 'https://old.test', style: 'default' }],
          ],
          mediaGroupId: null,
          sourceTitle: null,
          warnings: [],
        },
      }),
    };
    const flow = new TelegramSystemBotPromoFlowService(
      { token: 'test' } as any,
      api as any,
      store as any,
      content as any,
      prisma as any,
      new TelegramManagedPostPresentationService({} as never),
    );
    const post = {
      isCallback: (value: string) => value.startsWith('sbp:'),
      callback: jest.fn(),
      input: jest.fn().mockResolvedValue(null),
    };
    const handler = new TelegramSystemBotHandlerService(
      { token: 'test' } as any,
      api as any,
      {
        requireEnabledConnection: async () => ({
          id: 'conn',
          userId: 'user',
          telegramUserId: '44',
        }),
        requireCurrentWorkspace: async () => ({
          workspaceId: 'workspace',
          workspace: { name: 'Test', timezone: 'UTC' },
        }),
      } as any,
      {} as any,
      { pendingInput: async () => null } as any,
      post as any,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      flow,
    );
    const message = (text: string) =>
      handler.handle({
        message: { chat: { id: 44, type: 'private' }, from: { id: 44 }, text },
      });
    const callback = (data: string) =>
      handler.handle({
        callback_query: {
          id: 'query',
          data,
          from: { id: 44 },
          message: { chat: { id: 44, type: 'private' }, message_id: 1 },
        },
      });
    await message('/promo');
    await callback('sbpr:flow:1:client');
    await message('forwarded post');
    await callback('sbpr:flow:3:replace');
    await message('https://new.test');
    expect(api.sendMessage).toHaveBeenCalledWith(
      'test',
      expect.objectContaining({ text: expect.stringContaining('2') }),
    );
    await callback('sbpr:flow:5:save');
    await callback('sbpr:flow:5:save');
    expect(post.callback).not.toHaveBeenCalled();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      workspaceId: 'workspace',
      assignedMemberId: 'member',
      isClient: true,
      text: 'See https://new.test',
      formattedHtml: '<a href="https://new.test">See</a>',
      buttonRows: [[{ text: 'Open', url: 'https://new.test' }]],
    });

    row = undefined;
    const albumPart = (url: string, text: string) => ({
      ok: true,
      content: {
        text,
        plainText: text,
        formattedHtml: text,
        imageUrls: [url],
        mediaItems: [{ kind: 'PHOTO', url }],
        buttonRows: [],
        mediaGroupId: 'album',
        sourceTitle: null,
        warnings: [],
      },
    });
    content.capture
      .mockResolvedValueOnce(albumPart('https://media.test/1', ''))
      .mockResolvedValueOnce(
        albumPart('https://media.test/2', 'See https://old.test'),
      );
    await message('/promo');
    await callback('sbpr:flow:1:own');
    for (const id of [1, 2])
      await handler.handle({
        message: {
          chat: { id: 44, type: 'private' },
          from: { id: 44 },
          message_id: id,
          media_group_id: 'album',
          photo: [{ file_id: String(id) }],
        },
      });
    await callback('sbpr:flow:4:finish');
    await callback('sbpr:flow:5:replace');
    await message('https://new.test');
    await callback('sbpr:flow:7:save');
    expect(saved[1]).toMatchObject({
      isClient: false,
      text: 'See https://new.test',
      imageUrls: ['https://media.test/1', 'https://media.test/2'],
    });
  });
});
