import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { assertPlacementChoices } from '../../telegram/telegram-ad-sales/telegram-ad-sales-placement-choices';
import { PromosService } from './promos.service';
import { createLeadType, listLeadCatalog } from './promo-lead-catalog';
import { lockLeadTypes } from './promo-leads';

const url = process.env.PROMO_TEST_DATABASE_URL;
(url ? describe : describe.skip)('leads creatives in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let user: string;
  let dima: string;
  let olya: string;
  let service: PromosService;
  const client = async (displayName: string) =>
    (await db.telegramAdvertiser.create({ data: { workspaceId, displayName } }))
      .id;
  const create = (title: string, rest: Record<string, unknown>) =>
    service.create(user, { title, isLeads: true, ...rest });
  const titles = async (query: Record<string, string>) =>
    (await service.findAll(user, query)).items.map((item) => item.title).sort();
  const sell = (advertiserId: string | null, ...promoIds: string[]) =>
    assertPlacementChoices(
      db,
      workspaceId,
      advertiserId,
      promoIds.map((promoId) => ({ promoId })),
    );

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
    workspaceId = (
      await db.workspace.create({ data: { name: `leads-${randomUUID()}` } })
    ).id;
    otherWorkspaceId = (
      await db.workspace.create({ data: { name: `leads-${randomUUID()}` } })
    ).id;
    user = (
      await db.user.create({
        data: {
          name: 'Leads creative fixture',
          email: `${randomUUID()}@example.invalid`,
          passwordHash: 'unused',
        },
      })
    ).id;
    service = new PromosService(
      db as never,
      {
        resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
        resolveAssignedMemberId: () =>
          Promise.resolve({ workspaceId, assignedMemberId: null }),
      } as never,
      {} as never,
    );
    dima = await client('Dima');
    olya = await client('Olya');
  });
  afterAll(async () => {
    for (const id of [workspaceId, otherWorkspaceId])
      if (id) await db.workspace.delete({ where: { id } });
    if (user) await db.user.delete({ where: { id: user } });
    await db?.$disconnect();
  });
  afterEach(async () => {
    await db.promo.deleteMany({ where: { workspaceId } });
    await db.promoLeadType.deleteMany({
      where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
    });
    await db.icon.deleteMany({
      where: { workspaceId: { in: [workspaceId, otherWorkspaceId] } },
    });
  });

  it('needs a type or a client', async () => {
    await expect(create('Nobody', {})).rejects.toThrow(
      'A leads creative needs a type or a client',
    );
    await expect(create('Blank', { leadTypes: ['  '] })).rejects.toThrow(
      'A leads creative needs a type or a client',
    );
    await expect(
      create('Pinned', { advertiserId: dima }),
    ).resolves.toMatchObject({ isLeads: true, leadTypes: [] });
  });

  it('keeps standalone lead types inside their own workspace', async () => {
    await service.createLeadType(user, { name: 'Каталог без креатива' });
    await createLeadType(db, otherWorkspaceId, { name: 'Чужой тип' });
    expect(await service.leadTypes(user)).toContain('Каталог без креатива');
    expect(await service.leadTypes(user)).not.toContain('Чужой тип');
    expect(await listLeadCatalog(db, otherWorkspaceId)).toEqual([
      { name: 'Чужой тип', iconId: null, color: null, iconPresentation: null },
    ]);
    await expect(
      service.createLeadType(user, { name: 'КАТАЛОГ БЕЗ КРЕАТИВА' }),
    ).resolves.toMatchObject({ name: 'Каталог без креатива' });
  });

  it('persists type color and keeps updates within the workspace', async () => {
    await service.createLeadType(user, {
      name: 'Путешествия',
      color: '#3b82f6',
    });
    await service.updateLeadType(user, {
      name: 'ПУТЕШЕСТВИЯ',
      color: '#ef4444',
    });
    expect(await listLeadCatalog(db, workspaceId)).toContainEqual({
      name: 'Путешествия',
      iconId: null,
      color: '#ef4444',
      iconPresentation: null,
    });
    expect(await listLeadCatalog(db, otherWorkspaceId)).toEqual([]);
    await expect(
      service.updateLeadType(user, { name: 'Чужой тип', color: '#ef4444' }),
    ).rejects.toThrow('Type not found');
  });

  it('renames a type and preserves its promo assignments within the workspace', async () => {
    await service.createLeadType(user, {
      name: 'Путешествия',
      color: '#3b82f6',
    });
    const promo = await create('Travel promo', {
      leadTypes: ['Путешествия', 'Спорт'],
    });
    await createLeadType(db, otherWorkspaceId, { name: 'Путешествия' });
    await service.updateLeadType(user, {
      name: 'Путешествия',
      newName: 'Поездки',
    });
    expect((await service.findOne(user, promo.id)).leadTypes).toEqual([
      'Поездки',
      'Спорт',
    ]);
    expect(
      await titles({ isLeads: 'true', leadType: 'Путешествия' }),
    ).toContain('Travel promo');
    expect(await listLeadCatalog(db, workspaceId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Поездки', color: '#3b82f6' }),
      ]),
    );
    expect(await listLeadCatalog(db, otherWorkspaceId)).toEqual([
      {
        name: 'Путешествия',
        iconId: null,
        color: null,
        iconPresentation: null,
      },
    ]);
  });

  it('rejects a conflicting type name without changing the catalog or promo', async () => {
    await service.createLeadType(user, {
      name: 'Путешествия',
      color: '#3b82f6',
    });
    await service.createLeadType(user, { name: 'Спорт' });
    const promo = await create('Travel promo', { leadTypes: ['Путешествия'] });
    await expect(
      service.updateLeadType(user, {
        name: 'Путешествия',
        newName: 'СПОРТ',
        color: '#ef4444',
      }),
    ).rejects.toThrow('Type name already exists');
    expect((await service.findOne(user, promo.id)).leadTypes).toEqual([
      'Путешествия',
    ]);
    expect(await listLeadCatalog(db, workspaceId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Путешествия', color: '#3b82f6' }),
      ]),
    );
  });

  it('keeps stale drafts attached when a type is renamed', async () => {
    await service.createLeadType(user, { name: 'Путешествия' });
    await service.updateLeadType(user, {
      name: 'Путешествия',
      newName: 'Поездки',
    });
    const promo = await create('Stale draft', { leadTypes: ['ПУТЕШЕСТВИЯ'] });
    expect(promo.leadTypes).toEqual(['Поездки']);
    expect(await service.leadTypes(user)).toEqual(['Поездки']);
    expect(
      await service.createLeadType(user, { name: 'ПУТЕШЕСТВИЯ' }),
    ).toMatchObject({ name: 'Поездки' });
    expect(await service.leadTypes(user)).toEqual(['Поездки']);
    await service.createLeadType(user, { name: 'Спорт' });
    await expect(
      service.updateLeadType(user, { name: 'Спорт', newName: 'ПУТЕШЕСТВИЯ' }),
    ).rejects.toThrow('Type name already exists');
    await service.updateLeadType(user, {
      name: 'Поездки',
      newName: 'Путешествия',
    });
    expect(await service.leadTypes(user)).toEqual(['Путешествия', 'Спорт']);
  });

  it('keeps concurrent promo creation attached to a renamed type', async () => {
    await service.createLeadType(user, { name: 'Путешествия' });
    const [promo] = await Promise.all([
      create('Concurrent draft', { leadTypes: ['Путешествия'] }),
      service.updateLeadType(user, { name: 'Путешествия', newName: 'Поездки' }),
    ]);
    expect((await service.findOne(user, promo.id)).leadTypes).toEqual([
      'Поездки',
    ]);
    expect(await service.leadTypes(user)).toEqual(['Поездки']);
  });

  it('serializes promo updates with catalog renames', async () => {
    await service.createLeadType(user, { name: 'Путешествия' });
    const promo = await create('Concurrent update', { leadTypes: ['Спорт'] });
    let release!: () => void;
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const transaction = db.$transaction(async (tx) => {
      await lockLeadTypes(tx, workspaceId);
      locked();
      await hold;
    });
    await ready;
    const update = service.update(user, promo.id, {
      leadTypes: ['Путешествия'],
    });
    const completedWhileLocked = await Promise.race([
      update.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 200)),
    ]);
    release();
    await transaction;
    await update;
    expect(completedWhileLocked).toBe(false);
    await service.updateLeadType(user, {
      name: 'Путешествия',
      newName: 'Поездки',
    });
    expect((await service.findOne(user, promo.id)).leadTypes).toEqual([
      'Поездки',
    ]);
  });

  it('deduplicates old and new names in a stale draft', async () => {
    await service.createLeadType(user, { name: 'Путешествия' });
    await service.updateLeadType(user, {
      name: 'Путешествия',
      newName: 'Поездки',
    });
    const promo = await create('Stale names', {
      leadTypes: ['Путешествия', 'Поездки'],
    });
    expect(promo.leadTypes).toEqual(['Поездки']);
  });

  it('keeps the existing color when editing only the icon', async () => {
    await service.createLeadType(user, {
      name: 'Путешествия',
      color: '#3b82f6',
    });
    await service.updateLeadType(user, { name: 'Путешествия', iconId: null });
    expect(await listLeadCatalog(db, workspaceId)).toContainEqual({
      name: 'Путешествия',
      iconId: null,
      color: '#3b82f6',
      iconPresentation: null,
    });
  });

  it('rejects foreign icons and accepts duplicate concurrent creates', async () => {
    const icon = await db.icon.create({
      data: {
        workspaceId: otherWorkspaceId,
        type: 'emoji',
        name: 'foreign',
        emoji: '🚀',
      },
    });
    await expect(
      service.createLeadType(user, { name: 'Чужой значок', iconId: icon.id }),
    ).rejects.toThrow('Icon not found');
    const results = await Promise.allSettled([
      service.createLeadType(user, { name: 'Параллельный' }),
      service.createLeadType(user, { name: 'ПАРАЛЛЕЛЬНЫЙ' }),
    ]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(
      2,
    );
    expect(results.filter((item) => item.status === 'rejected')).toHaveLength(
      0,
    );
  });

  it('keeps a legacy type unchanged on duplicate creation and allows explicit editing', async () => {
    const promo = await create('Legacy icon fixture', {
      leadTypes: ['Старый значок'],
    });
    const icon = await db.icon.create({
      data: {
        workspaceId,
        type: 'emoji',
        name: 'legacy-icon',
        emoji: '🚀',
      },
    });
    const first = await service.createLeadType(user, {
      name: ' СТАРЫЙ ЗНАЧОК ',
      iconId: icon.id,
    });
    expect(first.iconId).toBeNull();
    await service.updateLeadType(user, {
      name: 'Старый значок',
      iconId: icon.id,
    });
    const second = await service.createLeadType(user, {
      name: 'старый значок',
    });
    expect(second.id).toBe(first.id);
    expect(await listLeadCatalog(db, workspaceId)).toContainEqual({
      name: 'Старый значок',
      iconId: icon.id,
      iconPresentation: { type: 'unicode', value: '🚀', name: 'legacy-icon' },
      color: null,
    });
    await db.promo.delete({ where: { id: promo.id } });
    await db.promoLeadType.delete({ where: { id: first.id } });
    await db.icon.delete({ where: { id: icon.id } });
  });

  it('is never also a client promo', async () => {
    await expect(
      create('Both', { isClient: true, advertiserId: dima }),
    ).rejects.toThrow('either a client promo or a leads creative');
  });

  it('keeps the workspace list of types, each written one way', async () => {
    await create('One', { leadTypes: [' Кулинария ', 'кулинария', 'Спорт'] });
    const second = await create('Two', { leadTypes: ['СПОРТ', 'Юмор'] });
    expect(second.leadTypes).toEqual(['Спорт', 'Юмор']);
    await expect(service.leadTypes(user)).resolves.toEqual([
      'Кулинария',
      'Спорт',
      'Юмор',
    ]);
  });

  it('checks the rule against what an edit leaves behind', async () => {
    const promo = await create('Typed', { leadTypes: ['Спорт'] });
    await expect(
      service.update(user, promo.id, { leadTypes: [] }),
    ).rejects.toThrow('needs a type or a client');
    await expect(
      service.update(user, promo.id, { isLeads: false }),
    ).resolves.toMatchObject({ isLeads: false, leadTypes: [] });
  });

  it('keeps a type or a client when two edits each take one away', async () => {
    for (let round = 0; round < 8; round++) {
      const promo = await create(`Race ${round}`, {
        advertiserId: dima,
        leadTypes: ['Спорт'],
      });
      const results = await Promise.allSettled([
        service.update(user, promo.id, { advertiserId: null }),
        service.update(user, promo.id, { leadTypes: [] }),
      ]);
      const stored = await db.promo.findUniqueOrThrow({
        where: { id: promo.id },
      });
      expect(Boolean(stored.advertiserId) || stored.leadTypes.length > 0).toBe(
        true,
      );
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    }
  });

  it('keeps leads creatives in their own category', async () => {
    await create('Leads', { leadTypes: ['Спорт'] });
    await service.create(user, { title: 'Usual' });
    await expect(titles({ isClient: 'false' })).resolves.toEqual(['Usual']);
    await expect(titles({ isLeads: 'true' })).resolves.toEqual(['Leads']);
  });

  it('offers a client their own creatives and the unpinned ones', async () => {
    await create('Free', { leadTypes: ['Спорт'] });
    await create('Dima only', { advertiserId: dima });
    await create('Olya only', { advertiserId: olya });
    await expect(
      titles({ isLeads: 'true', forAdvertiserId: dima }),
    ).resolves.toEqual(['Dima only', 'Free']);
  });

  it('filters a paginated library by exact client or lead type', async () => {
    await service.create(user, {
      title: 'Client Dima',
      isClient: true,
      advertiserId: dima,
    });
    await service.create(user, {
      title: 'Client Olya',
      isClient: true,
      advertiserId: olya,
    });
    await create('Leads sports', { leadTypes: ['Спорт', 'Юмор'] });
    await create('Leads cooking', { leadTypes: ['Кулинария'] });
    const exactClient = await service.findAll(user, {
      isClient: 'true',
      advertiserId: dima,
      search: 'Client',
      pageSize: 1,
    });
    expect(exactClient.items.map((item) => item.title)).toEqual([
      'Client Dima',
    ]);
    expect(exactClient.pagination.totalItems).toBe(1);
    const exactType = await service.findAll(user, {
      isLeads: 'true',
      leadType: 'Юмор',
      search: 'Leads',
      pageSize: 1,
    });
    expect(exactType.items.map((item) => item.title)).toEqual(['Leads sports']);
    expect(exactType.pagination.totalItems).toBe(1);
  });

  it("refuses another client's creative and anything that is not one", async () => {
    const free = await create('Free', { leadTypes: ['Спорт'] });
    const own = await create('Own', { advertiserId: dima });
    const usual = await service.create(user, { title: 'Usual' });
    const refused = 'This creative cannot be used for this client';
    await expect(sell(dima, free.id, own.id, own.id)).resolves.toBeUndefined();
    await expect(sell(null, free.id)).resolves.toBeUndefined();
    await expect(sell(olya, own.id)).rejects.toThrow(refused);
    await expect(sell(null, own.id)).rejects.toThrow(refused);
    await expect(sell(dima, usual.id)).rejects.toThrow(refused);
    const foreign = await db.promo.create({
      data: {
        workspaceId: otherWorkspaceId,
        title: 'Foreign',
        text: '',
        isLeads: true,
        leadTypes: ['Спорт'],
      },
    });
    await expect(sell(dima, foreign.id)).rejects.toThrow(refused);
    await service.setArchived(user, free.id, true);
    await expect(sell(dima, free.id)).rejects.toThrow(refused);
  });

  it('keeps "no post" until a post comes, also when both come at once', async () => {
    const plan = async (id: string) =>
      (await service.findOne(user, id)).postPlan;
    const empty = await service.create(user, {
      title: 'Empty',
      postPlan: 'NONE',
    });
    expect(empty.postPlan).toBe('NONE');
    await service.update(user, empty.id, { title: 'Renamed' });
    expect(await plan(empty.id)).toBe('NONE');
    for (let round = 0; round < 5; round += 1) {
      const { id } = await service.create(user, { title: 'Raced' });
      await Promise.all([
        service.update(user, id, { postPlan: 'NONE' }),
        service.update(user, id, { text: 'Post' }),
      ]);
      expect(await plan(id)).toBeNull();
    }
  });
});
