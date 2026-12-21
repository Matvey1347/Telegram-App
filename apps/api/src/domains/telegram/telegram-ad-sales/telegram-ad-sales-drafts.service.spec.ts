import { NotFoundException } from '@nestjs/common';
import { TelegramAdSalesDraftsService } from './telegram-ad-sales-drafts.service';

describe('TelegramAdSalesDraftsService', () => {
  const prisma = {
    telegramAdSaleDraft: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      deleteMany: jest.fn(),
    },
  };
  const workspaceService = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
  };
  const service = new TelegramAdSalesDraftsService(
    prisma as never,
    workspaceService as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it('saves via one atomic upsert on the (workspace, author) pair', async () => {
    prisma.telegramAdSaleDraft.upsert.mockResolvedValue({ id: 'draft-1' });
    await expect(
      service.create('user-1', {
        title: ' Client ',
        payload: { placements: [] },
      }),
    ).resolves.toEqual({ id: 'draft-1' });
    expect(prisma.telegramAdSaleDraft.upsert).toHaveBeenCalledWith({
      where: {
        workspaceId_createdByUserId: {
          workspaceId: 'workspace-1',
          createdByUserId: 'user-1',
        },
      },
      create: {
        workspaceId: 'workspace-1',
        createdByUserId: 'user-1',
        title: 'Client',
        payload: { placements: [] },
      },
      update: { title: 'Client', payload: { placements: [] } },
    });
    expect(prisma.telegramAdSaleDraft.findFirst).not.toHaveBeenCalled();
    expect(prisma.telegramAdSaleDraft.create).not.toHaveBeenCalled();
  });

  it('returns only the latest saved form as the current draft', async () => {
    prisma.telegramAdSaleDraft.findMany.mockResolvedValue([{ id: 'draft-2' }]);
    await expect(service.list('user-1')).resolves.toEqual([{ id: 'draft-2' }]);
    expect(prisma.telegramAdSaleDraft.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', createdByUserId: 'user-1' },
      orderBy: { updatedAt: 'desc' },
      take: 1,
    });
  });

  it('rejects deletion of a draft outside the current user workspace', async () => {
    prisma.telegramAdSaleDraft.deleteMany.mockResolvedValue({ count: 0 });
    await expect(
      service.delete('user-1', 'other-draft'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
