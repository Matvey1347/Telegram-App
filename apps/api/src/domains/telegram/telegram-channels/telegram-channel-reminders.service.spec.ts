import { TelegramChannelRemindersService } from './telegram-channel-reminders.service';

const destinations = {
  coverageDestination: 'TELEGRAM_GROUP',
  autopilotDestination: 'TELEGRAM_GROUP',
  autopilotErrorDestination: 'TELEGRAM_GROUP',
  scheduledConfirmationDestination: 'TELEGRAM_PRIVATE',
  publishedConfirmationDestination: 'TELEGRAM_PRIVATE',
} as const;

describe('publication notification settings', () => {
  function setup() {
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          coverageNotificationDestination: destinations.coverageDestination,
          autopilotNotificationDestination: destinations.autopilotDestination,
          autopilotErrorNotificationDestination:
            destinations.autopilotErrorDestination,
          scheduledConfirmationDestination: destinations.scheduledConfirmationDestination,
          publishedConfirmationDestination: destinations.publishedConfirmationDestination,
          timezone: 'Europe/Kyiv',
          publicationNotificationsEnabled: false,
          publicationNotificationExcludedChannelIds: [],
        }),
        update: jest.fn(),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'one', title: '💌 One 💌' },
          { id: 'two', title: 'Two' },
        ]),
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'one',
            title: '💌 One 💌',
            username: 'one',
            avatarEmojiIcon: { id: 'icon', type: 'emoji', emoji: '![💌](tg://emoji?id=42)' },
          }),
      },
    };
    const workspace = {
      requireWorkspaceRole: jest
        .fn()
        .mockResolvedValue({ workspaceId: 'workspace' }),
    };
    return {
      service: new TelegramChannelRemindersService(
        prisma as never,
        workspace as never,
      ),
      prisma,
      workspace,
    };
  }

  it('starts with every active channel selected and saves exclusions in this workspace', async () => {
    const { service, prisma } = setup();
    const settings = await service.settings('user');
    expect(settings).toMatchObject({
      enabled: false,
      excludedChannelIds: [],
      channels: [{ title: 'One' }, { title: 'Two' }],
    });
    expect(
      await service.save('user', {
        ...destinations,
        enabled: true,
        excludedChannelIds: ['two'],
      }),
    ).toMatchObject({ enabled: true, excludedChannelIds: ['two'] });
    expect(prisma.workspace.update).toHaveBeenCalledWith({
      where: { id: 'workspace' },
      data: expect.objectContaining({
        publicationNotificationExcludedChannelIds: ['two'],
        publicationNotificationDueAt: expect.any(Date),
      }),
    });
  });

  it('leaves an unchanged save idle', async () => {
    const { service, prisma } = setup();
    await service.save('user', {
      ...destinations,
      enabled: false,
      excludedChannelIds: [],
    });
    expect(prisma.workspace.update).not.toHaveBeenCalled();
  });

  it('changes a report destination without resetting the coverage due time', async () => {
    const { service, prisma } = setup();
    await service.save('user', {
      ...destinations,
      autopilotDestination: 'TELEGRAM_PRIVATE',
      enabled: false,
      excludedChannelIds: [],
    });
    expect(prisma.workspace.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          autopilotNotificationDestination: 'TELEGRAM_PRIVATE',
        }),
      }),
    );
    expect(prisma.workspace.update.mock.calls[0][0].data).not.toHaveProperty(
      'publicationNotificationDueAt',
    );
  });

  it('keeps test channels out of the settings list and the preview', async () => {
    const { service, prisma } = setup();
    const rows = [
      { id: 'test', title: 'Test channel', isTest: true },
      { id: 'one', title: 'One', isTest: false },
    ];
    const matches = (row: { isTest: boolean }, where: { isTest?: boolean }) =>
      where.isTest === undefined || row.isTest === where.isTest;
    prisma.telegramChannel.findMany.mockImplementation(
      ({ where }: { where: { isTest?: boolean } }) =>
        Promise.resolve(rows.filter((row) => matches(row, where))),
    );
    prisma.telegramChannel.findFirst.mockImplementation(
      ({ where }: { where: { id: string; isTest?: boolean } }) =>
        Promise.resolve(
          rows.find((row) => row.id === where.id && matches(row, where)) ??
            null,
        ),
    );
    const settings = await service.settings('user');
    expect(settings.channels.map(({ title }) => title)).toEqual(['One']);
    await expect(service.preview('user', 'test')).rejects.toThrow(
      'Channel is unavailable',
    );
  });

  it('rejects an exclusion or preview belonging to another workspace', async () => {
    const { service, prisma } = setup();
    await expect(
      service.save('user', {
        ...destinations,
        enabled: true,
        excludedChannelIds: ['foreign'],
      }),
    ).rejects.toThrow('unavailable');
    expect(prisma.workspace.update).not.toHaveBeenCalled();
    prisma.telegramChannel.findFirst.mockResolvedValueOnce(null);
    await expect(service.preview('user', 'foreign')).rejects.toThrow(
      'unavailable',
    );
    expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace',
          id: 'foreign',
        }),
      }),
    );
  });

  it('previews both confirmations with the same linked channel and custom icon as Telegram', async () => {
    const { service, prisma } = setup();
    const preview = await service.preview('user', 'one');
    expect(preview.autopilot[0].text).toBe('One');
    expect(preview.autopilotError.at(-1)?.text).toBe('Ошибки · 6');
    expect(preview.autopilotError.map(({ text }) => text)).toEqual(expect.arrayContaining([
      'Готовые публикации · $0.16', 'Публикации с ошибками · $0.05', 'Всего · $0.22',
    ]));
    const expenses = preview.autopilotError.findIndex(({ text }) => text === 'Расходы');
    expect(expenses).toBeGreaterThan(0);
    expect(preview.autopilotError.slice(expenses + 1, expenses + 5)).toEqual(
      Array.from({ length: 4 }, () => expect.objectContaining({ indent: true })),
    );
    expect(preview.autopilotError.filter(({ icon }) => icon?.type === 'unicode' && icon.value === '💳')).toHaveLength(1);
    expect(preview.coverage[1].text).toBe('One');
    for (const confirmation of [preview.scheduledConfirmation, preview.publishedConfirmation]) {
      expect(confirmation).toContainEqual(expect.objectContaining({
        icon: expect.objectContaining({ telegramCustomEmojiId: '42' }),
        parts: expect.arrayContaining([{ text: 'One', href: 'https://t.me/one', strong: true }]),
      }));
    }
    expect(preview.scheduledConfirmation[0].parts?.[1].text).toBe('Пост заплановано');
    expect(preview.publishedConfirmation[0].parts?.[1].text).toBe('Пости опубліковано');
    expect(prisma.workspace.update).not.toHaveBeenCalled();
  });

  it('previews the complete report for a successful run with the report icon set', async () => {
    const { service } = setup();
    const { autopilot } = await service.preview('user', 'one');
    expect(autopilot.map(({ text }) => text)).toEqual([
      'One',
      'Черновики · +30',
      'В расписании · +12',
      'Запас · 75 черн. · 18 дн.',
      '',
      'Расходы',
      'Готовые публикации · $0.20',
      'Публикации с ошибками · $0',
      'Общее планирование · $0.02',
      'Всего · $0.22',
      '',
      'Ошибки · 0',
    ]);
    const { icon } = autopilot[1];
    expect(icon).toMatchObject({
      type: 'unicode',
      telegramCustomEmojiAssetUrl: '/autopilot-report/drafts.png',
    });
    expect(icon?.type === 'unicode' && icon.telegramCustomEmojiId).toMatch(
      /^\d+$/,
    );
  });
});
