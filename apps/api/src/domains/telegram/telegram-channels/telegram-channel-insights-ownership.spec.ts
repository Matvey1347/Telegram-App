import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelInsightsService } from './telegram-channel-insights.service';

describe('Ad analysis ownership', () => {
  const setup = () => {
    const prisma = {
      telegramChannelAdAnalysis: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'a1',
          assignedMemberId: 'm1',
          price: null,
        }),
        delete: jest.fn().mockResolvedValue({}),
        update: jest.fn(),
      },
    };
    const support = { workspace: jest.fn().mockResolvedValue('w1') };
    const authorization = {
      requireOwnOrAny: jest.fn().mockRejectedValue(new ForbiddenException()),
    };
    const unused = {} as never;
    const service = new TelegramChannelInsightsService(
      prisma as never,
      unused,
      unused,
      support as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      authorization as never,
    );
    return { service, prisma, authorization };
  };

  it('does not update an analysis the member may not edit', async () => {
    const { service, prisma, authorization } = setup();
    await expect(
      service.updateAdAnalysis('u1', 'c1', 'a1', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(authorization.requireOwnOrAny).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ assignedMemberId: 'm1' }),
      'advertising.editOwn',
      'advertising.editAny',
    );
    expect(prisma.telegramChannelAdAnalysis.update).not.toHaveBeenCalled();
  });

  it('deletes only after the own-or-any delete check', async () => {
    const { service, prisma, authorization } = setup();
    await expect(
      service.deleteAdAnalysis('u1', 'c1', 'a1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.telegramChannelAdAnalysis.delete).not.toHaveBeenCalled();
    authorization.requireOwnOrAny.mockResolvedValue({});
    await service.deleteAdAnalysis('u1', 'c1', 'a1');
    expect(authorization.requireOwnOrAny).toHaveBeenLastCalledWith(
      'u1',
      expect.objectContaining({ assignedMemberId: 'm1' }),
      'advertising.deleteOwn',
      'advertising.deleteAny',
    );
    expect(prisma.telegramChannelAdAnalysis.delete).toHaveBeenCalled();
  });
});
