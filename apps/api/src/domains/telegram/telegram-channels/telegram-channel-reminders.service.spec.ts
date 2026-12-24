import { TelegramChannelRemindersService } from './telegram-channel-reminders.service';

const destinations = {
  coverageDestination: 'TELEGRAM_GROUP',
  autopilotDestination: 'TELEGRAM_GROUP',
  autopilotErrorDestination: 'TELEGRAM_GROUP',
  scheduledConfirmationDestination: 'TELEGRAM_PRIVATE',
  publishedConfirmationDestination: 'TELEGRAM_PRIVATE',
  publicationCheckDestination: 'TELEGRAM_GROUP',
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
          publicationCheckDestination: destinations.publicationCheckDestination,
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
    // A concurrent save may have switched the daily check off since the read.
    expect(prisma.workspace.update.mock.calls[0][0].data).not.toHaveProperty(
      'publicationCheckDestination',
    );
  });

  it('switches the daily publication check off and re-arms it on a new route', async () => {
    const { service, prisma } = setup();
    const update = prisma.workspace.update as jest.Mock<
      unknown,
      [{ data: Record<string, unknown> }]
    >;
    const save = (
      publicationCheckDestination?: 'DISABLED' | 'TELEGRAM_PRIVATE',
    ) =>
      service.save('user', {
        coverageDestination: destinations.coverageDestination,
        autopilotDestination: destinations.autopilotDestination,
        autopilotErrorDestination: destinations.autopilotErrorDestination,
        publicationCheckDestination,
        enabled: false,
        excludedChannelIds: [],
      });
    expect((await save('DISABLED')).publicationCheckDestination).toBe(
      'DISABLED',
    );
    await save('TELEGRAM_PRIVATE');
    expect(
      update.mock.calls.map(([{ data }]) => [
        data.publicationCheckDestination,
        data.publicationCheckDueAt,
      ]),
    ).toEqual([
      ['DISABLED', null],
      ['TELEGRAM_PRIVATE', expect.any(Date)],
    ]);
    // An older client that does not send the route keeps the stored one.
    update.mockClear();
    await save();
    expect(update).not.toHaveBeenCalled();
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
    expect(preview.autopilot).toContainEqual(
      expect.objectContaining({
        text: 'Общее планирование · $0.01',
        icon: expect.objectContaining({
          telegramCustomEmojiId: expect.stringMatching(/^\d+$/u),
          telegramCustomEmojiAssetUrl: expect.stringContaining(
            'data:image/svg+xml,',
          ),
        }),
      }),
    );
    expect(preview.autopilotError.map(({ text }) => text)).toEqual([
      'One', 'Расходы · $0.22', 'Сохранено черновиков · 24', 'В расписании · +12', 'Запас · 75 · 18 дн.',
      'Ошибок · 6 · причина не уточнена', 'Расходы на неудачные попытки · $0.05', 'Общее планирование · $0.01',
    ]);
    expect(preview.autopilotError.slice(-5).every(({ quote }) => quote)).toBe(true);
    expect(preview.coverage[1].text).toBe('One');
    expect(preview.publicationCheck.map(({ text }) => text)).toEqual([
      expect.stringMatching(/^Сверка публикаций · \d{2}\.\d{2}\.\d{4}$/),
      '',
      'Вышло не всё · 1',
      'One · вышло 3 из 5',
      '',
      'Всё вышло · 1 из 2 каналов',
      'Второй канал · вышло 4 из 4',
    ]);
    for (const confirmation of [preview.scheduledConfirmation, preview.publishedConfirmation]) {
      expect(confirmation).toContainEqual(expect.objectContaining({
        icon: expect.objectContaining({ telegramCustomEmojiId: '42' }),
        parts: expect.arrayContaining([{ text: 'One', href: 'https://t.me/one', strong: true }]),
      }));
    }
    expect(preview.scheduledConfirmation[0].parts?.[0].text).toBe('Пост заплановано');
    expect(preview.publishedConfirmation[0].parts?.[0].text).toBe('Пости опубліковано');
    expect(prisma.workspace.update).not.toHaveBeenCalled();
  });
});
