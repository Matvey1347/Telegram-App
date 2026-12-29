import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramCrmPeerService } from './telegram-crm-peer.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('manual CRM peer attachment on PostgreSQL', () => {
  let prisma: PrismaClient;
  const marker = `ZZ-184-${randomUUID()}`;
  let workspaceId: string;
  let userId: string;
  let contactId: string;

  beforeAll(async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString!).hostname)) throw new Error('Requires disposable localhost PostgreSQL');
    prisma = testPrismaClient({ adapter: new PrismaPg({ connectionString: connectionString! }) });
    const workspace = await prisma.workspace.create({ data: { name: marker } });
    const user = await prisma.user.create({ data: { email: `${marker}@example.invalid`, name: marker, passwordHash: marker } });
    const contact = await prisma.telegramAdvertiser.create({ data: { workspaceId: workspace.id, displayName: marker } });
    workspaceId = workspace.id; userId = user.id; contactId = contact.id;
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.telegramCrmPeer.deleteMany({ where: { workspaceId } });
    await prisma.telegramAdvertiserActivity.deleteMany({ where: { workspaceId } });
    await prisma.telegramAdvertiser.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('rolls back the peer if the audit fails and records a later confirmation once', async () => {
    const service = new TelegramCrmPeerService(prisma as never, { require: jest.fn().mockResolvedValue({ workspaceId }) } as never);
    const dto = { telegramUserId: marker, contactId };
    await expect(service.upsert(`${marker}-missing-user`, dto, { manualAttach: true })).rejects.toThrow();
    expect(await prisma.telegramCrmPeer.count({ where: { workspaceId, telegramUserId: marker } })).toBe(0);
    await service.upsert(userId, dto, { manualAttach: true });
    await service.upsert(userId, dto, { manualAttach: true });
    expect(await prisma.telegramCrmPeer.count({ where: { workspaceId, telegramUserId: marker, contactId } })).toBe(1);
    expect(await prisma.telegramAdvertiserActivity.count({ where: { workspaceId, advertiserId: contactId, type: 'CONTACT_ADDED' } })).toBe(1);
  });
});
