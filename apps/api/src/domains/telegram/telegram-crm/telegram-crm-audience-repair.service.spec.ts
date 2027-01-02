import { TelegramCrmAudienceRepairService } from './telegram-crm-audience-repair.service';

describe('TelegramCrmAudienceRepairService', () => {
  it('retries instead of acting on an edited or deleted price message', async () => {
    const rows = [
      {
        tagId: 'internal',
        createdAt: new Date('2025-01-01'),
        tag: { name: 'внут', audienceKey: 'внут', systemKey: null },
      },
      {
        tagId: 'external',
        createdAt: new Date('2025-01-02'),
        tag: { name: 'внеш', audienceKey: 'внеш', systemKey: null },
      },
    ];
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue(rows),
        deleteMany: jest.fn(),
      },
      telegramCrmMessage: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = {
      telegramAdvertiserTagAssignment: {
        findMany: jest.fn().mockResolvedValue(rows),
      },
      telegramCrmMessage: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'message',
            text: 'Реклама 985 грн',
            sentAt: new Date('2025-01-03'),
          },
        ]),
      },
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
    };
    const service = new TelegramCrmAudienceRepairService(
      prisma as never,
      { classify: jest.fn().mockResolvedValue({ side: 'внут' }) } as never,
    );
    expect(await service.repair('workspace', { contactId: 'contact' })).toBe(
      false,
    );
    expect(
      tx.telegramAdvertiserTagAssignment.deleteMany,
    ).not.toHaveBeenCalled();
  });
});
