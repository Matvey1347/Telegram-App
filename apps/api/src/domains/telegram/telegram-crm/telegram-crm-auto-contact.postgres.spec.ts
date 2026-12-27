import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { TelegramCrmSalesWorkflowService } from './telegram-crm-sales-workflow.service';

const database = process.env.CRM_AUTO_CONTACT_TEST_DATABASE_URL;
if (database) {
  const target = new URL(database);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) || !/_test$/.test(target.pathname)) {
    throw new Error('Auto-contact tests require a disposable local test database');
  }
}

(database ? describe : describe.skip)('first change to a conversation without a client', () => {
  const workspaceId = randomUUID();
  const accountId = randomUUID();
  const userId = randomUUID();
  let db: PrismaClient;
  let service: TelegramCrmSalesWorkflowService;

  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: database! }) });
    await db.workspace.create({ data: { id: workspaceId, name: 'Auto-contact test' } });
    await db.user.create({ data: { id: userId, name: 'Test', email: `${userId}@example.invalid`, passwordHash: 'test' } });
    await db.telegramUserAccountIntegration.create({ data: {
      id: accountId, workspaceId, label: 'Test', apiId: '1',
      apiHashEncrypted: 'x', apiHashIv: 'x', apiHashAuthTag: 'x',
    } });
    const authorization = {
      require: async () => ({ workspaceId, memberId: null }),
      scope: async () => ({}),
      can: async () => true,
    };
    service = new TelegramCrmSalesWorkflowService(db as never, authorization as never, { emit: () => undefined } as never);
  });

  afterAll(async () => {
    await db.workspace.deleteMany({ where: { id: workspaceId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  it('creates one linked client and saves the requested status', async () => {
    const peer = await db.telegramCrmPeer.create({ data: { workspaceId, telegramUserId: randomUUID(), firstName: 'Test' } });
    const chat = await db.telegramCrmConversation.create({ data: {
      workspaceId, telegramCrmPeerId: peer.id, mtprotoAccountId: accountId, telegramDialogId: peer.telegramUserId,
    } });
    const result = await service.setStatus(userId, chat.id, { manualStatus: 'VIP' });
    expect(result.contactId).toBeTruthy();
    expect(result.manualStatus).toBe('VIP');
    expect(await db.telegramCrmPeer.findUniqueOrThrow({ where: { id: peer.id } })).toMatchObject({ contactId: result.contactId });
    expect(await db.telegramAdvertiser.count({ where: { workspaceId } })).toBe(1);
  });
});
