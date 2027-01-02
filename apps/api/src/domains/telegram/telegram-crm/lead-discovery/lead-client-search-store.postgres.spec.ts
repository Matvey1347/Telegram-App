import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { LeadContact } from '@telegram-system/shared';
import { assignLeadAudienceTag } from './lead-audience-tag';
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
