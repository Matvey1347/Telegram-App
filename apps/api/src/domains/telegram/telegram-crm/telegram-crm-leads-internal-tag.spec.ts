import { assignLeadsInternalTags } from './telegram-crm-leads-internal-tag';

describe('assignLeadsInternalTags', () => {
  it('keeps the existing external audience when a lead is assigned', async () => {
    const tx = {
      $executeRaw: jest.fn(),
      telegramAdvertiserTag: {
        findFirst: jest.fn().mockResolvedValue({ id: 'internal' }),
      },
      telegramAdvertiserTagAssignment: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ advertiserId: 'external-contact' }]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      telegramCrmConversationTagAssignment: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ conversationId: 'external-dialog' }]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    await assignLeadsInternalTags(tx as never, 'workspace', {
      contactIds: ['external-contact', 'untagged-contact'],
      conversationIds: ['external-dialog', 'untagged-dialog'],
    });
    expect(tx.telegramAdvertiserTagAssignment.createMany).toHaveBeenCalledWith({
      data: [
        {
          workspaceId: 'workspace',
          advertiserId: 'untagged-contact',
          tagId: 'internal',
        },
      ],
      skipDuplicates: true,
    });
    expect(
      tx.telegramCrmConversationTagAssignment.createMany,
    ).toHaveBeenCalledWith({
      data: [
        {
          workspaceId: 'workspace',
          conversationId: 'untagged-dialog',
          tagId: 'internal',
        },
      ],
      skipDuplicates: true,
    });
  });
});
