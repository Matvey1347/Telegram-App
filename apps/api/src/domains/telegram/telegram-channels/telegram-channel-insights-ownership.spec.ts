import { ForbiddenException } from '@nestjs/common';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramChannelInsightsService } from './telegram-channel-insights.service';

describe('Ad analysis ownership', () => {
  /** The real permission check over a member holding only the own-record key. */
  const ownOnly = (memberId: string) => {
    const real = new WorkspaceAuthorizationService(
      {} as never,
      {} as never,
      {} as never,
    );
    jest.spyOn(real, 'context').mockResolvedValue({
      memberId,
      isOwner: false,
      permissionKeys: ['advertising.editOwn'],
    } as never);
    return real;
  };

  const setup = (real?: WorkspaceAuthorizationService) => {
    const prisma = {
      telegramChannelAdAnalysis: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'a1',
          assignedMemberId: 'm1',
          price: null,
        }),
        delete: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({ id: 'a1' }),
      },
    };
    const support = { workspace: jest.fn().mockResolvedValue('w1') };
    const authorization = {
      requireOwnOrAny: jest.fn().mockRejectedValue(new ForbiddenException()),
    };
    const financial = {
      calculateAdAnalysisMetrics: jest.fn().mockResolvedValue({}),
    };
    const unused = {} as never;
    const service = new TelegramChannelInsightsService(
      prisma as never,
      unused,
      unused,
      support as never,
      unused,
      financial as never,
      unused,
      unused,
      unused,
      (real ?? authorization) as never,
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

  it('lets a member with editOwn update their own analysis only', async () => {
    const own = setup(ownOnly('m1'));
    await own.service.updateAdAnalysis('u1', 'c1', 'a1', { notes: 'ok' });
    expect(own.prisma.telegramChannelAdAnalysis.update).toHaveBeenCalled();

    const other = setup(ownOnly('m2'));
    await expect(
      other.service.updateAdAnalysis('u1', 'c1', 'a1', { notes: 'no' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      other.prisma.telegramChannelAdAnalysis.update,
    ).not.toHaveBeenCalled();
  });
});
