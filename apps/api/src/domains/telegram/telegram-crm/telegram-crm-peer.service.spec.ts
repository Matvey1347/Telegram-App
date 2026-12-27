import { TelegramCrmPeerService } from './telegram-crm-peer.service';
import { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';

const peer = (overrides: Record<string, unknown> = {}) => ({
  id: 'peer-1',
  workspaceId: 'workspace-1',
  telegramUserId: '123456',
  contactId: 'contact-1',
  username: 'old_name',
  firstName: null,
  lastName: null,
  photoUrl: null,
  createdAt: new Date('2026-09-01T08:00:00.000Z'),
  updatedAt: new Date('2026-09-01T08:00:00.000Z'),
  ...overrides,
});

describe('TelegramCrmPeerService', () => {
  it('rejects a manual attachment when another operation linked the peer first', async () => {
    const tx = { $queryRaw: jest.fn(), telegramAdvertiser: { findFirst: jest.fn().mockResolvedValue({ id: 'target' }) }, telegramCrmPeer: { findUnique: jest.fn().mockResolvedValue(peer({ contactId: 'other' })), update: jest.fn() }, telegramAdvertiserActivity: { findFirst: jest.fn(), create: jest.fn() } };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
    const service = new TelegramCrmPeerService(prisma as never, { require: async () => ({ workspaceId: 'workspace-1' }) } as never);
    await expect(service.upsert('user-1', { telegramUserId: '123456', contactId: 'target' }, { manualAttach: true, expectedContactId: null } as never)).rejects.toThrow(ConflictException);
    expect(tx.telegramCrmPeer.update).not.toHaveBeenCalled();
  });
  it('retries a transaction after a database write conflict', async () => {
    const tx = { telegramAdvertiser: { findFirst: jest.fn().mockResolvedValue({ id: 'contact-1' }) }, telegramCrmPeer: { findUnique: jest.fn().mockResolvedValue(peer()) } };
    const conflict = new Prisma.PrismaClientKnownRequestError('transaction conflict', { code: 'P2034', clientVersion: 'test' });
    const prisma = { $transaction: jest.fn().mockRejectedValueOnce(conflict).mockImplementation((callback: (client: typeof tx) => unknown) => callback(tx)) };
    const service = new TelegramCrmPeerService(prisma as never, { require: async () => ({ workspaceId: 'workspace-1' }) } as never);
    await expect(service.upsert('user-1', { telegramUserId: '123456' })).resolves.toMatchObject({ id: 'peer-1' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });
  it('records an explicit manual confirmation once, even for an existing link', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      telegramAdvertiser: { findFirst: jest.fn().mockResolvedValue({ id: 'contact-1' }) },
      telegramCrmPeer: { findUnique: jest.fn().mockResolvedValue(peer()), create: jest.fn(), update: jest.fn() },
      telegramCrmConversation: { updateMany: jest.fn() },
      telegramAdvertiserActivity: { findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'activity-1' }), create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
    const service = new TelegramCrmPeerService(prisma as never, { require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }) } as never);
    await service.upsert('user-1', { telegramUserId: '123456', contactId: 'contact-1' }, { manualAttach: true });
    await service.upsert('user-1', { telegramUserId: '123456', contactId: 'contact-1' }, { manualAttach: true });
    expect(tx.telegramAdvertiserActivity.create).toHaveBeenCalledTimes(1);
    expect(tx.telegramCrmPeer.update).not.toHaveBeenCalled();
  });

  it('does not record a manual attach if linking the peer fails', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      telegramAdvertiser: { findFirst: jest.fn().mockResolvedValue({ id: 'contact-1' }) },
      telegramCrmPeer: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockRejectedValue(new Error('link failed')) },
      telegramAdvertiserActivity: { findFirst: jest.fn(), create: jest.fn() },
    };
    const prisma = { $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)) };
    const service = new TelegramCrmPeerService(prisma as never, { require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }) } as never);
    await expect(service.upsert('user-1', { telegramUserId: '123456', contactId: 'contact-1' }, { manualAttach: true })).rejects.toThrow('link failed');
    expect(tx.telegramAdvertiserActivity.create).not.toHaveBeenCalled();
  });
  it('uses workspace + telegramUserId identity and updates a changed username without creating a duplicate', async () => {
    const tx = {
      telegramAdvertiser: {
        findFirst: jest.fn().mockResolvedValue({ id: 'contact-1' }),
      },
      telegramCrmPeer: {
        findUnique: jest.fn().mockResolvedValue(peer()),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue(peer({ username: 'new_name' })),
      },
      telegramCrmConversation: { updateMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const authorization = {
      require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
    };
    const service = new TelegramCrmPeerService(
      prisma as never,
      authorization as never,
    );

    const result = await service.upsert('user-1', {
      telegramUserId: '123456',
      username: '@New_Name',
    });

    expect(tx.telegramCrmPeer.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId_telegramUserId: {
            workspaceId: 'workspace-1',
            telegramUserId: '123456',
          },
        },
      }),
    );
    expect(tx.telegramCrmPeer.create).not.toHaveBeenCalled();
    expect(tx.telegramCrmPeer.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { username: 'new_name' } }),
    );
    expect(result.username).toBe('new_name');
  });

  it('performs zero writes when mutable identity attributes did not change', async () => {
    const tx = {
      telegramAdvertiser: { findFirst: jest.fn() },
      telegramCrmPeer: {
        findUnique: jest.fn().mockResolvedValue(peer()),
        create: jest.fn(),
        update: jest.fn(),
      },
      telegramCrmConversation: { updateMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const service = new TelegramCrmPeerService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
    );

    await service.upsert('user-1', {
      telegramUserId: '123456',
      username: 'old_name',
    });

    expect(tx.telegramCrmPeer.create).not.toHaveBeenCalled();
    expect(tx.telegramCrmPeer.update).not.toHaveBeenCalled();
    expect(tx.telegramCrmConversation.updateMany).not.toHaveBeenCalled();
  });
});
