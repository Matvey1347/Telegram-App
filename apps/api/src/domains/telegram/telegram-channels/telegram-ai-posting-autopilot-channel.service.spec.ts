import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { BadGatewayException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';

describe('AI Posting Autopilot channel execution', () => {
  const scope = { workspaceId: 'workspace', telegramChannelId: 'channel' };
  const future = (days: number, minute = 0) =>
    new Date(Date.now() + days * 86_400_000 + minute * 60_000).toISOString();
  const slot = (
    days: number,
    kind = 'CONTENT',
    state = 'AVAILABLE',
    minute = 0,
  ) => ({
    kind,
    state,
    slotId: `plan-${kind}`,
    scheduledAt: future(days, minute),
  });

  const make = () => {
    const prisma = {
      telegramAiPostingSettings: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'settings',
          mode: 'AUTOPILOT',
          aiMonthlyBudget: new Prisma.Decimal(20),
          draftExpirationDays: 60,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      workspaceMember: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'owner' }),
      },
      telegramChannel: {
        findFirst: jest.fn().mockResolvedValue({ title: 'Editorial' }),
      },
      telegramChannelPublicationScheduleAssignment: {
        findFirst: jest.fn().mockResolvedValue({
          selectionMode: 'SUBSET',
          selectedSlots: [{ slotId: 'evening' }],
          schedule: {
            slots: [
              { id: 'evening', time: '18:00' },
              { id: 'morning', time: '08:00' },
            ],
          },
        }),
      },
      aiWorkspaceConfig: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            enabled: true,
            automaticEnabled: true,
            aiPostingUnlimited: true,
          }),
      },
      aiCategoryConfig: {
        findMany: jest.fn().mockResolvedValue([{}, {}, {}, {}]),
      },
      telegramManagedPost: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue({ status: 'DRAFT' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      telegramAiPostingAutopilotRun: { update: jest.fn() },
      telegramAiPostingAutopilotStage: { create: jest.fn() },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { stage: 'search', bucket: 'successful', cost: new Prisma.Decimal('0.008'), unknown: 0 },
          { stage: 'search', bucket: 'failed', cost: new Prisma.Decimal('0.004'), unknown: 1 },
        ]),
    };
    const generator = {
      generate: jest.fn().mockResolvedValue({ generated: [], failures: [], runId: 'empty', version: 1 }).mockResolvedValueOnce({
        generated: [
          { imageUrl: 'stored-image', mediaReadiness: 'READY' },
          { imageUrl: null, mediaReadiness: 'MISSING' },
        ],
        failures: [{ code: 'AI_POSTING_IMAGE_PROVIDER_FAILED' }],
        runId: 'test-run',
        version: 1,
      }),
    };
    const testRuns = {
      reviewPublication: jest
        .fn()
        .mockResolvedValueOnce({ version: 2 })
        .mockResolvedValueOnce({
          version: 3,
          publications: [{ savedPostId: 'new' }],
        }),
    };
    const calendar = {
      occurrencesByChannels: jest.fn().mockResolvedValue({
        channel: [
          slot(1, 'AD'),
          slot(1, 'CONTENT', 'OCCUPIED', 1),
          slot(2),
          slot(12),
        ],
      }),
    };
    const publication = {
      get scheduleManagedPostForUser() { return this.scheduleManagedPost; },
      scheduleManagedPost: jest
        .fn()
        .mockResolvedValue({ scheduleMode: 'LOCAL' }),
    };
    const auth = { require: jest.fn() };
    const service = new TelegramAiPostingAutopilotChannelService(
      Object.assign(Object.create(prisma), {
        telegramManagedPost: {
          ...prisma.telegramManagedPost,
          // Stock fixtures are drafts, not the organic bookings read for the daily limit.
          // Holiday posts have their own spec.
          findMany: (args: { select?: { revisions?: unknown }; where?: { aiPostingGeneration?: { is?: unknown } } }) =>
            args.select?.revisions || args.where?.aiPostingGeneration?.is
              ? Promise.resolve([])
              : (prisma.telegramManagedPost.findMany(args) as Promise<unknown[]>),
        },
      }),
      generator as never,
      testRuns as never,
      calendar as never,
      publication as never,
      auth as never,
    );
    return {
      service,
      prisma,
      generator,
      testRuns,
      publication,
      calendar,
      auth,
    };
  };

  it.each([true, false, 'true', undefined])(
    'uses Bot API scheduling only for a boolean opt-in (%p)',
    async (autopilotScheduleViaBot) => {
      const { service, prisma, publication, calendar } = make();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValueOnce({
        id: 'settings',
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        configuration: { autopilotScheduleViaBot },
      });
      prisma.telegramManagedPost.count.mockResolvedValue(100);
      prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'draft' }]);
      const occurrence = slot(2);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [occurrence] });

      await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

      expect(publication.scheduleManagedPost.mock.calls).toEqual([[
        'owner', 'channel', 'draft',
        {
          scheduledAt: occurrence.scheduledAt,
          publicationSlotId: occurrence.slotId,
          longTextMode: 'CAPTION_THEN_TEXT',
        },
        undefined,
        autopilotScheduleViaBot === true,
      ]]);
    },
  );

  it.each([
    ['2026-12-23T00:00:00.000Z', ['new'], 1],
    [undefined, ['old', 'new'], 2],
  ])(
    'with the draft cut-off %p schedules and counts only %p',
    async (autopilotDraftsSince, scheduled, readyDrafts) => {
      const { service, prisma, publication, calendar, generator } = make();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        configuration: { autopilotDraftsSince },
      });
      const stock = [
        { id: 'old', createdAt: new Date('2026-11-01T00:00:00.000Z') },
        { id: 'new', createdAt: new Date('2026-12-23T01:00:00.000Z') },
      ];
      // Applies the query's creation floor the way the database would.
      const matching = (where: { AND: { createdAt?: { gte: Date } }[] }) =>
        stock.filter((draft) =>
          where.AND.every(
            ({ createdAt }) => !createdAt || draft.createdAt >= createdAt.gte,
          ),
        );
      prisma.telegramManagedPost.count.mockImplementation(({ where }) =>
        Promise.resolve(matching(where).length),
      );
      prisma.telegramManagedPost.findMany.mockImplementation(({ where, take }) =>
        Promise.resolve(
          matching(where)
            .filter(({ id }) => !where.id?.notIn?.includes(id))
            .slice(0, take),
        ),
      );
      generator.generate.mockReset().mockResolvedValue({
        generated: [], failures: [], runId: 'empty', version: 1,
      });
      calendar.occurrencesByChannels.mockResolvedValue({
        channel: [slot(2), slot(3)],
      });

      const result = await service.run(
        scope.workspaceId, scope.telegramChannelId, 'run', 'worker',
      );

      expect(
        publication.scheduleManagedPost.mock.calls.map((call) => call[2]),
      ).toEqual(scheduled);
      expect(result.readyDrafts).toBe(readyDrafts);
    },
  );

  const postcardChannels = [
    { title: '💝 Листівки Привітання щодня 💝', date: '2026-12-23', offset: '+02:00' },
    { title: '💌 Улюблені листівки 💌', date: '2026-07-23', offset: '+03:00' },
  ];
  const neutralEvening = 'Затишного вечора — ніч уже близько! Пісня «На добраніч» звучить тихо.';
  const wishCases = [
    ['Добрий вечір 🌙 На добраніч!', 'Доброго вечора 🌙 «На добраніч» — назва пісні.'],
    ['Доброго вечора! Бажаємо вам спокійної ночі!', 'Доброго вечора 🌙 “На добраніч!” — назва пісні.'],
    ['Доброго ранку! На 🌙 добраніч!', 'Доброго вечора 🌙 "На добраніч" — назва пісні.'],
    ['Доброго вечора — доброї ночі!', neutralEvening],
  ];
  it.each(postcardChannels.flatMap(({ title, date, offset }) =>
    wishCases.map(([nightCaption, eveningCaption]) =>
      [title, date, offset, nightCaption, undefined, eveningCaption],
    ),
  ).concat([
    ['💝 Листівки Привітання щодня 💝', '2026-12-23', '+02:00', 'Доброго вечора 🌙 На добраніч!', undefined, neutralEvening],
    ['💌 Улюблені листівки 💌', '2026-07-23', '+03:00', 'Доброго ранку! На 🌙 добраніч!', undefined, neutralEvening],
    ['💝 Листівки Привітання щодня 💝', '2026-12-23', '+02:00', 'Доброго вечора! Бажаю вам спокійної ночі!', undefined, neutralEvening],
    ['💝 Листівки Привітання щодня 💝', '2026-12-23', '+02:00', 'Доброго вечора та приємних снів!', undefined, neutralEvening],
    ['💝 Листівки Привітання щодня 💝', '2026-12-23', '+02:00', 'Доброго ранку! На добраніч!', undefined, neutralEvening],
    ['💌 Улюблені листівки 💌', '2026-07-23', '+03:00', 'Доброго ранку!', 'Доброї ночі!', neutralEvening],
    ['💝 Листівки Привітання щодня 💝', '2026-12-23', '+02:00', 'Доброго вечора — доброї ночі!', undefined, neutralEvening],
    ['💝 Листівки Привітання щодня 💝', '2026-12-23', '+02:00', 'Доброго вечора — 🌙 доброї ночі!', undefined, neutralEvening],
    ['💝 Листівки Привітання щодня 💝', '2026-12-23', '+02:00', 'Доброго вечора й спокійної вам ночі!', undefined, neutralEvening],
    ['💌 Улюблені листівки 💌', '2026-07-23', '+03:00', 'Доброго вечора й тихої тобі ночі!', undefined, neutralEvening],
    ['💌 Улюблені листівки 💌', '2026-07-23', '+03:00', 'Доброї ночі!', 'Доброго ранку!', neutralEvening],
  ]))(
    'schedules compatible postcards for %s on %s (%s), including %s',
    async (title, date, offset, nightCaption, cardWish, eveningCaption) => {
      const { service, prisma, calendar, publication, generator } = make();
      const kyivAt = (hours: string) => new Date(`${date}T${hours}:10:00${offset}`).toISOString();
      jest.useFakeTimers({ now: new Date(`${date}T00:00:00Z`) });
      try {
        prisma.telegramChannel.findFirst.mockResolvedValue({
          title,
        });
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
          mode: 'AUTOPILOT', draftExpirationDays: 60,
          configuration: { rubrics: [{ id: 'day', name: 'Гарного дня' }] },
        });
        prisma.telegramManagedPost.count.mockResolvedValue(150);
        const stock = [
          // Task 9462: the old draft with neither caption nor metadata stays in stock.
          { id: 'legacy-bare', text: '', imageUrls: ['bare-image'] },
          {
            id: 'legacy-photo',
            text: 'Нехай усе буде добре!',
            imageUrls: ['legacy-image'],
            aiPostingGeneration: { modelUsage: {
              cardWish: 'Гарного дня!',
              editorialMetadata: { rubric: { name: 'Гарного дня' } },
            } },
          },
          {
            id: 'legacy-media-item',
            text: '',
            imageUrls: ['legacy-media-photo'],
            mediaItems: [{ kind: 'PHOTO', url: 'legacy-media-photo' }],
            aiPostingGeneration: { modelUsage: {
              editorialMetadata: { rubric: { name: 'Тихої ночі' } },
            } },
          },
          {
            id: 'mixed',
            text: nightCaption,
            aiPostingApprovedWithoutEdits: cardWish ? false : undefined,
            imageUrls: ['stored-image'],
            aiPostingGeneration: cardWish ? { modelUsage: {
              cardWish,
              cardWishImageUrl: 'stored-image',
              editorialMetadata: { rubric: { name: 'Доброго ранку' } },
            } } : undefined,
          },
          { id: 'morning', text: 'Доброго зимового ранку!', imageUrls: ['morning-image'] },
          {
            id: 'occasion', text: 'Бережіть себе!', imageUrls: ['holiday-image'],
            aiPostingGeneration: { modelUsage: {
              cardWish: 'Христос воскрес!', cardWishImageUrl: 'holiday-image',
              editorialMetadata: { rubric: { name: 'Святкові листівки' } },
            } },
          },
          { id: 'day', imageUrls: ['day-image'], text: offset === '+02:00' ? 'Гарного зимового дня!' : 'Гарного дня до самого вечора!' },
          {
            id: 'legacy-animation', text: 'Бережіть себе!', imageUrls: [],
            mediaItems: [{ kind: 'ANIMATION', url: 'old-animation' }],
            aiPostingGeneration: { modelUsage: {
              cardWish: 'На добраніч!', cardWishImageUrl: 'old-animation',
              editorialMetadata: { rubric: { name: 'На добраніч' } },
            } },
          },
          {
            id: 'evening',
            text: eveningCaption,
            imageUrls: ['replacement-image'],
            aiPostingGeneration: { modelUsage: {
              cardWish: 'На добраніч!', cardWishImageUrl: 'original-image',
            } },
          },
        ];
        prisma.telegramManagedPost.findMany
          .mockImplementationOnce(async ({ where }) => {
            expect(where).toMatchObject({
              text: { not: null },
              imageUrls: { isEmpty: false },
            });
            return stock.filter(({ imageUrls }) => imageUrls.length > 0).reverse();
          })
          .mockResolvedValue([{ id: 'new', text: 'Бережіть себе!', imageUrls: ['new-image'], mediaItems: [{ kind: 'PHOTO', url: 'new-image' }], aiPostingGeneration: { modelUsage: {
            cardWish: 'Гарного дня!', cardWishImageUrl: 'new-image',
          } } }]);
        calendar.occurrencesByChannels.mockResolvedValue({
          channel: [
            ...['09', '12', '13', '16', '17', '20'].map((hour) => ({
              ...slot(2), scheduledAt: kyivAt(hour), timezone: 'Europe/Warsaw',
            })),
            { ...slot(2, 'AD'), scheduledAt: kyivAt('12') },
            { ...slot(2, 'VP'), scheduledAt: kyivAt('17') },
            { ...slot(2), scheduledAt: kyivAt('21') },
          ],
        });

        await service.run('workspace', 'channel', 'run', 'worker');

        expect(publication.scheduleManagedPost.mock.calls.map(([, , id, dto]) =>
          [id, dto.scheduledAt],
        )).toEqual([
          ['morning', kyivAt('09')],
          ['occasion', kyivAt('12')],
          ['day', kyivAt('13')],
          ['evening', kyivAt('17')],
          ['mixed', kyivAt('20')],
          ['new', kyivAt('16')],
        ]);
        expect(generator.generate.mock.calls).toEqual([
          ['owner', 'channel', 1, 'AUTOMATIC', 'run', undefined, undefined, undefined, undefined, ['day'], expect.any(Function),
            // The card knows the month of its slot.
            [date === '2026-07-23' ? { season: 'summer', month: 7 } : { season: 'winter', month: 12 }]],
        ]);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each(postcardChannels)(
    'schedules a generated card whose wish has no greeting by its rubric for %o',
    async ({ title, date, offset }) => {
      const { service, prisma, calendar, publication } = make();
      const kyivAt = (hours: string) => new Date(`${date}T${hours}:10:00${offset}`).toISOString();
      const wish = 'Нехай цей день дарує тепло, спокій і легкі добрі зустрічі';
      const generated = (id: string, rubric: string, extra: object = {}) => ({
        id, text: wish, imageUrls: [`${id}-image`],
        aiPostingGeneration: { modelUsage: {
          cardWish: wish, cardWishImageUrl: `${id}-image`, cardCaption: wish, editorialMetadata: { rubric: { name: rubric } },
        } },
        ...extra,
      });
      jest.useFakeTimers({ now: new Date(`${date}T00:00:00Z`) });
      try {
        prisma.telegramChannel.findFirst.mockResolvedValue({ title });
        prisma.telegramManagedPost.findMany.mockResolvedValue([
          { id: 'legacy', text: '', imageUrls: ['legacy-image'] },
          generated('edited', 'Доброго дня', { aiPostingApprovedWithoutEdits: false }),
          // Editing a saved post keeps the approval flag, so the caption itself is compared.
          generated('recaptioned', 'Доброго дня', { text: 'Новий підпис від власника' }),
          generated('replaced', 'Доброго дня', { imageUrls: ['other-image'] }),
          generated('night', 'На добраніч'),
          generated('day', 'Доброго дня'),
        ]);
        calendar.occurrencesByChannels.mockResolvedValue({
          channel: ['16', '20'].map((hour) => ({ ...slot(2), scheduledAt: kyivAt(hour) })),
        });

        await service.run('workspace', 'channel', 'run', 'worker');

        expect(publication.scheduleManagedPost.mock.calls.map(([, , id, dto]) =>
          [id, dto.scheduledAt],
        )).toEqual([['day', kyivAt('16')], ['night', kyivAt('20')]]);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each([
    { stock: 'full', readyDrafts: 275, expectedCount: 6 },
    { stock: 'no compatible night draft', readyDrafts: 275, expectedCount: 5 },
    { stock: 'empty', readyDrafts: 0, expectedCount: 0 },
  ])(
    'schedules Favorites from compatible stock only ($stock)',
    async ({ readyDrafts, expectedCount }) => {
      const { service, prisma, calendar, publication, generator } = make();
      const plan = [
        ['morning', 'Доброго ранку!', '09'],
        ['occasion', 'З Днем матері!', '12'],
        ['day-1', 'Гарного дня!', '13'],
        ['day-2', 'Гарного зимового дня!', '16'],
        ['evening', 'Затишного вечора!', '17'],
        ['night', 'Доброго вечора й тихої тобі ночі!', '20'],
      ].map(([id, text, hour]) => ({
        id, text, scheduledAt: new Date(`2026-12-22T${hour}:10:00+02:00`).toISOString(),
      }));
      jest.useFakeTimers({ now: new Date('2026-12-21T00:00:00Z') });
      try {
        prisma.telegramChannel.findFirst.mockResolvedValue({ title: 'Улюблені листівки' });
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
          mode: 'AUTOPILOT',
          draftExpirationDays: 60,
          autopilotLastSummary: readyDrafts ? { topUpPending: true } : { batchRequest: { count: 10 } },
          configuration: {
            autopilotStockOnly: true,
            autopilotScheduleViaBot: true,
            autopilotStockTarget: 250,
            rubrics: [{ id: 'night', name: 'Доброї ночі' }],
          },
        });
        prisma.telegramManagedPost.count.mockResolvedValue(readyDrafts);
        prisma.telegramManagedPost.findMany.mockResolvedValue(
          plan.slice(0, expectedCount).map(({ id, text }) => ({ id, text })).reverse(),
        );
        calendar.occurrencesByChannels.mockResolvedValue({
          channel: [
            ...plan.map(({ scheduledAt }) => ({ ...slot(1), scheduledAt })),
            { ...slot(2, 'CONTENT', 'OCCUPIED'), scheduledAt: '2026-12-23T07:10:00.000Z' },
            { ...slot(2, 'AD'), scheduledAt: '2026-12-23T10:10:00.000Z' },
            { ...slot(2, 'VP'), scheduledAt: '2026-12-23T11:10:00.000Z' },
          ],
        });

        const result = await service.run('workspace', 'channel', 'retry-run', 'worker');

        expect(publication.scheduleManagedPost.mock.calls).toEqual(
          plan.slice(0, expectedCount).map(({ id, scheduledAt }) =>
            ['owner', 'channel', id, expect.objectContaining({ scheduledAt }), undefined, true],
          ),
        );
        expect(generator.generate).not.toHaveBeenCalled();
        expect(prisma.aiWorkspaceConfig.findUnique).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          generated: 0, scheduled: expectedCount,
          refillThrough: expectedCount === 6 ? null : expect.any(String),
          topUpPending: false, errors: [],
        });
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each(['enabled', 'disabled', 'unconfigured'])(
    'keeps vacancies open when recovery makes no progress (%s)',
    async (recovery) => {
      const { service, prisma, calendar, publication, generator } = make();
      const scheduledAt = '2026-12-22T18:10:00.000Z';
      jest.useFakeTimers({ now: new Date('2026-12-21T00:00:00Z') });
      try {
        prisma.telegramChannel.findFirst.mockResolvedValue({
          title: 'Улюблені листівки',
        });
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
          mode: 'AUTOPILOT', draftExpirationDays: 60,
          configuration: { rubrics: recovery === 'unconfigured' ? [] : [
            { id: 'night', name: 'Тихої ночі' },
          ] },
        });
        if (recovery === 'disabled') prisma.aiWorkspaceConfig.findUnique.mockResolvedValue(null);
        prisma.telegramManagedPost.count.mockResolvedValue(150);
        prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'incompatible', text: 'Гарного дня!' }]);
        generator.generate.mockReset().mockResolvedValue({ generated: [], failures: [] });
        calendar.occurrencesByChannels.mockResolvedValue({
          channel: Array.from({ length: 20 }, (_, days) => ({
            ...slot(2), scheduledAt: new Date(Date.parse(scheduledAt) + days * 86_400_000).toISOString(),
          })),
        });

        const result = await service.run('workspace', 'channel', 'run', 'worker');
        expect(publication.scheduleManagedPost).not.toHaveBeenCalled();
        expect(generator.generate.mock.calls.map((args) => args[2])).toEqual(recovery === 'enabled' ? [4] : []);
        expect(result).toMatchObject({ scheduled: 0, refillThrough: expect.any(String), nextCheckHours: 24 });
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it.each(['empty', 'mismatch', 'quota', 'repetition', 'lease-lost'])(
    'handles targeted refill across dayparts after a first batch with %s',
    async (outcome) => {
      const { service, prisma, calendar, publication, generator, testRuns } = make();
      const now = new Date('2026-12-21T00:00:00Z');
      jest.useFakeTimers({ now });
      try {
        const morning = { ...slot(0), scheduledAt: '2026-12-21T07:10:00.000Z' };
        const night = { ...slot(0), scheduledAt: '2026-12-21T18:10:00.000Z' };
        const laterMornings = [22, 23, 24].map((day) => ({
          ...morning, scheduledAt: `2026-12-${day}T07:10:00.000Z`,
        }));
        calendar.occurrencesByChannels.mockResolvedValue({
          channel: [morning, night, ...laterMornings],
        });
        const rubrics = [
          { id: 'morning', name: 'Доброго ранку' },
          { id: 'night', name: 'Доброї ночі' },
        ];
        prisma.telegramChannel.findFirst.mockResolvedValue({
          title: 'Улюблені листівки',
        });
        const configuration = {
          rubrics, autopilotStockTarget: 250, autopilotCoverageDays: 30,
          autopilotScheduleViaBot: true,
        };
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
          mode: 'AUTOPILOT',
          draftExpirationDays: 60,
          maxReadyDrafts: 1,
          configuration,
        });
        const stock: { id: string; text: string; imageUrls: string[]; aiPostingGeneration: object }[] = [];
        prisma.telegramManagedPost.findMany.mockImplementation(async ({ where }) =>
          stock.filter((draft) => !where.id?.notIn?.includes(draft.id)),
        );
        const outputs = [
          { id: 'wrong', wish: 'Гарного дня!', rubric: rubrics[0] },
          { id: 'night', wish: 'Доброї ночі!', rubric: rubrics[1] },
          { id: 'replacement', wish: 'Доброго ранку!', rubric: rubrics[0] },
        ];
        generator.generate.mockReset().mockImplementation(async () => {
          const index = generator.generate.mock.calls.length - 1;
          if (index === 0 && (outcome === 'repetition' || outcome === 'lease-lost')) {
            if (outcome === 'lease-lost')
              prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(null);
            throw new BadGatewayException('AI_POSTING_TOPIC_REPETITION');
          }
          if (index === 0 && outcome !== 'mismatch') {
            throw new BadGatewayException({
              code: 'AI_POSTING_NO_DRAFTS_CREATED',
              failures: [{ code: outcome === 'quota'
                ? 'AI_POSTING_BUDGET_EXHAUSTED'
                : 'AI_POSTING_IMAGE_PROVIDER_FAILED' }],
            });
          }
          const { rubric } = outputs[index];
          return {
            runId: String(index),
            version: 1,
            failures: [],
            generated: [{ imageUrl: 'stored-image', mediaReadiness: 'READY', editorialMetadata: { rubric } }],
          };
        });
        testRuns.reviewPublication.mockReset().mockImplementation(
          async (_user, _channel, runId, _index, version, action) => {
            if (action === 'approve') return { version: version + 1 };
            const { id, wish, rubric } = outputs[Number(runId)];
            const imageUrl = `stored-image-${id}`;
            stock.push({ id, text: wish, imageUrls: [imageUrl], aiPostingGeneration: { modelUsage: {
              cardWish: wish, cardWishImageUrl: imageUrl, editorialMetadata: { rubric },
            } } });
            return { version: version + 1, publications: [{ savedPostId: id }] };
          },
        );

        const first = await service.run('workspace', 'channel', 'first', 'worker');

        expect(first.targetCoverageDays).toBe(30);
        expect(calendar.occurrencesByChannels).toHaveBeenCalledWith(
          'owner', expect.objectContaining({ to: '2027-01-20T00:00:00.000Z' }),
        );
        expect(prisma.telegramAiPostingAutopilotStage.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            stage: 'GENERATE_DRAFTS', metadata: { requested: 4, stockTarget: 250 },
          }),
        });
        if (outcome === 'lease-lost') {
          expect(generator.generate).toHaveBeenCalledTimes(1);
          expect(first.status).toBe('STOPPED');
          return;
        }
        if (outcome === 'quota') {
          expect(generator.generate).toHaveBeenCalledTimes(1);
          expect(publication.scheduleManagedPost).not.toHaveBeenCalled();
          expect(first.errors).toContain('AI_BUDGET_OR_QUOTA');
          return;
        }

        expect(generator.generate.mock.calls.map((args) => [args[2], args[9]])).toEqual([
          [3, ['morning']], [1, ['night']],
        ]);
        expect(publication.scheduleManagedPost.mock.calls.map(([, , id, dto]) =>
          [id, dto.scheduledAt],
        )).toEqual([['night', night.scheduledAt]]);
        expect(first).toMatchObject({ scheduled: 1, nextCheckHours: outcome === 'mismatch' ? 2 : 6 });

        calendar.occurrencesByChannels.mockResolvedValue({
          channel: [morning, { ...night, state: 'OCCUPIED' }, ...laterMornings],
        });
        prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
          mode: 'AUTOPILOT', draftExpirationDays: 60, configuration, autopilotLastSummary: first,
        });
        stock.splice(stock.findIndex((draft) => draft.id === 'night'), 1);
        await service.run('workspace', 'channel', 'retry', 'worker');

        expect(publication.scheduleManagedPost.mock.calls.map(([, , id, dto]) =>
          [id, dto.scheduledAt],
        )).toEqual([
          ['night', night.scheduledAt], ['replacement', morning.scheduledAt],
        ]);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('matches an assigned slot on the next Kyiv day', async () => {
    const { service, prisma, calendar, publication } = make();
    const now = new Date('2026-07-22T22:30:00Z');
    jest.useFakeTimers({ now });
    try {
      const assigned = [{ id: 'morning', title: 'Card', kind: 'CONTENT', time: '20:10', isActive: true }];
      const actualCalendar = new TelegramPublicationSchedulesService({
        workspace: { findUnique: jest.fn().mockResolvedValue({ timezone: 'Pacific/Honolulu' }) },
        telegramChannel: { findMany: jest.fn().mockResolvedValue([{ id: 'channel' }]) },
        telegramChannelPublicationScheduleAssignment: {
          findMany: jest.fn().mockResolvedValue([{ channelId: 'channel', selectionMode: 'FULL', selectedSlots: [], schedule: { slots: assigned } }]),
        },
        telegramManagedPost: { findMany: jest.fn().mockResolvedValue([]) },
        telegramPost: { findMany: jest.fn().mockResolvedValue([]) },
        telegramAdSalePlacement: { findMany: jest.fn().mockResolvedValue([]) },
        crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) },
      } as never, { resolveWorkspaceIdForUser: async () => 'workspace' } as never, {} as never);
      calendar.occurrencesByChannels.mockImplementation((userId, query) => actualCalendar.occurrencesByChannels(userId, {
        ...query, to: '2026-07-23T09:00:00Z',
      }));
      prisma.telegramChannel.findFirst.mockResolvedValue({ title: 'Улюблені листівки' });
      prisma.telegramManagedPost.count.mockResolvedValue(150);
      prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'morning-draft', text: 'Доброго ранку!' }]);

      await service.run('workspace', 'channel', 'run', 'worker');
      expect(publication.scheduleManagedPost.mock.calls.map(([, , id, dto]) =>
        [id, dto.publicationSlotId, dto.scheduledAt],
      )).toEqual([['morning-draft', 'morning', '2026-07-23T06:10:00.000Z']]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('skips an unresolved draft, fills its slot with the next draft and generates more', async () => {
    const { service, prisma, publication, generator, calendar } = make();
    const occurrence = slot(2);
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [occurrence] });
    prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'broken' }, { id: 'ready' }]);
    publication.scheduleManagedPost.mockRejectedValueOnce(new UnresolvedManagedPostLinksError('unresolved', 1));

    const result = await service.run('workspace', 'channel', 'run', 'worker');

    expect(publication.scheduleManagedPost.mock.calls.slice(0, 2).map(([, , id, dto]) => [id, dto.scheduledAt]))
      .toEqual([['broken', occurrence.scheduledAt], ['ready', occurrence.scheduledAt]]);
    expect(generator.generate).toHaveBeenCalled();
    expect(result).toMatchObject({ skippedBrokenLinks: 1, schedulingErrorCount: 0 });
  });

  it('fills a slot with a generated draft when the only stock draft has broken links', async () => {
    const { service, prisma, publication, calendar } = make();
    const occurrence = slot(2);
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [occurrence] });
    prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'broken' }]);
    publication.scheduleManagedPost.mockRejectedValueOnce(new UnresolvedManagedPostLinksError('unresolved', 1));

    await service.run('workspace', 'channel', 'run', 'worker');

    expect(publication.scheduleManagedPost.mock.calls.slice(0, 2).map(([, , id]) => id)).toEqual(['broken', 'new']);
  });

  it('reports a scheduling failure when link resolution has already changed the draft', async () => {
    const { service, prisma, publication, calendar } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [slot(2)] });
    prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'broken' }, { id: 'ready' }]);
    prisma.telegramManagedPost.findFirst.mockResolvedValue(null);
    publication.scheduleManagedPost.mockRejectedValueOnce(new UnresolvedManagedPostLinksError('unresolved', 1));

    const result = await service.run('workspace', 'channel', 'run', 'worker');

    expect(result).toMatchObject({ skippedBrokenLinks: 0, schedulingErrorCount: 1 });
    expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(1);
  });

  it('generates for an empty slot even when broken stock exceeds the refill threshold', async () => {
    const { service, prisma, publication, generator, calendar } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [slot(2)] });
    prisma.telegramManagedPost.count.mockResolvedValue(1000);
    prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'broken' }]);
    publication.scheduleManagedPost.mockRejectedValueOnce(new UnresolvedManagedPostLinksError('unresolved', 1));

    await service.run('workspace', 'channel', 'run', 'worker');

    expect(generator.generate).toHaveBeenCalled();
    expect(publication.scheduleManagedPost.mock.calls.slice(0, 2).map(([, , id]) => id)).toEqual(['broken', 'new']);
  });

  it('reuses verified drafts before generating and schedules only empty content slots from the assigned plan', async () => {
    const { service, prisma, generator, testRuns, publication } = make();
    prisma.telegramManagedPost.findMany
      .mockResolvedValueOnce([{ id: 'existing' }])
      .mockResolvedValueOnce([{ id: 'new' }]);
    const run = await service.run(
      scope.workspaceId,
      scope.telegramChannelId,
      'run',
      'worker',
    );

    expect(
      publication.scheduleManagedPost.mock.calls.map(([, , id, dto]) => [
        id,
        dto.publicationSlotId,
      ]),
    ).toEqual([
      ['existing', 'plan-CONTENT'],
      ['new', 'plan-CONTENT'],
    ]);
    expect(
      publication.scheduleManagedPost.mock.invocationCallOrder[0],
    ).toBeLessThan(generator.generate.mock.invocationCallOrder[0]);
    expect(generator.generate.mock.calls[0].slice(0, 5)).toEqual(['owner', 'channel', 10, 'AUTOMATIC', 'run']);
    expect(
      testRuns.reviewPublication.mock.calls.map(([, , , index, , action]) => [
        index,
        action,
      ]),
    ).toEqual([
      [0, 'approve'],
      [0, 'save'],
    ]);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ...scope,
          AND: expect.arrayContaining([
            {
              OR: [
                { aiPostingReviewStatus: null },
                { aiPostingReviewStatus: 'APPROVED' },
              ],
            },
          ]),
          imageUrls: { isEmpty: false },
        }),
      }),
    );
    expect(run).toMatchObject({
      status: 'PARTIAL',
      generated: 1,
      scheduled: 2,
      costs: { search: '0.012' },
      costBreakdown: { successful: '0.008', failed: '0.004', shared: '0', unknownByBucket: { successful: 0, failed: 1, shared: 0 } },
      unknownCosts: 1,
    });
  });

  // #9555: a killed run never returns its summary, so each schedule is noted before it is made.
  it('notes every post on the run before scheduling it, without letting a failed note stop it', async () => {
    const { service, prisma, publication } = make();
    prisma.telegramManagedPost.findMany
      .mockResolvedValueOnce([{ id: 'existing' }])
      .mockResolvedValueOnce([{ id: 'new' }]);
    prisma.telegramAiPostingAutopilotStage.create.mockImplementation(async ({ data }) => {
      if (data.stage === 'SCHEDULE_ATTEMPT') throw new Error('write failed');
    });

    const run = await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

    expect(run).toMatchObject({ generated: 1, scheduled: 2 });
    const create = prisma.telegramAiPostingAutopilotStage.create;
    const attempts = create.mock.calls.flatMap(([{ data }], index) =>
      data.stage === 'SCHEDULE_ATTEMPT'
        ? [{ postId: data.postId, runId: data.runId, order: create.mock.invocationCallOrder[index] }]
        : []);
    expect(attempts.map(({ runId, postId }) => [runId, postId])).toEqual([['run', 'existing'], ['run', 'new']]);
    attempts.forEach(({ order }, index) =>
      expect(order).toBeLessThan(publication.scheduleManagedPost.mock.invocationCallOrder[index]));
  });

  it('fills a deficit larger than one model batch under the same report run', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValueOnce(95).mockResolvedValueOnce(150);
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) =>
      Promise.resolve({ generated: Array.from({ length: count }, () => ({ imageUrl: 'stored', mediaReadiness: 'READY' })),
        failures: [], runId: 'test', version: 1 }));
    testRuns.reviewPublication.mockReset().mockImplementation((_user, _channel, _run, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: 'saved' })) }));
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate.mock.calls.map((args) => args.slice(2, 5))).toEqual([
      ...[10, 10, 10, 10, 10, 5].map((n) => [n, 'AUTOMATIC', 'run']),
    ]);
    expect(result).toMatchObject({ generated: 55, readyDrafts: 150, errors: [] });
  });

  it('retries a rate limited slot within minutes and then creates and schedules its post', async () => {
    const { service, calendar, generator, publication } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [slot(2)] });
    const generated = await generator.generate();
    generator.generate.mockReset()
      .mockRejectedValueOnce(new HttpException('AI_BUDGET_RATE_LIMITED', 429))
      .mockResolvedValueOnce(generated)
      .mockResolvedValue({ generated: [], failures: [], runId: 'next', version: 1 });

    const limited = await service.run('workspace', 'channel', 'run', 'worker');
    expect(limited).toMatchObject({ scheduled: 0, topUpPending: true, nextCheckHours: 0.25 });

    const retried = await service.run('workspace', 'channel', 'run-2', 'worker');
    expect(retried).toMatchObject({ generated: 1, scheduled: 1 });
    expect(publication.scheduleManagedPost).toHaveBeenCalledWith(
      'owner', 'channel', 'new', expect.objectContaining({ publicationSlotId: slot(2).slotId }), undefined, false,
    );
  });

  it('retries within minutes when every AI slot is busy', async () => {
    const { service, calendar, generator } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [slot(2)] });
    generator.generate.mockReset().mockRejectedValue(new ServiceUnavailableException('AI_CAPACITY_EXHAUSTED'));
    await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({
      generated: 0, topUpPending: true, nextCheckHours: 0.25,
    });
  });

  it('keeps ready drafts and reports failures without buying replacement slots in the same run', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValueOnce(98).mockResolvedValueOnce(148);
    const ready = { imageUrl: 'stored', mediaReadiness: 'READY' };
    generator.generate.mockReset()
      .mockResolvedValueOnce({
        generated: [ready, ready], failures: [
          { code: 'AI_POSTING_IMAGE_PROVIDER_FAILED' },
          { code: 'AI_POSTING_IMAGE_QUALITY_INVALID' },
        ],
        runId: 'first-batch', version: 1,
      })
      .mockResolvedValue({ generated: [], failures: [], runId: 'next', version: 1 });
    testRuns.reviewPublication.mockReset().mockImplementation((_user, _channel, run, index: number, version: number) =>
      Promise.resolve({
        version: version + 1,
        publications: Array.from({ length: index + 1 }, (_, i) => ({ savedPostId: `${run}-${i}` })),
      }));

    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate.mock.calls.map((args) => args.slice(2, 5))).toEqual([
      // One batch with saved drafts, then three empty ones end the run.
      ...Array.from({ length: 4 }, () => [10, 'AUTOMATIC', 'run']),
    ]);
    expect(result).toMatchObject({ generated: 2, readyDrafts: 148, status: 'PARTIAL', nextCheckHours: 0.25 });
  });

  it('replaces drafts that repeat a channel post with other topics in the same run', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValueOnce(145).mockResolvedValueOnce(150);
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', draftExpirationDays: 60, autopilotLastSummary: { topUpPending: true },
    });
    const ready = { imageUrl: 'stored', mediaReadiness: 'READY' };
    const repeat = { code: 'AI_POSTING_DUPLICATE_CONTENT' };
    generator.generate.mockReset()
      .mockResolvedValueOnce({ generated: [ready, ready, ready], failures: [repeat, repeat], runId: 'first', version: 1 })
      .mockRejectedValueOnce(new BadGatewayException({ code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: [repeat, repeat] }))
      .mockResolvedValueOnce({ generated: [ready, ready], failures: [], runId: 'third', version: 1 });
    testRuns.reviewPublication.mockReset().mockImplementation((_user, _channel, run, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, (_, i) => ({ savedPostId: `${run}-${i}` })) }));

    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate.mock.calls.map((args) => args[2])).toEqual([5, 2, 2]);
    expect(result).toMatchObject({ generated: 5, rejectedRepeats: 4, errors: [], status: 'COMPLETED', topUpPending: false });
  });

  it('spends at most twice the attempts on repeats and leaves the rest to the next run', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(140);
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', draftExpirationDays: 60, autopilotLastSummary: { topUpPending: true },
    });
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) => Promise.resolve({
      generated: [{ imageUrl: 'stored', mediaReadiness: 'READY' }],
      failures: Array.from({ length: count - 1 }, () => ({ code: 'AI_POSTING_DUPLICATE_CONTENT' })), runId: 'batch', version: 1,
    }));
    testRuns.reviewPublication.mockReset().mockResolvedValue({ version: 2, publications: [{ savedPostId: 'saved' }] });

    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate.mock.calls.reduce((total, args) => total + args[2], 0)).toBe(20);
    expect(result).toMatchObject({ errors: [], topUpPending: true });
  });

  it('keeps going after a wholly rejected batch so one run fills the reserve', async () => {
    const { service, prisma, calendar, generator } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(98);
    generator.generate.mockReset().mockImplementation((_u, _c, count: number) => Promise.reject(new BadGatewayException({
      code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: Array.from({ length: count }, () => ({ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' })),
    })));
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ generated: 0, topUpPending: true, nextCheckHours: 6 });
  });

  it('schedules complete editor drafts while automatic AI is disabled', async () => {
    const { service, prisma, publication, generator } = make();
    prisma.aiWorkspaceConfig.findUnique.mockResolvedValue({
      enabled: true,
      automaticEnabled: false,
    });
    prisma.telegramManagedPost.count.mockResolvedValue(1);
    prisma.telegramManagedPost.findMany.mockResolvedValue([
      { id: 'editor-draft' },
    ]);
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(result).toMatchObject({ scheduled: 1, generated: 0 });
    expect(publication.scheduleManagedPost).toHaveBeenCalledWith(
      'owner',
      'channel',
      'editor-draft',
      expect.anything(),
      undefined,
      false,
    );
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it.each([true, false])('at the monthly AI limit still schedules every ready draft (spent before the run: %s)', async (spent) => {
    const { service, prisma, publication, generator, calendar } = make();
    prisma.aiWorkspaceConfig.findUnique.mockResolvedValue({
      enabled: true, automaticEnabled: true, aiPostingUnlimited: false,
      monthlyBudget: new Prisma.Decimal('100'),
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [slot(2), slot(4)] });
    prisma.telegramManagedPost.count.mockResolvedValue(2);
    prisma.telegramManagedPost.findMany.mockImplementation(({ where, take }: { where: { id: { notIn: string[] } }; take: number }) =>
      Promise.resolve(['ready-1', 'ready-2'].filter((id) => !where.id?.notIn?.includes(id)).slice(0, take).map((id) => ({ id }))));
    Object.assign(prisma, { aiBudgetPeriod: { findUnique: jest.fn().mockResolvedValue({
      spent: new Prisma.Decimal(spent ? '99.5' : '98'), reserved: new Prisma.Decimal('0.5'),
    }) }, aiProviderConnection: { findUnique: jest.fn().mockResolvedValue(null) } });
    generator.generate.mockReset().mockRejectedValue(new ConflictException('AI_BUDGET_EXHAUSTED'));

    const result = await service.run('workspace', 'channel', 'run', 'worker');

    // Nothing waits for a generation that cannot start.
    expect(generator.generate).toHaveBeenCalledTimes(spent ? 0 : 1);
    expect(publication.scheduleManagedPost.mock.calls.map((args) => String(args[2])).sort()).toEqual(['ready-1', 'ready-2']);
    expect(result).toMatchObject({ scheduled: 2, generated: 0 });
    expect(result.errors).toContain('AI_BUDGET_OR_QUOTA');
  });

  it.each([
    ['works', null, true],
    ['waits for its plan limit', new Date('2999-01-01T00:00:00Z'), false],
    ['is not used for texts', undefined, false],
  ])('at the monthly AI limit schedules ready drafts first and generates only while the ChatGPT subscription can: it %s', async (_case, limitedUntil, generates) => {
    const { service, prisma, generator, publication, calendar } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [slot(2), slot(4)] });
    prisma.telegramManagedPost.count.mockResolvedValue(2);
    prisma.telegramManagedPost.findMany.mockImplementation(({ where, take }: { where: { id: { notIn: string[] } }; take: number }) =>
      Promise.resolve(['ready-1', 'ready-2'].filter((id) => !where.id?.notIn?.includes(id)).slice(0, take).map((id) => ({ id }))));
    let scheduledBeforeGeneration = -1;
    generator.generate.mockReset().mockImplementation(() => {
      if (scheduledBeforeGeneration < 0) scheduledBeforeGeneration = publication.scheduleManagedPost.mock.calls.length;
      return Promise.reject(new Error('SUBSCRIPTION_FAILED'));
    });
    prisma.aiWorkspaceConfig.findUnique.mockResolvedValue({
      enabled: true, automaticEnabled: true, aiPostingUnlimited: false,
      monthlyBudget: new Prisma.Decimal('100'),
    });
    Object.assign(prisma, {
      aiBudgetPeriod: { findUnique: jest.fn().mockResolvedValue({
        spent: new Prisma.Decimal('100'), reserved: new Prisma.Decimal('0'),
      }) },
      aiProviderConnection: { findUnique: jest.fn().mockResolvedValue({
        enabled: true, useForText: limitedUntil !== undefined, limitedUntil: limitedUntil ?? null,
      }) },
    });

    await service.run('workspace', 'channel', 'run', 'worker');

    expect(scheduledBeforeGeneration).toBe(generates ? 2 : -1);
    expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(2);
  });

  it('reserves slots across the calendar for fresh drafts even when older stock can fill every slot', async () => {
    const { service, prisma, generator, publication, calendar, testRuns } = make();
    const slots = [slot(1), slot(2), slot(3), slot(4)];
    calendar.occurrencesByChannels.mockResolvedValue({ channel: slots });
    prisma.telegramManagedPost.count.mockResolvedValue(102);
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce([
      { id: 'old-1' }, { id: 'old-2' },
    ]);
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) =>
      Promise.resolve({ generated: Array.from({ length: count }, () => ({ imageUrl: 'stored-image', mediaReadiness: 'READY' })),
        failures: [], runId: 'test-run', version: 1 }));
    let sequence = 0;
    testRuns.reviewPublication.mockReset().mockImplementation((_user, _channel, _run, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `new-${++sequence}` })) }));

    const report = await service.run('workspace', 'channel', 'run', 'worker');
    expect(report).toMatchObject({ scheduled: 4, errorCount: 0 });
    const placed = publication.scheduleManagedPost.mock.calls.map((call) => {
      const [, , postId, payload] = call as unknown as [string, string, string, { scheduledAt: string }];
      return [postId, payload.scheduledAt];
    });
    expect(placed.slice(0, 2)).toEqual([
      ['old-1', slots[0].scheduledAt],
      ['old-2', slots[2].scheduledAt],
    ]);
    expect(placed.slice(2).map(([, at]) => at)).toEqual([slots[1].scheduledAt, slots[3].scheduledAt]);
    expect(placed[2][0]).toMatch(/^new-/);
    expect(report.reportPostIds).toContain(placed[2][0]);
    expect(report.reportPostIds).toContain(placed[3][0]);
    expect(report.reportPostIds).toHaveLength(report.generated);
  });

  it.each([
    { override: undefined, target: 150, threshold: 100 },
    { override: 200, target: 200, threshold: 133 },
    { override: 225, target: 225, threshold: 150 },
    { override: 250, target: 250, threshold: 166 },
  ])(
    'tops stock up to $target and stays idle at $threshold',
    async ({ override, target, threshold }) => {
      const { service, prisma, calendar, generator, testRuns } = make();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
        id: 'settings',
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        configuration: { autopilotStockTarget: override },
      });
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
      let stock = 39;
      prisma.telegramManagedPost.count.mockImplementation(() =>
        Promise.resolve(stock),
      );
      generator.generate
        .mockReset()
        .mockImplementation((_user, _channel, count: number) => {
          stock += count;
          return Promise.resolve({
            generated: Array.from({ length: count }, () => ({
              imageUrl: 's',
              mediaReadiness: 'READY',
            })),
            failures: [],
            runId: 't',
            version: 1,
          });
        });
      testRuns.reviewPublication
        .mockReset()
        .mockImplementation((_u, _c, _r, index: number, version: number) => {
          return Promise.resolve({
            version: version + 1,
            publications: Array.from({ length: index + 1 }, () => ({
              savedPostId: `saved-${index}`,
            })),
          });
        });
      await expect(
        service.run('workspace', 'channel', 'run', 'worker'),
      ).resolves.toMatchObject({
        generated: target - 39,
        readyDrafts: target,
        topUpPending: false,
      });
      const batchSizes = generator.generate.mock.calls.map(
        ([, , count]) => count as number,
      );
      expect(batchSizes.reduce((sum, count) => sum + count, 0)).toBe(
        target - 39,
      );
      expect(Math.max(...batchSizes)).toBe(10);
      generator.generate.mockClear();
      await expect(
        service.run('workspace', 'channel', 'repeat', 'worker'),
      ).resolves.toMatchObject({
        generated: 0,
        readyDrafts: target,
      });
      stock = threshold;
      await expect(
        service.run('workspace', 'channel', 'run-2', 'worker'),
      ).resolves.toMatchObject({ generated: 0, scheduled: 0 });
      expect(generator.generate).not.toHaveBeenCalled();
      stock = threshold - 1;
      await expect(
        service.run('workspace', 'channel', 'run-3', 'worker'),
      ).resolves.toMatchObject({
        generated: target - threshold + 1,
        readyDrafts: target,
      });
    },
  );

  it.each([[true, 30], [false, 20]])(
    'uses the same Bot API opt-in (%s) for coverage and scheduling',
    async (autopilotScheduleViaBot, expectedDays) => {
      const { service, prisma, calendar, publication } = make();
      const settings = { id: 'settings', mode: 'AUTOPILOT', draftExpirationDays: 60 };
      prisma.telegramAiPostingSettings.findFirst
        .mockResolvedValueOnce({
          ...settings,
          configuration: { autopilotCoverageDays: 30, autopilotScheduleViaBot },
        })
        .mockResolvedValue({
          ...settings,
          configuration: { autopilotCoverageDays: 30, autopilotScheduleViaBot: !autopilotScheduleViaBot },
        });
      prisma.telegramChannel.findFirst.mockResolvedValue({
        title: 'Editorial',
        aiPostingSettings: { configuration: { autopilotScheduleViaBot: !autopilotScheduleViaBot } },
      });
      prisma.telegramManagedPost.count.mockResolvedValue(225);
      prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'draft' }]);
      const occurrence = slot(2);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [occurrence] });

      await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({
        targetCoverageDays: expectedDays,
      });
      const query = calendar.occurrencesByChannels.mock.calls[0][1] as { from: string; to: string };
      expect(Date.parse(query.to) - Date.parse(query.from)).toBe(expectedDays * 86_400_000);
      expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(1);
      expect(publication.scheduleManagedPost).toHaveBeenCalledWith(
        'owner', 'channel', 'draft', expect.objectContaining({ scheduledAt: occurrence.scheduledAt }),
        undefined, autopilotScheduleViaBot,
      );
    },
  );

  it('resumes an interrupted top-up above the restart threshold, then stops at the target', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings',
      mode: 'AUTOPILOT',
      aiMonthlyBudget: new Prisma.Decimal(20),
      draftExpirationDays: 60,
      configuration: { autopilotStockTarget: 225 },
      autopilotLastSummary: { topUpPending: true },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    let stock = 185;
    prisma.telegramManagedPost.count.mockImplementation(() =>
      Promise.resolve(stock),
    );
    generator.generate
      .mockReset()
      .mockImplementation((_user, _channel, count: number) => {
        stock += count;
        return Promise.resolve({
          generated: Array.from({ length: count }, () => ({
            imageUrl: 's',
            mediaReadiness: 'READY',
          })),
          failures: [],
          runId: 't',
          version: 1,
        });
      });
    testRuns.reviewPublication
      .mockReset()
      .mockImplementation((_u, _c, _r, index: number, version: number) =>
        Promise.resolve({
          version: version + 1,
          publications: Array.from({ length: index + 1 }, () => ({
            savedPostId: `r-${index}`,
          })),
        }),
      );
    await expect(
      service.run('workspace', 'channel', 'run', 'worker'),
    ).resolves.toMatchObject({
      generated: 40,
      readyDrafts: 225,
      topUpPending: false,
    });
  });

  it('generates exactly the requested ten drafts above the 150 cap in one batch and clears the request', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10 } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    let stock = 145;
    prisma.telegramManagedPost.count.mockImplementation(() => Promise.resolve(stock));
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) => {
      stock += count;
      return Promise.resolve({ generated: Array.from({ length: count }, () => ({ imageUrl: 's', mediaReadiness: 'READY' })),
        failures: [], runId: 't', version: 1 });
    });
    testRuns.reviewPublication.mockReset().mockImplementation((_u, _c, _r, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `b-${index}` })) }));
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(result).toMatchObject({ generated: 10, readyDrafts: 155, topUpPending: false, errors: [] });
    expect(result).not.toHaveProperty('batchRequest');
    expect(generator.generate).toHaveBeenCalledTimes(1);
    expect(generator.generate.mock.calls[0][2]).toBe(10);
    // The run is counted under the live lease before the paid call.
    expect(prisma.telegramAiPostingSettings.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ autopilotLeaseOwner: 'worker', autopilotLeaseExpiresAt: { gt: expect.any(Date) } }),
      data: { autopilotLastSummary: { batchRequest: { count: 10, runs: 1 } } },
    });
    // Every saved draft leaves the stored request, so a crash later repeats only what is missing.
    expect(prisma.telegramAiPostingSettings.updateMany.mock.calls.map(([{ data }]) => data.autopilotLastSummary).filter(Boolean).at(-1)).toEqual({});
    expect(prisma.telegramAiPostingSettings.updateMany.mock.invocationCallOrder[0])
      .toBeLessThan(generator.generate.mock.invocationCallOrder[0]);
  });

  it('does not spend on a batch request when the lease was lost before the request could be consumed', async () => {
    const { service, prisma, calendar, generator } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10 } },
    });
    prisma.telegramAiPostingSettings.updateMany.mockResolvedValue({ count: 0 });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({ status: 'STOPPED', generated: 0 });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it('replaces rejected drafts of an owner batch until ten are saved, within twice the attempts', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10 } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    let stock = 145;
    prisma.telegramManagedPost.count.mockImplementation(() => Promise.resolve(stock));
    // Only 40% of the requested drafts survive the image review.
    generator.generate.mockReset().mockImplementation((_user, _channel, count: number) => {
      const kept = Math.max(1, Math.ceil(count * 0.4));
      stock += kept;
      return Promise.resolve({
        generated: Array.from({ length: kept }, () => ({ imageUrl: 's', mediaReadiness: 'READY' })),
        failures: Array.from({ length: count - kept }, () => ({ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' })),
        runId: 't', version: 1,
      });
    });
    let saved = 0;
    testRuns.reviewPublication.mockReset().mockImplementation((_u, _c, _r, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `s-${saved++}` })) }));
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(result.generated).toBe(10);
    const attempted = generator.generate.mock.calls.reduce((sum, args) => sum + (args[2] as number), 0);
    expect(generator.generate.mock.calls.length).toBeGreaterThan(1);
    expect(attempted).toBeGreaterThanOrEqual(10);
    expect(attempted).toBeLessThanOrEqual(20);
  });

  it('spends at most twice the requested attempts when only one draft per portion survives', async () => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10 } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    generator.generate.mockReset().mockImplementation((_u, _c, count: number) => Promise.resolve({
      generated: [{ imageUrl: 's', mediaReadiness: 'READY' }],
      failures: Array.from({ length: count - 1 }, () => ({ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' })), runId: 't', version: 1,
    }));
    let saved = 0;
    testRuns.reviewPublication.mockReset().mockImplementation((_u, _c, _r, index: number, version: number) =>
      Promise.resolve({ version: version + 1, publications: Array.from({ length: index + 1 }, () => ({ savedPostId: `s-${saved++}` })) }));
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(generator.generate.mock.calls.reduce((sum, args) => sum + (args[2] as number), 0)).toBe(20);
    expect(result.generated).toBeGreaterThan(0);
    expect(result.generated).toBeLessThan(10);
  });

  it('stops an owner batch at twice the requested attempts even if every draft is rejected', async () => {
    const { service, prisma, calendar, generator } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 10 } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    generator.generate.mockReset().mockImplementation((_u, _c, count: number) => Promise.reject(new BadGatewayException({
      code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: Array.from({ length: count }, () => ({ code: 'AI_POSTING_IMAGE_QUALITY_INVALID' })),
    })));
    await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({ generated: 0, reportPostIds: [], errorCount: 10 });
    expect(generator.generate.mock.calls.reduce((sum, args) => sum + (args[2] as number), 0)).toBeLessThanOrEqual(10);
  });

  it.each([
    ['takes another topic for the last draft of an owner batch when it repeats a post', 1, { generated: 1, rejectedRepeats: 1, errors: [], errorCount: 0 }, [1, 1]],
    ['ends an owner batch of repeats at twice the requested attempts without an error', 9, { generated: 0, rejectedRepeats: 2, errors: [], errorCount: 0 }, [1, 1]],
  ])('%s', async (_, repeats, expected, portions) => {
    const { service, prisma, calendar, generator, testRuns } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings', mode: 'AUTOPILOT', aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60,
      autopilotLastSummary: { batchRequest: { count: 1 } },
    });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(145);
    generator.generate.mockReset().mockResolvedValue({ generated: [{ imageUrl: 's', mediaReadiness: 'READY' }], failures: [], runId: 't', version: 1 });
    for (let index = 0; index < repeats; index++)
      generator.generate.mockRejectedValueOnce(new BadGatewayException({
        code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: [{ code: 'AI_POSTING_DUPLICATE_CONTENT' }],
      }));
    testRuns.reviewPublication.mockReset().mockResolvedValue({ version: 2, publications: [{ savedPostId: 'saved' }] });

    await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject(expected);
    expect(generator.generate.mock.calls.map((args) => args[2] as number)).toEqual(portions);
  });

  it('waits like after an error when a run produced nothing but repeats', async () => {
    const { service, prisma, calendar, generator } = make();
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(98);
    generator.generate.mockReset().mockRejectedValue(new BadGatewayException({
      code: 'AI_POSTING_NO_DRAFTS_CREATED', failures: [{ code: 'AI_POSTING_DUPLICATE_CONTENT' }],
    }));
    await expect(service.run('workspace', 'channel', 'run', 'worker'))
      .resolves.toMatchObject({ generated: 0, rejectedRepeats: 3, errors: [], topUpPending: true, nextCheckHours: 6 });
  });

  it('keeps the daily pause of review mode when one of its drafts repeats a post', async () => {
    const { service, prisma, calendar, generator } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({ id: 'settings', mode: 'REVIEW', draftExpirationDays: 60 });
    Object.assign(prisma, { telegramAiPostingTestRun: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn(), updateMany: jest.fn() } });
    calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
    prisma.telegramManagedPost.count.mockResolvedValue(98);
    generator.generate.mockReset().mockResolvedValue({
      generated: [{ publicationIndex: 0, imageUrl: 's', mediaReadiness: 'READY' }],
      failures: [{ code: 'AI_POSTING_DUPLICATE_CONTENT' }], runId: 't', version: 1,
    });
    await expect(service.run('workspace', 'channel', 'run', 'worker'))
      .resolves.toMatchObject({ rejectedRepeats: 1, errors: [], nextCheckHours: 24 });
  });

  it('ignores a malformed batch request and a batch request in review-only mode', async () => {
    for (const [mode, summary] of [['AUTOPILOT', { batchRequest: { count: 11 } }], ['REVIEW', { batchRequest: { count: 10 } }]] as const) {
      const { service, prisma, calendar, generator } = make();
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
        id: 'settings', mode, aiMonthlyBudget: new Prisma.Decimal(20), draftExpirationDays: 60, autopilotLastSummary: summary,
      });
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
      prisma.telegramManagedPost.count.mockResolvedValue(150);
      await expect(service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({ generated: 0 });
      expect(generator.generate).not.toHaveBeenCalled();
    }
  });

  it('is idempotent: a run at stock at or above the restart threshold generates nothing', async () => {
    for (const stock of [150, 139, 100]) {
      const { service, prisma, calendar, generator } = make();
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [] });
      prisma.telegramManagedPost.count.mockResolvedValue(stock);
      await expect(service.run('workspace', 'channel', 'run', 'worker'))
        .resolves.toMatchObject({ generated: 0, scheduled: 0, errors: [] });
      expect(generator.generate).not.toHaveBeenCalled();
    }
  });

  it('fills all due vacancies from existing drafts when no generation is needed', async () => {
    const { service, prisma, generator, publication, calendar } = make();
    const slots = [slot(1), slot(2), slot(3), slot(4)];
    calendar.occurrencesByChannels.mockResolvedValue({ channel: slots });
    prisma.telegramManagedPost.count.mockResolvedValueOnce(154).mockResolvedValueOnce(150);
    prisma.telegramManagedPost.findMany.mockResolvedValueOnce(
      slots.map((_, index) => ({ id: `ready-${index + 1}` })),
    );

    await expect(service.run('workspace', 'channel', 'run', 'worker'))
      .resolves.toMatchObject({ scheduled: 4, generated: 0, readyDrafts: 150 });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(4);
  });

  it('does no generation or scheduling when inventory is full and only later slots are vacant', async () => {
    const { service, prisma, generator, publication, calendar } = make();
    prisma.telegramManagedPost.count.mockResolvedValue(150);
    calendar.occurrencesByChannels.mockResolvedValue({
      channel: [slot(1, 'CONTENT', 'OCCUPIED'), slot(11)],
    });
    const run = await service.run('workspace', 'channel', 'run', 'worker');
    expect(run).toMatchObject({
      status: 'COMPLETED',
      generated: 0,
      scheduled: 0,
      readyDrafts: 150,
      nextCheckHours: 24,
    });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(publication.scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('counts a rejected schedule as a scheduling failure, but not an over-long generated text', async () => {
    const rejected = make();
    rejected.prisma.telegramManagedPost.count.mockResolvedValue(153);
    rejected.prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'existing' }]);
    rejected.publication.scheduleManagedPost.mockRejectedValue(new Error('TELEGRAM_SCHEDULE_REJECTED'));
    await expect(rejected.service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({
      generated: 0, scheduled: 0, readyDrafts: 153,
      errors: ['PUBLICATION_FAILED'], errorCount: 1, schedulingErrorCount: 1,
    });
    expect(rejected.generator.generate).not.toHaveBeenCalled();

    const tooLong = make();
    tooLong.generator.generate.mockReset().mockRejectedValue(new Error('AI_POSTING_TELEGRAM_LENGTH'));
    await expect(tooLong.service.run('workspace', 'channel', 'run', 'worker')).resolves.toMatchObject({
      errors: ['TEXT_TOO_LONG'], errorCount: 1, schedulingErrorCount: 0,
    });
  });

  it('finishes a previously started refill after the first ten days are covered', async () => {
    const { service, prisma, calendar, publication } = make();
    const through = future(18);
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
      id: 'settings',
      mode: 'AUTOPILOT',
      aiMonthlyBudget: new Prisma.Decimal(20),
      draftExpirationDays: 60,
      autopilotLastSummary: { refillThrough: through },
    });
    prisma.telegramManagedPost.count.mockResolvedValue(160);
    prisma.telegramManagedPost.findMany.mockResolvedValue([{ id: 'existing' }]);
    calendar.occurrencesByChannels.mockResolvedValue({
      channel: [slot(1, 'CONTENT', 'OCCUPIED'), slot(13)],
    });
    const result = await service.run('workspace', 'channel', 'run', 'worker');
    expect(calendar.occurrencesByChannels).toHaveBeenCalledWith(
      'owner',
      expect.objectContaining({ to: through }),
    );
    expect(publication.scheduleManagedPost).toHaveBeenCalledTimes(1);
    expect(result.refillThrough).toBeNull();
  });

  it('stops before spending if its lease was replaced or the channel was disabled', async () => {
    const { service, prisma, generator, calendar } = make();
    prisma.telegramAiPostingSettings.findFirst.mockResolvedValue(null);
    await expect(
      service.run('workspace', 'channel', 'run', 'old'),
    ).resolves.toMatchObject({ status: 'STOPPED' });
    expect(prisma.telegramAiPostingSettings.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ...scope,
          autopilotEnabled: true,
          autopilotLeaseOwner: 'old',
          autopilotLeaseExpiresAt: { gt: expect.any(Date) },
        }),
      }),
    );
    expect(generator.generate).not.toHaveBeenCalled();
    expect(calendar.occurrencesByChannels).not.toHaveBeenCalled();
  });

  it('does not spend if the assigned publication plan has no content slots', async () => {
    const { service, prisma, generator, publication } = make();
    prisma.telegramChannelPublicationScheduleAssignment.findFirst.mockResolvedValue(
      null,
    );
    await expect(
      service.run('workspace', 'channel', 'run', 'worker'),
    ).resolves.toMatchObject({
      status: 'FAILED',
      errors: ['PUBLICATION_PLAN_REQUIRED'],
      errorCount: 1,
    });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(publication.scheduleManagedPost).not.toHaveBeenCalled();
  });

  describe('one vote post per channel day', () => {
    const FIXED_NOW = Date.parse('2027-01-05T12:00:00.000Z');
    const at = (days: number, hour: number) => {
      const date = new Date(FIXED_NOW + days * 86_400_000);
      date.setUTCHours(hour, 0, 0, 0);
      return date.toISOString();
    };
    const daySlot = (scheduledAt: string) => ({
      kind: 'CONTENT',
      state: 'AVAILABLE',
      slotId: `plan-${scheduledAt}`,
      scheduledAt,
      timezone: 'Europe/Kyiv',
    });
    const vote = { editorialMetadata: { rubric: { name: 'Обираєте наступну тему' } } };
    const plain = { editorialMetadata: { rubric: { name: 'Порада дня' } } };
    const draftRow = (id: string, modelUsage: unknown) => ({
      id, createdAt: new Date('2026-12-01T00:00:00.000Z'), aiPostingGeneration: { modelUsage },
    });
    const postRow = (status: string, scheduledAt: string, modelUsage: unknown) => ({
      status, scheduledAt: new Date(scheduledAt), aiPostingGeneration: { modelUsage },
    });

    beforeEach(() => {
      jest.useFakeTimers({
        now: FIXED_NOW,
        doNotFake: [
          'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
          'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask',
        ],
      });
    });
    afterEach(() => jest.useRealTimers());

    // Serves stock and scheduled posts the way the database filters them.
    const primeDb = (
      prisma: ReturnType<typeof make>['prisma'],
      stock: ReturnType<typeof draftRow>[],
      posts: ReturnType<typeof postRow>[] = [],
    ) => {
      prisma.telegramManagedPost.findMany.mockImplementation(({ where, take }) => {
        if (where.scheduledAt) {
          const { gte, lt } = where.scheduledAt;
          return Promise.resolve(
            posts.filter(
              (post) =>
                where.status.in.includes(post.status) &&
                post.scheduledAt >= gte &&
                post.scheduledAt < lt,
            ),
          );
        }
        return Promise.resolve(
          stock.filter(({ id }) => !where.id?.notIn?.includes(id)).slice(0, take),
        );
      });
    };
    const scheduledIds = (publication: ReturnType<typeof make>['publication']) =>
      publication.scheduleManagedPost.mock.calls.map((call) => call[2]);
    const quietGenerator = (generator: ReturnType<typeof make>['generator']) =>
      generator.generate.mockReset().mockResolvedValue({ generated: [], failures: [], runId: 'empty', version: 1 });

    it('schedules one vote and then a plain post on the same day', async () => {
      const { service, prisma, publication, calendar, generator } = make();
      primeDb(prisma, [draftRow('vote-1', vote), draftRow('vote-2', vote), draftRow('plain', plain)]);
      quietGenerator(generator);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [daySlot(at(1, 9)), daySlot(at(1, 18))] });

      await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

      expect(scheduledIds(publication)).toEqual(['vote-1', 'plain']);
    });

    it('reads past a long run of same-day votes to reach a plain post', async () => {
      const { service, prisma, publication, calendar, generator } = make();
      const votes = Array.from({ length: 10 }, (_, index) => draftRow(`vote-${index}`, vote));
      primeDb(prisma, [...votes, draftRow('plain', plain)]);
      quietGenerator(generator);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [daySlot(at(1, 9)), daySlot(at(1, 18))] });

      await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

      expect(scheduledIds(publication)).toEqual(['vote-0', 'plain']);
    });

    it('counts a vote already scheduled on that day in an earlier run', async () => {
      const { service, prisma, publication, calendar, generator } = make();
      primeDb(
        prisma,
        [draftRow('vote-1', vote), draftRow('plain', plain)],
        [postRow('SCHEDULED', at(1, 12), vote)],
      );
      quietGenerator(generator);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [daySlot(at(1, 9))] });

      await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

      expect(scheduledIds(publication)).toEqual(['plain']);
    });

    it('counts a vote published earlier today on the slot day', async () => {
      const { service, prisma, publication, calendar, generator } = make();
      // 06:00 UTC is 08:00 in Kyiv, before the 12:00 UTC run and on the slot's local day.
      primeDb(
        prisma,
        [draftRow('vote-1', vote), draftRow('plain', plain)],
        [postRow('PUBLISHED', at(0, 6), vote)],
      );
      quietGenerator(generator);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [daySlot(at(0, 18))] });

      await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

      expect(scheduledIds(publication)).toEqual(['plain']);
    });

    it('counts a vote scheduled after the refill horizon on the same local day', async () => {
      const { service, prisma, publication, calendar, generator } = make();
      // The refill window ends at 10:00 UTC on day 11; the vote sits at 18:00 UTC, the same local day.
      prisma.telegramAiPostingSettings.findFirst.mockResolvedValue({
        mode: 'AUTOPILOT',
        draftExpirationDays: 60,
        autopilotLastSummary: { refillThrough: at(11, 10) },
      });
      primeDb(
        prisma,
        [draftRow('vote-1', vote), draftRow('plain', plain)],
        [postRow('SCHEDULED', at(11, 18), vote)],
      );
      quietGenerator(generator);
      calendar.occurrencesByChannels.mockResolvedValue({ channel: [daySlot(at(11, 9))] });

      await service.run(scope.workspaceId, scope.telegramChannelId, 'run', 'worker');

      expect(scheduledIds(publication)).toEqual(['plain']);
    });
  });
});
