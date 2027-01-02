import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PromoBatchSettings } from '@telegram-system/shared';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PromoBatchService } from '../../growth/promos/promo-batch.service';
import { PromosService } from '../../growth/promos/promos.service';
import { TelegramSystemBotPostImportService } from './telegram-system-bot-post-import.service';
import { TelegramSystemBotWorkflowStore } from './telegram-system-bot-workflow.store';

const url = process.env.PROMO_TEST_DATABASE_URL;
(url ? describe : describe.skip)('a batch of promos from the bot', () => {
  let db: PrismaClient;
  let scope: Parameters<TelegramSystemBotPostImportService['input']>[0];
  let client: string;
  const message = (id: number, album?: string, text = `Post ${id}`) => ({
    message_id: id,
    text,
    ...(album ? { media_group_id: album } : {}),
  });

  /** A new service each time: nothing of a batch may live in the memory of the process. */
  function bot() {
    const api = {
      sendMessage: jest.fn().mockResolvedValue({ message_id: 900 }),
      editMessageText: jest.fn().mockResolvedValue({ message_id: 900 }),
      deleteMessage: jest.fn().mockResolvedValue(true),
    };
    const content = {
      capture: jest.fn((sent: ReturnType<typeof message>) =>
        Promise.resolve({
          ok: true,
          content: {
            text: sent.text,
            plainText: sent.text,
            imageUrls: [],
            mediaItems: sent.media_group_id
              ? [
                  {
                    kind: 'PHOTO',
                    url: `https://cdn.test/${sent.message_id}.jpg`,
                    sourceMessageId: sent.message_id,
                  },
                ]
              : [],
            buttonRows: [],
            mediaGroupId: sent.media_group_id ?? null,
            sourceTitle: null,
            warnings: [],
          },
        }),
      ),
      removeInput: jest.fn().mockResolvedValue(undefined),
    };
    const workspace = {
      resolveAssignedMemberId: () =>
        Promise.resolve({
          workspaceId: scope.workspaceId,
          assignedMemberId: null,
        }),
    };
    const service = new TelegramSystemBotPostImportService(
      { token: 'token' } as never,
      api as never,
      new TelegramSystemBotWorkflowStore(db as never),
      content as never,
      {} as never,
      new PromoBatchService(
        new PromosService(db as never, workspace as never, {} as never),
      ),
    );
    return { service, api, content };
  }
  const start = async (settings: Partial<PromoBatchSettings> = {}) =>
    (
      await bot().service.prepare(scope, 'multiple', {
        promoBatch: {
          isLeads: true,
          leadTypes: ['Crypto'],
          advertiserId: client,
          ...settings,
        },
      })
    ).workflowId;
  const button = async (id: string, action: string) => {
    const row = await db.telegramSystemBotWorkflow.findUniqueOrThrow({
      where: { id },
    });
    return `sbi:${id}:${row.version}:${action}`;
  };
  const promos = () =>
    db.promo.findMany({
      where: { workspaceId: scope.workspaceId },
      orderBy: { createdAt: 'desc' },
    });

  beforeAll(async () => {
    const target = new URL(url!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !/^\/(e2e_[a-z0-9_]+|telegram_system_qa_ci)$/.test(target.pathname)
    )
      throw new Error('A disposable localhost test database is required');
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspace = await db.workspace.create({
      data: { name: `promo-batch-${randomUUID()}` },
    });
    const user = await db.user.create({
      data: {
        name: 'Promo batch fixture',
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'unused',
      },
    });
    const connection = await db.telegramSystemBotConnection.create({
      data: {
        userId: user.id,
        telegramUserId: randomUUID(),
        telegramChatId: randomUUID(),
      },
    });
    client = (
      await db.telegramAdvertiser.create({
        data: { workspaceId: workspace.id, displayName: 'Dima' },
      })
    ).id;
    scope = {
      connectionId: connection.id,
      workspaceId: workspace.id,
      userId: user.id,
      telegramUserId: connection.telegramUserId,
      chatId: connection.telegramChatId,
      timezone: 'UTC',
      locale: 'ru',
    };
  });
  afterEach(async () => {
    const { workspaceId } = scope;
    await db.promo.deleteMany({ where: { workspaceId } });
    await db.icon.deleteMany({ where: { workspaceId } });
    await db.telegramSystemBotWorkflow.deleteMany({ where: { workspaceId } });
  });
  afterAll(async () => {
    if (scope) {
      await db.workspace.delete({ where: { id: scope.workspaceId } });
      await db.user.delete({ where: { id: scope.userId } });
    }
    await db?.$disconnect();
  });

  it('saves one promo per post with the same settings and one bot message', async () => {
    const id = await start();
    for (const sent of [
      message(1),
      message(2, 'a'),
      message(3, 'a'),
      message(4),
    ]) {
      const { service, api } = bot();
      await service.input(scope, sent);
      // Every step edits the prompt in place: no preview and no new message per post.
      expect(api.sendMessage).not.toHaveBeenCalled();
      expect(api.editMessageText).toHaveBeenCalledTimes(1);
    }
    // Telegram delivers the second photo of the album again.
    const again = bot();
    await again.service.input(scope, message(3, 'a'));
    expect(again.content.capture).not.toHaveBeenCalled();
    expect(await promos()).toHaveLength(0);

    const finish = await button(id, 'finish');
    const { service, api } = bot();
    await Promise.all([
      service.callback(scope, finish),
      bot().service.callback(scope, finish),
    ]);
    await service.callback(scope, finish);

    const saved = await promos();
    expect(saved.map(({ title, text }) => [title, text])).toEqual([
      ['Post 1', 'Post 1'],
      ['Post 2', 'Post 2'],
      ['Post 4', 'Post 4'],
    ]);
    expect(saved[1].mediaItems).toHaveLength(2);
    for (const promo of saved)
      expect(promo).toMatchObject({
        isLeads: true,
        isClient: false,
        leadTypes: ['Crypto'],
        advertiserId: client,
        createdByUserId: scope.userId,
      });
    expect(api.editMessageText).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({
        text: expect.stringContaining('Создано промо: 3') as string,
        reply_markup: { inline_keyboard: [] },
      }),
    );
    await expect(service.result(scope, id)).resolves.toMatchObject({
      ready: true,
      drafts: [{ title: 'Post 1' }, { title: 'Post 2' }, { title: 'Post 4' }],
    });
  });

  it('names each promo after the first line of its post and gives it the first emoji', async () => {
    const saved = await db.icon.create({
      data: {
        workspaceId: scope.workspaceId,
        type: 'emoji',
        name: 'My fire',
        emoji: '🔥',
      },
    });
    const id = await start();
    const texts = [
      '🔥 Скидки недели\nТолько сегодня 💰',
      'Новый курс\nСтарт в мае 🚀',
      '🚀🚀🚀\n\nЗапуск канала',
      '',
      'Без эмодзи',
    ];
    for (const [index, text] of texts.entries())
      await bot().service.input(scope, message(index + 1, undefined, text));
    await bot().service.callback(scope, await button(id, 'finish'));

    const created = await db.promo.findMany({
      where: { workspaceId: scope.workspaceId },
      orderBy: { createdAt: 'desc' },
      select: {
        title: true,
        iconId: true,
        icon: { select: { emoji: true } },
      },
    });
    expect(created.map(({ title, icon }) => [title, icon?.emoji])).toEqual([
      ['Скидки недели', '🔥'],
      ['Новый курс', '🚀'],
      ['Запуск канала', '🚀'],
      ['Промо 4', undefined],
      ['Без эмодзи', undefined],
    ]);
    // An emoji the workspace has keeps its own name, a new one is added once.
    expect(created[0].iconId).toBe(saved.id);
    expect(
      await db.icon.findUniqueOrThrow({ where: { id: saved.id } }),
    ).toMatchObject({ name: 'My fire' });
    expect(
      await db.icon.count({ where: { workspaceId: scope.workspaceId } }),
    ).toBe(2);
    await expect(bot().service.result(scope, id)).resolves.toMatchObject({
      drafts: [
        { title: 'Скидки недели' },
        { title: 'Новый курс' },
        { title: 'Запуск канала' },
        { title: 'Промо 4' },
        { title: 'Без эмодзи' },
      ],
    });
  });

  it('takes more posts after Add and creates nothing after Cancel', async () => {
    const id = await start();
    await bot().service.input(scope, message(1));
    await bot().service.callback(scope, await button(id, 'add'));
    await bot().service.input(scope, message(2));
    const finish = await button(id, 'finish');
    await bot().service.callback(scope, await button(id, 'cancel'));
    await bot().service.callback(scope, finish);
    expect(await promos()).toHaveLength(0);
    await expect(bot().service.result(scope, id)).resolves.toMatchObject({
      status: 'CANCELLED',
    });
  });

  it('keeps the posts when the promos cannot be created, so Finish works again', async () => {
    const id = await start();
    await bot().service.input(scope, message(1));
    await db.promo.create({
      data: {
        id: `${id}-1`,
        workspaceId: scope.workspaceId,
        title: 'In the way',
        text: '',
      },
    });
    const { service, api } = bot();
    await service.callback(scope, await button(id, 'finish'));
    expect(api.editMessageText).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({
        text: expect.stringContaining('Посты сохранены') as string,
      }),
    );
    await db.promo.delete({ where: { id: `${id}-1` } });
    await service.callback(scope, await button(id, 'finish'));
    expect((await promos()).map(({ title }) => title)).toEqual(['Post 1']);
  });

  it('lives on from its last post and says when it has expired', async () => {
    const id = await start();
    const soon = new Date(Date.now() + 60_000);
    await db.telegramSystemBotWorkflow.update({
      where: { id },
      data: { expiresAt: soon },
    });
    await bot().service.input(scope, message(1));
    const row = await db.telegramSystemBotWorkflow.findUniqueOrThrow({
      where: { id },
    });
    expect(row.expiresAt.getTime()).toBeGreaterThan(soon.getTime());
    await db.telegramSystemBotWorkflow.update({
      where: { id },
      data: { expiresAt: new Date(0) },
    });
    const { service, api } = bot();
    await service.callback(scope, await button(id, 'finish'));
    expect(api.editMessageText).toHaveBeenLastCalledWith(
      'token',
      expect.objectContaining({
        text: expect.stringContaining('Время импорта вышло') as string,
      }),
    );
    expect(await promos()).toHaveLength(0);
  });

  it('saves the posts also when the client was deleted meanwhile', async () => {
    const { id: gone } = await db.telegramAdvertiser.create({
      data: { workspaceId: scope.workspaceId, displayName: 'Gone' },
    });
    const id = await start({ advertiserId: gone, leadTypes: [] });
    await bot().service.input(scope, message(1));
    await db.telegramAdvertiser.delete({ where: { id: gone } });
    await bot().service.callback(scope, await button(id, 'finish'));
    expect(await promos()).toMatchObject([{ advertiserId: null }]);
  });

  it('refuses wrong settings before the bot is asked', async () => {
    await expect(start({ advertiserId: 'foreign' })).rejects.toThrow(
      'Client not found',
    );
    await expect(start({ advertiserId: null, leadTypes: [] })).rejects.toThrow(
      'A leads creative needs a type or a client',
    );
    expect(
      await db.telegramSystemBotWorkflow.count({
        where: { workspaceId: scope.workspaceId },
      }),
    ).toBe(0);
  });
});
