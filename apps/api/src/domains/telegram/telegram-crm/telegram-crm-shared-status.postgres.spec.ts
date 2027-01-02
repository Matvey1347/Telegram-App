import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TelegramCrmSalesWorkflowService } from './telegram-crm-sales-workflow.service';
import { TelegramCrmConversationService } from './telegram-crm-conversation.service';

const database = process.env.PUBLICATION_TEST_DATABASE_URL;
(database ? describe : describe.skip)('shared CRM status on PostgreSQL', () => {
  let prisma: PrismaClient;
  let workspaceId: string;
  let userId: string;
  let accountId: string;
  beforeAll(async () => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(database!).hostname)
    )
      throw new Error('Requires disposable local PostgreSQL');
    prisma = testPrismaClient({
      adapter: new PrismaPg({ connectionString: database! }),
    });
    workspaceId = (
      await prisma.workspace.create({
        data: { name: `shared-${randomUUID()}` },
      })
    ).id;
    userId = (
      await prisma.user.create({
        data: {
          name: 'Test',
          email: `${randomUUID()}@example.invalid`,
          passwordHash: 'test',
        },
      })
    ).id;
    accountId = (
      await prisma.telegramUserAccountIntegration.create({
        data: {
          workspaceId,
          label: 'Test',
          apiId: '1',
          apiHashEncrypted: 'x',
          apiHashIv: 'x',
          apiHashAuthTag: 'x',
        },
      })
    ).id;
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.telegramCrmConversation.deleteMany({ where: { workspaceId } });
    await prisma.telegramCrmPeer.deleteMany({ where: { workspaceId } });
    await prisma.telegramAdvertiserActivity.deleteMany({
      where: { workspaceId },
    });
    await prisma.telegramAdvertiser.deleteMany({ where: { workspaceId } });
    await prisma.workspace.delete({ where: { id: workspaceId } });
    await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('moves only the selected person to Leads and leaves their namesake unchanged', async () => {
    const contact = await prisma.telegramAdvertiser.create({
      data: {
        workspaceId,
        displayName: 'Dima',
        manualSalesStatus: 'INTERESTED',
      },
    });
    const tag = await prisma.telegramAdvertiserTag.create({ data: { workspaceId, name: 'внеш', audienceKey: 'внеш' } });
    await prisma.telegramAdvertiserTagAssignment.create({ data: { workspaceId, advertiserId: contact.id, tagId: tag.id, audienceSource: 'LEAD_SEARCH' } });
    const first = await prisma.telegramCrmPeer.create({
      data: {
        workspaceId,
        telegramUserId: '1001',
        firstName: 'Dima',
        contactId: contact.id,
      },
    });
    const second = await prisma.telegramCrmPeer.create({
      data: {
        workspaceId,
        telegramUserId: '1002',
        firstName: 'Dima',
        contactId: contact.id,
      },
    });
    const conversation = await prisma.telegramCrmConversation.create({
      data: {
        workspaceId,
        mtprotoAccountId: accountId,
        telegramCrmPeerId: first.id,
        telegramDialogId: '1001',
        contactId: contact.id,
      },
    });
    const other = await prisma.telegramCrmConversation.create({
      data: {
        workspaceId,
        mtprotoAccountId: accountId,
        telegramCrmPeerId: second.id,
        telegramDialogId: '1002',
        contactId: contact.id,
      },
    });
    const auth = {
      require: jest.fn().mockResolvedValue({ workspaceId }),
      scope: jest.fn().mockResolvedValue({}),
      can: jest.fn().mockResolvedValue(true),
      context: jest.fn().mockResolvedValue({ workspaceId }),
      requireOwnOrAny: jest.fn().mockResolvedValue({}),
    };
    const service = new TelegramCrmSalesWorkflowService(
      prisma as never,
      auth as never,
      { emit: jest.fn() } as never,
    );
    const anotherAccount = await prisma.telegramUserAccountIntegration.create({
      data: {
        workspaceId,
        label: 'Second',
        apiId: '1',
        apiHashEncrypted: 'x',
        apiHashIv: 'x',
        apiHashAuthTag: 'x',
      },
    });
    let fetched!: () => void;
    let resumeCreate!: () => void;
    const peerFetched = new Promise<void>((resolve) => {
      fetched = resolve;
    });
    const continueCreate = new Promise<void>((resolve) => {
      resumeCreate = resolve;
    });
    const conversations = new TelegramCrmConversationService(
      prisma as never,
      auth as never,
      {
        requireUsableSender: async () => {
          fetched();
          await continueCreate;
        },
      } as never,
    );
    const creating = conversations.create(userId, {
      telegramCrmPeerId: first.id,
      accountId: anotherAccount.id,
      telegramDialogId: '1001',
    });
    const creationResult = creating.then(
      () => null,
      (error: unknown) => error,
    );
    await peerFetched;
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const incoming = prisma.$transaction(async (tx) => {
      await tx.telegramCrmConversation.update({
        where: { id: conversation.id },
        data: { unreadCount: 1 },
      });
      locked();
      await new Promise((resolve) => setTimeout(resolve, 300));
      await tx.telegramCrmPeer.update({
        where: { id: first.id },
        data: { lastName: 'Updated' },
      });
    });
    await ready;
    const change = service.setStatus(userId, conversation.id, {
      manualStatus: 'LEADS',
      sharedChoice: 'PERSON',
      peerVersion: [first.id, second.id].sort().join(','),
    });
    await Promise.all([incoming, change]);
    resumeCreate();
    expect(await creationResult).toMatchObject({ status: 409 });
    expect(
      await prisma.telegramCrmConversation.findFirst({
        where: {
          workspaceId,
          mtprotoAccountId: anotherAccount.id,
          telegramCrmPeerId: first.id,
        },
      }),
    ).toBeNull();
    expect((await service.read(userId, conversation.id)).manualStatus).toBe(
      'LEADS',
    );
    const moved = await prisma.telegramCrmConversation.findUniqueOrThrow({ where: { id: conversation.id }, select: { contactId: true } });
    expect(await prisma.telegramAdvertiserTagAssignment.findFirst({ where: { workspaceId, advertiserId: moved.contactId!, tagId: tag.id }, select: { assignedByUserId: true, audienceSource: true } })).toEqual({ assignedByUserId: null, audienceSource: 'LEAD_SEARCH' });
    expect((await service.read(userId, other.id)).manualStatus).toBe(
      'INTERESTED',
    );
  });
});
