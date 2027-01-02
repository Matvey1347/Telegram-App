import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { PromosService } from './promos.service';

const url = process.env.PROMO_TEST_DATABASE_URL;
(url ? describe : describe.skip)('promo client in PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let user: string;
  let service: PromosService;
  const advertiser = (ownerWorkspaceId: string, displayName: string) =>
    db.telegramAdvertiser.create({
      data: { workspaceId: ownerWorkspaceId, displayName },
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
    workspaceId = (
      await db.workspace.create({ data: { name: `promo-${randomUUID()}` } })
    ).id;
    otherWorkspaceId = (
      await db.workspace.create({ data: { name: `promo-${randomUUID()}` } })
    ).id;
    user = (
      await db.user.create({
        data: {
          name: 'Promo client fixture',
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
  });
  afterAll(async () => {
    for (const id of [workspaceId, otherWorkspaceId])
      if (id) await db.workspace.delete({ where: { id } });
    if (user) await db.user.delete({ where: { id: user } });
    await db?.$disconnect();
  });

  it('saves the chosen client and returns the name and the photo for the card', async () => {
    const client = await advertiser(workspaceId, 'Dima Zalivy');
    await db.telegramCrmPeer.create({
      data: {
        workspaceId,
        telegramUserId: `${Date.now()}`,
        contactId: client.id,
        photoUrl: 'https://cdn.test/dima.jpg',
      },
    });
    const created = await service.create(user, {
      title: 'Creative for Dima',
      isClient: true,
      advertiserId: client.id,
      assignedMemberId: null,
    });
    expect(created.advertiser).toEqual({
      id: client.id,
      displayName: 'Dima Zalivy',
      photoUrl: 'https://cdn.test/dima.jpg',
    });
    const page = await service.findAll(user, { search: 'dima zal' });
    expect(page.items.map((item) => item.id)).toEqual([created.id]);
    expect(page.items[0].advertiser?.photoUrl).toBe(
      'https://cdn.test/dima.jpg',
    );
  });

  it("returns the client's own photo when no CRM peer is linked", async () => {
    const client = await advertiser(workspaceId, 'Photo without peer');
    const own = 'data:image/webp;base64,AAAA';
    await db.telegramAdvertiser.update({
      where: { id: client.id },
      data: { telegramPhotoUrl: own },
    });
    const created = await service.create(user, {
      title: 'Own photo',
      isClient: true,
      advertiserId: client.id,
      assignedMemberId: null,
    });
    expect(created.advertiser?.photoUrl).toBe(own);
    const page = await service.findAll(user, { search: 'photo without' });
    expect(page.items[0].advertiser?.photoUrl).toBe(own);
  });

  it('leaves the client empty when none is chosen and clears it on request', async () => {
    const client = await advertiser(workspaceId, 'Optional client');
    const created = await service.create(user, {
      title: 'No client',
      isClient: true,
      assignedMemberId: null,
    });
    expect(created.advertiser).toBeNull();
    const linked = await service.update(user, created.id, {
      advertiserId: client.id,
    });
    expect(linked.advertiser?.id).toBe(client.id);
    const renamed = await service.update(user, created.id, { title: 'Still' });
    expect(renamed.advertiser?.id).toBe(client.id);
    const cleared = await service.update(user, created.id, {
      advertiserId: null,
    });
    expect(cleared.advertiser).toBeNull();
  });

  it("refuses another workspace's client on create and on update", async () => {
    const foreign = await advertiser(otherWorkspaceId, 'Foreign client');
    await expect(
      service.create(user, {
        title: 'Foreign',
        isClient: true,
        advertiserId: foreign.id,
        assignedMemberId: null,
      }),
    ).rejects.toThrow('Client not found');
    const own = await service.create(user, {
      title: 'Own',
      isClient: true,
      assignedMemberId: null,
    });
    await expect(
      service.update(user, own.id, { advertiserId: foreign.id }),
    ).rejects.toThrow('Client not found');
    expect(await db.promo.count({ where: { advertiserId: foreign.id } })).toBe(
      0,
    );
  });

  it('keeps the promo when its client is deleted', async () => {
    const client = await advertiser(workspaceId, 'Short-lived');
    const created = await service.create(user, {
      title: 'Outlives the client',
      isClient: true,
      advertiserId: client.id,
      assignedMemberId: null,
    });
    await db.telegramAdvertiser.delete({ where: { id: client.id } });
    const row = await service.findOne(user, created.id);
    expect(row.advertiser).toBeNull();
    expect(row.title).toBe('Outlives the client');
  });
});
