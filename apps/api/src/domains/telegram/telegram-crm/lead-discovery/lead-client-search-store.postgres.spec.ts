import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { LeadContact } from '@telegram-system/shared';
import { assignLeadAudienceTag } from './lead-audience-tag';
import { leadEligiblePreparationSources } from './lead-preparation-source-gates';
import { TelegramLeadCrmLinker } from './lead-crm-linker.service';
import {
  LeadClientSearchStore,
  type FoundClient,
} from './lead-client-search-store.service';

const database = process.env.PUBLICATION_TEST_DATABASE_URL;
if (database && !/(_qa_|_test$)/.test(new URL(database).pathname))
  throw new Error('Client search tests require a disposable database');
const DAY = 86_400_000;
const found = (extra: Partial<FoundClient> = {}): FoundClient => ({
  title: 'Школа английского',
  audience: 'EXTERNAL',
  product: 'Курс разговорного английского',
  niche: 'Образование',
  contact: '@english_sales',
  link: 'https://english.example.com/',
  pageUrl: 'https://ads.example.com/offers/1?utm=x',
  sourceUrl: 'https://ads.example.com/offers/',
  quote: 'Ищем каналы для рекламы курса',
  verified: true,
  ...extra,
});

(database ? describe : describe.skip)('client search storage', () => {
  let db: PrismaClient;
  let store: LeadClientSearchStore;
  const workspaceId = `ZZ-127-${randomUUID()}`;
  const now = new Date('2027-01-02T08:00:00Z');
  const save = (input: {
    clients?: FoundClient[];
    sources?: Array<{ url: string; title: string }>;
    checkedIds?: string[];
    at?: Date;
  }) =>
    db.$transaction((tx) =>
      store.save(tx, {
        workspaceId,
        userId: 'owner',
        clients: input.clients ?? [],
        sources: input.sources ?? [],
        checkedIds: input.checkedIds ?? [],
        now: input.at ?? now,
      }),
    );

  beforeAll(async () => {
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: database! }),
    });
    store = new LeadClientSearchStore(db as never);
    await db.workspace.create({ data: { id: workspaceId, name: 'ZZ-127' } });
  });
  beforeEach(async () => {
    await db.telegramLeadObservation.deleteMany({ where: { workspaceId } });
    await db.telegramLeadCandidate.deleteMany({ where: { workspaceId } });
    await db.telegramLeadSource.deleteMany({ where: { workspaceId } });
    await db.telegramAdvertiser.deleteMany({ where: { workspaceId } });
  });
  afterAll(async () => {
    await db.workspace.delete({ where: { id: workspaceId } });
    await db.$disconnect();
  });

  it('keeps the side, the product and the source of a new client, once', async () => {
    const first = await save({ clients: [found(), found()] });
    expect(first.added).toHaveLength(1);
    const again = await save({ clients: [found({ title: 'Другое имя' })] });
    expect(again.added).toHaveLength(0);
    const [candidate] = await db.telegramLeadCandidate.findMany({
      where: { workspaceId },
      include: { observations: { include: { source: true } } },
    });
    expect(candidate).toMatchObject({
      title: 'Школа английского',
      audience: 'EXTERNAL',
      productName: 'Курс разговорного английского',
      reviewStatus: 'PENDING',
      riskStatus: 'NEEDS_REVIEW',
    });
    expect(candidate.contacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'TELEGRAM',
          value: '@english_sales',
          role: 'SALES_CONTACT',
          confirmed: false,
        }),
        expect.objectContaining({
          type: 'WEBSITE',
          role: 'ADVERTISED_DESTINATION',
        }),
      ]),
    );
    expect(candidate.observations).toHaveLength(1);
    expect(candidate.observations[0].source).toMatchObject({
      type: 'APPROVED_EXTERNAL_SOURCE',
      normalizedKey: 'web:ads.example.com/offers',
      addedVia: 'AGENT',
      monitoringState: 'PAUSED',
    });
    // Never enters the paid analysis of monitored channels.
    expect(candidate.observations[0].processingStatus).toBe(
      'MANUAL_REVIEW_TEXT',
    );
  });

  it('skips people who are already clients and answers it cannot read', async () => {
    await db.telegramAdvertiser.create({
      data: {
        workspaceId,
        displayName: 'Уже клиент',
        telegramUsername: 'English_Sales',
      },
    });
    const result = await save({
      clients: [
        found(),
        found({ contact: 'напишите нам' }),
        found({ contact: '@other_sales', pageUrl: 'ftp://x' }),
      ],
    });
    expect(result.added).toHaveLength(0);
    expect(await db.telegramLeadCandidate.count({ where: { workspaceId } })).toBe(0);
  });

  it('looks at fruitful sources daily and at empty ones ever more rarely', async () => {
    await save({
      sources: [
        { url: 'https://ads.example.com/offers', title: 'Биржа' },
        { url: 'https://t.me/adv_market', title: 'Рынок' },
      ],
    });
    const due = (at: Date) => store.dueSources(workspaceId, at, 10);
    expect(await due(now)).toHaveLength(0);
    const tomorrow = new Date(now.getTime() + DAY);
    const both = await due(tomorrow);
    expect(both.map(({ url }) => url).sort()).toEqual([
      'https://ads.example.com/offers',
      'https://t.me/adv_market',
    ]);
    await save({
      clients: [found()],
      checkedIds: both.map(({ id }) => id),
      at: tomorrow,
    });
    const third = await due(new Date(tomorrow.getTime() + DAY));
    expect(third.map(({ url }) => url)).toEqual([
      'https://ads.example.com/offers',
    ]);
    const telegram = both.find(({ url }) => url.includes('t.me'))!;
    for (let run = 0; run < 8; run++)
      await save({ checkedIds: [telegram.id], at: tomorrow });
    const row = await db.telegramLeadSource.findUniqueOrThrow({
      where: { id: telegram.id },
    });
    expect(row.searchNextAt!.getTime() - tomorrow.getTime()).toBeLessThanOrEqual(30 * DAY);
    expect(row.searchNextAt!.getTime() - tomorrow.getTime()).toBeGreaterThan(29 * DAY);
  });

  it('never touches a source the owner added', async () => {
    const own = await db.telegramLeadSource.create({
      data: {
        workspaceId,
        type: 'TELEGRAM_CHANNEL',
        normalizedKey: 'telegram:username:adv_market',
        username: 'adv_market',
        title: 'Мой источник',
        processingReference: 'policy:own',
        monitoringState: 'ACTIVE',
        monitoringActorUserId: 'owner',
      },
    });
    await save({
      sources: [{ url: 'https://t.me/adv_market', title: 'Рынок' }],
    });
    expect(
      await db.telegramLeadSource.findMany({ where: { workspaceId } }),
    ).toEqual([own]);
  });

  const fill = (count: number, extra: Record<string, unknown>) =>
    db.telegramLeadSource.createMany({
      data: Array.from({ length: count }, (_, n) => ({
        workspaceId,
        type: 'APPROVED_EXTERNAL_SOURCE',
        normalizedKey: `web:full-${randomUUID()}`,
        url: `https://full.example.com/${n}`,
        title: `Место ${n}`,
        processingReference: 'policy:test',
        monitoringState: 'PAUSED',
        monitoringActorUserId: 'owner',
        ...extra,
      })),
    });
  const places = () => db.telegramLeadSource.count({ where: { workspaceId } });

  it('keeps a new client when there is no room for its place', async () => {
    await fill(300, { addedVia: 'AGENT', searchEmptyRuns: 1 });
    const { added, newSources } = await save({ clients: [found()] });
    expect(added).toHaveLength(1);
    // The report still names the real place.
    expect(added[0].sourceTitle).toBe('ads.example.com/offers');
    expect(newSources).toHaveLength(0);
    const observation = await db.telegramLeadObservation.findFirstOrThrow({
      where: { workspaceId },
      include: { source: true },
    });
    expect(observation.messageUrl).toBe('https://ads.example.com/offers/1?utm=x');
    expect(observation.source.normalizedKey).toBe('agent:client-search');
    expect(await store.dueSources(workspaceId, new Date(now.getTime() + 99 * DAY), 10)).toHaveLength(0);
  });

  it('gives the room of places that stay empty to new ones', async () => {
    await fill(299, { addedVia: 'AGENT' });
    await fill(1, { addedVia: 'AGENT', searchEmptyRuns: 4, title: 'Пустое' });
    const { newSources } = await save({
      sources: [
        { url: 'https://one.example.com/', title: 'Новое' },
        { url: 'https://two.example.com/', title: 'Лишнее' },
      ],
    });
    expect(newSources).toHaveLength(1);
    expect(await places()).toBe(300);
    expect(
      await db.telegramLeadSource.count({ where: { workspaceId, title: 'Пустое' } }),
    ).toBe(0);
  });

  it('does not clear away an empty place where somebody has just been found', async () => {
    await fill(299, { addedVia: 'AGENT' });
    await save({ sources: [{ url: 'https://ads.example.com/offers', title: 'Биржа' }] });
    await db.telegramLeadSource.updateMany({
      where: { workspaceId, title: 'Биржа' },
      data: { searchEmptyRuns: 5 },
    });
    const { added, newSources } = await save({
      clients: [found()],
      sources: [{ url: 'https://one.example.com/', title: 'Новое' }],
    });
    expect(added.map(({ sourceTitle }) => sourceTitle)).toEqual(['Биржа']);
    expect(newSources).toHaveLength(0);
  });

  it('puts places with clients first and leaves some room for the others', async () => {
    const long = (days: number) => new Date(now.getTime() - days * DAY);
    await fill(9, { addedVia: 'AGENT', searchNextAt: long(9), title: 'Пустое' });
    await save({
      clients: Array.from({ length: 6 }, (_, n) =>
        found({ contact: `@seller_${n}`, sourceUrl: `https://good${n}.example.com/` }),
      ),
    });
    const titles = (await store.dueSources(workspaceId, new Date(now.getTime() + DAY), 6)).map(
      ({ title }) => title,
    );
    expect(titles.filter((title) => title.startsWith('good'))).toHaveLength(4);
    expect(titles.filter((title) => title === 'Пустое')).toHaveLength(2);
    await db.telegramLeadSource.deleteMany({ where: { workspaceId, title: 'Пустое' } });
    expect(
      await store.dueSources(workspaceId, new Date(now.getTime() + DAY), 6),
    ).toHaveLength(6);
  });

  it('keeps the answer with a seen contact when both searches name one client', async () => {
    const { added } = await save({
      clients: [found(), found({ title: 'Без проверки', verified: false })],
    });
    expect(added[0].record).toMatchObject({ title: 'Школа английского', verified: true });
  });

  it('never takes a workspace over the limit of 1000 sources', async () => {
    await fill(998, {});
    const { added } = await save({
      clients: [found(), found({ contact: '@second_one', sourceUrl: 'https://b.example.com/' })],
      sources: [{ url: 'https://c.example.com/', title: 'Ещё' }],
    });
    expect(added).toHaveLength(2);
    expect(await places()).toBe(1000);
  });

  it('keeps a client in a full workspace without stopping the qualification of leads', async () => {
    await fill(1000, {});
    expect((await save({ clients: [found()] })).added).toHaveLength(1);
    const eligible = () =>
      leadEligiblePreparationSources(
        db as never,
        { assertProcessing: () => undefined } as never,
        workspaceId,
      );
    expect((await eligible()).length).toBeGreaterThanOrEqual(1000);
    await fill(1, {});
    expect(await eligible()).toHaveLength(0);
  });

  it('does not clear away an empty place somebody has set up', async () => {
    await fill(299, { addedVia: 'AGENT' });
    await fill(1, { addedVia: 'AGENT', searchEmptyRuns: 9, title: 'Настроено' });
    const own = await db.telegramLeadSource.findFirstOrThrow({
      where: { workspaceId, title: 'Настроено' },
    });
    await db.telegramLeadAutoConfig.create({ data: { workspaceId, sourceId: own.id } });
    const { newSources } = await save({
      sources: [{ url: 'https://one.example.com/', title: 'Новое' }],
    });
    expect(newSources).toHaveLength(0);
    expect(await db.telegramLeadSource.count({ where: { id: own.id } })).toBe(1);
  });

  it('leaves the numbers of a monitored source alone when a client is found there', async () => {
    const own = await db.telegramLeadSource.create({
      data: {
        workspaceId,
        type: 'TELEGRAM_CHANNEL',
        normalizedKey: 'telegram:username:adv_market',
        username: 'adv_market',
        title: 'Мой источник',
        processingReference: 'policy:own',
        monitoringState: 'ACTIVE',
        monitoringActorUserId: 'owner',
      },
    });
    const { added } = await save({
      clients: [found({ sourceUrl: 'https://t.me/s/adv_market' })],
    });
    expect(added[0].sourceTitle).toBe('Мой источник');
    expect(
      await db.telegramLeadObservation.count({ where: { sourceId: own.id } }),
    ).toBe(0);
  });

  it('comes back to the same section of a site, without the marks of a visit', async () => {
    const { newSources } = await save({
      sources: [
        { url: 'https://forum.example.com/view.php?f=5&utm_source=a', title: 'Пять' },
        { url: 'https://forum.example.com/view.php?fbclid=1&f=5', title: 'Пять снова' },
        { url: 'https://forum.example.com/view.php?f=9', title: 'Девять' },
      ],
    });
    expect(newSources).toHaveLength(2);
    const due = await store.dueSources(workspaceId, new Date(now.getTime() + DAY), 10);
    expect(due.map(({ url }) => url).sort()).toEqual([
      'https://forum.example.com/view.php?f=5',
      'https://forum.example.com/view.php?f=9',
    ]);
  });

  it('knows a lead by any of its contacts and our own channel by its link', async () => {
    await db.telegramLeadCandidate.create({
      data: {
        workspaceId,
        identityKey: 'telegram-channel:1',
        title: 'Из мониторинга',
        contacts: [{ type: 'TELEGRAM', value: '@english_sales', role: 'SALES_CONTACT' }],
        risks: [],
        reviewHistory: [],
        expiresAt: new Date(now.getTime() + DAY),
      },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Наш канал', username: 'Our_Channel' },
    });
    const { added } = await save({
      clients: [found(), found({ contact: '@our_manager', link: 'https://t.me/our_channel' })],
    });
    expect(added).toHaveLength(0);
    await db.telegramChannel.delete({ where: { id: channel.id } });
  });

  it('makes a CRM client with the side, the product and the place it was found', async () => {
    const tag = await db.telegramAdvertiserTag.create({
      data: { workspaceId, name: 'Свои', audienceKey: 'внут' },
    });
    await save({
      clients: [found({ audience: 'INTERNAL', link: 'https://t.me/english_daily' })],
    });
    const row = await db.telegramLeadCandidate.update({
      where: {
        workspaceId_identityKey: {
          workspaceId,
          identityKey: 'telegram:@english_sales',
        },
      },
      data: { reviewStatus: 'APPROVED' },
    });
    const linker = new TelegramLeadCrmLinker({
      require: () => Promise.resolve({ workspaceId, memberId: null }),
      scope: () => Promise.resolve({}),
    } as never);
    const contacts = (row.contacts as unknown as LeadContact[]).map(
      (contact) => ({ ...contact, confirmed: contact.role === 'SALES_CONTACT' }),
    );
    const id = await db.$transaction((tx) =>
      linker.link(tx, null as never, workspaceId, row, contacts, {
        revision: 1,
        action: 'CREATE_CLIENT',
      }),
    );
    const client = await db.telegramAdvertiser.findUniqueOrThrow({
      where: { id },
      include: { tags: true },
    });
    expect(client.telegramUsername).toBe('english_sales');
    expect(client.description).toBe(
      'Продукт: Курс разговорного английского\nГде найден: https://ads.example.com/offers/1?utm=x',
    );
    expect(client.tags.map(({ tagId }) => tagId)).toEqual([tag.id]);
    await db.telegramAdvertiserTag.delete({ where: { id: tag.id } });
  });

  it('puts the CRM tag of the side on a client without one', async () => {
    const [external, internal] = await Promise.all(
      ['внеш', 'внут'].map((audienceKey) =>
        db.telegramAdvertiserTag.create({
          data: { workspaceId, name: audienceKey, audienceKey },
        }),
      ),
    );
    const client = await db.telegramAdvertiser.create({
      data: { workspaceId, displayName: 'Клиент' },
    });
    const tags = async () =>
      (
        await db.telegramAdvertiserTagAssignment.findMany({
          where: { advertiserId: client.id },
        })
      ).map(({ tagId }) => tagId);
    await db.$transaction((tx) =>
      assignLeadAudienceTag(tx, workspaceId, client.id, 'EXTERNAL'),
    );
    expect(await tags()).toEqual([external.id]);
    await db.$transaction((tx) =>
      assignLeadAudienceTag(tx, workspaceId, client.id, 'INTERNAL'),
    );
    expect(await tags()).toEqual([external.id]);
    expect(internal.id).not.toBe(external.id);
  });
});
