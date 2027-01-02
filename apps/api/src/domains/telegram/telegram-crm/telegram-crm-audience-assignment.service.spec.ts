import { TelegramCrmAudienceAssignmentService } from './telegram-crm-audience-assignment.service';

describe('TelegramCrmAudienceAssignmentService', () => {
  it('does not overwrite a tag manually selected while a price is being classified', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          text: 'offer',
          sentAt: new Date('2025-01-01'),
          conversationId: 'dialog',
          deletedAt: null,
          hiddenByHistoryDeletion: false,
          direction: 'OUTBOUND',
        },
      ]),
      telegramCrmConversation: {
        findFirst: jest.fn().mockResolvedValue({ contactId: 'contact' }),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue([{ tagId: 'manual' }]),
        createMany: jest.fn(),
      },
      telegramAdvertiserTag: { findFirst: jest.fn() },
    };
    const prisma = {
      telegramCrmConversationTagAssignment: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      telegramCrmMessage: {
        findFirst: jest.fn().mockResolvedValue({
          text: 'offer',
          sentAt: new Date('2025-01-01'),
          conversationId: 'dialog',
        }),
      },
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
    };
    const service = new TelegramCrmAudienceAssignmentService(
      prisma as never,
      { classify: jest.fn().mockResolvedValue({ side: 'внут' }) } as never,
    );
    expect(await service.process('workspace', 'message')).toBe(false);
    expect(
      tx.telegramAdvertiserTagAssignment.createMany,
    ).not.toHaveBeenCalled();
  });
  it('assigns an identified tag to an untagged unlinked conversation', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      $queryRaw: jest.fn().mockResolvedValue([
        {
          text: 'offer',
          sentAt: new Date('2025-01-01'),
          conversationId: 'dialog',
          deletedAt: null,
          hiddenByHistoryDeletion: false,
          direction: 'OUTBOUND',
        },
      ]),
      telegramCrmConversation: {
        findFirst: jest.fn().mockResolvedValue({ contactId: null }),
      },
      telegramCrmConversationTagAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramAdvertiserTag: {
        findFirst: jest.fn().mockResolvedValue({ id: 'internal' }),
      },
    };
    const prisma = {
      telegramCrmConversationTagAssignment: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      telegramCrmMessage: {
        findFirst: jest.fn().mockResolvedValue({
          text: 'offer',
          sentAt: new Date('2025-01-01'),
          conversationId: 'dialog',
        }),
      },
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
    };
    const service = new TelegramCrmAudienceAssignmentService(
      prisma as never,
      { classify: jest.fn().mockResolvedValue({ side: 'внут' }) } as never,
    );
    expect(await service.process('workspace', 'message')).toBe(true);
    expect(
      tx.telegramCrmConversationTagAssignment.createMany,
    ).toHaveBeenCalledWith({
      data: [
        {
          workspaceId: 'workspace',
          conversationId: 'dialog',
          tagId: 'internal',
          audienceSource: 'PRICE_OFFER',
          audiencePriceAt: new Date('2025-01-01'),
          audiencePriceMessageId: 'message',
          audiencePriceEditedAt: undefined,
          audiencePriceTextHash: expect.any(String) as unknown,
        },
      ],
      skipDuplicates: true,
    });
  });
});
