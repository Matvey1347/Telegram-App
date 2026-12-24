import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { WorkspaceRole } from '@prisma/client';
import { WorkspaceMembersService } from './workspace-members.service';

type Tx = {
  workspaceMemberId: string;
  amount: number;
  currency: string;
  amountInPrimaryCurrency: number | null;
  movementType: 'DEPOSIT' | 'WITHDRAWAL';
};

const dep = (
  workspaceMemberId: string,
  amount: number,
  currency: string,
  primary: number | null,
): Tx => ({
  workspaceMemberId,
  amount,
  currency,
  amountInPrimaryCurrency: primary,
  movementType: 'DEPOSIT',
});

type Viewer = { memberId: string; role: WorkspaceRole; financeView: boolean };
const owner: Viewer = {
  memberId: 'm1',
  role: WorkspaceRole.owner,
  financeView: true,
};
const accountant: Viewer = {
  memberId: 'm2',
  role: WorkspaceRole.member,
  financeView: true,
};
const editor: Viewer = {
  memberId: 'm2',
  role: WorkspaceRole.member,
  financeView: false,
};

describe('WorkspaceMembersService investments', () => {
  const members = [
    { id: 'm1', userId: 'u1', isHidden: false, user: { id: 'u1' } },
    { id: 'm2', userId: 'u2', isHidden: false, user: { id: 'u2' } },
    { id: 'm3', userId: 'u3', isHidden: true, user: { id: 'u3' } },
    { id: 'm4', userId: 'u4', isHidden: false, user: { id: 'u4' } },
  ];
  const investments: Tx[] = [
    dep('m1', 100, 'usd', 100),
    dep('m1', 50, 'EUR', 60),
    { ...dep('m1', 20, 'usd', 20), movementType: 'WITHDRAWAL' },
    dep('m2', 240, 'USD', 240),
    dep('m3', 1000, 'USD', 1000),
    dep('m4', 0, 'USD', 0),
  ];

  const setup = (viewer: Viewer = owner) => {
    const prisma = {
      workspaceMember: {
        findMany: jest.fn().mockResolvedValue(members),
        findFirst: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(members.find(({ id }) => id === where.id) ?? null),
        ),
      },
      transaction: { findMany: jest.fn().mockResolvedValue([]) },
      investment: { findMany: jest.fn().mockResolvedValue(investments) },
    };
    const workspaceService = {
      resolveWorkspaceMembershipForUser: jest.fn().mockResolvedValue({
        id: viewer.memberId,
        workspaceId: 'ws-1',
        role: viewer.role,
      }),
    };
    const authorization = {
      context: jest.fn().mockResolvedValue({
        workspaceId: 'ws-1',
        memberId: viewer.memberId,
        isOwner: viewer.role === WorkspaceRole.owner,
        permissionKeys: viewer.financeView ? ['finance.view'] : [],
      }),
      require: jest.fn((_userId: string, key: string) =>
        key === 'finance.view' && viewer.financeView
          ? Promise.resolve({ workspaceId: 'ws-1', memberId: viewer.memberId })
          : Promise.reject(new ForbiddenException()),
      ),
    };
    return {
      prisma,
      workspaceService,
      service: new WorkspaceMembersService(
        prisma as never,
        workspaceService as never,
        authorization as never,
      ),
    };
  };

  it('list and summary agree on sums, shares and visibility', async () => {
    const { service, prisma } = setup();
    const list = await service.list('u1');
    const summary = await service.investmentsSummary('u1');

    const m1 = list.find((r) => r.id === 'm1')!.investmentSummary!;
    expect(m1).toEqual({
      isInvestor: true,
      totalInvestedPrimary: 140,
      displayCurrency: 'USD',
      totalInvestedDisplay: 80,
      investmentSharePercent: (140 / 380) * 100,
      investmentsCount: 3,
    });
    expect(list.find((r) => r.id === 'm3')!.investmentSummary).toEqual({
      isInvestor: false,
      totalInvestedPrimary: 0,
      investmentSharePercent: 0,
      investmentsCount: 0,
    });
    const m4 = list.find((r) => r.id === 'm4')!.investmentSummary!;
    expect(m4.isInvestor).toBe(false);
    expect(m4.investmentsCount).toBe(1);

    expect(summary.map((s) => s.member.id)).toEqual(['m1', 'm2', 'm4']);
    for (const item of summary) {
      const row = list.find((r) => r.id === item.member.id)!.investmentSummary!;
      expect(item.totalInvestedPrimary).toBe(row.totalInvestedPrimary);
      expect(item.investmentSharePercent).toBe(row.investmentSharePercent);
      expect(item.investmentsCount).toBe(row.investmentsCount);
      expect(item.displayCurrency).toBe(row.displayCurrency);
      expect(item.totalInvestedDisplay).toBe(row.totalInvestedDisplay);
    }
    // workspace isolation: only the member's workspace is queried
    for (const call of prisma.investment.findMany.mock.calls) {
      expect(call[0].where).toEqual({ workspaceId: 'ws-1' });
    }
  });

  it('gives amounts to an ordinary member with finance.view', async () => {
    const { service } = setup(accountant);

    expect(await service.investmentsSummary('u2')).toHaveLength(3);
    const list = await service.list('u2');
    expect(
      list.find((row) => row.id === 'm1')!.investmentSummary,
    ).toMatchObject({ totalInvestedPrimary: 140 });
  });

  it('reads amounts only from the workspace the permission came from', async () => {
    const { service, prisma, workspaceService } = setup(accountant);
    // Without x-workspace-id a second lookup may land in another workspace.
    workspaceService.resolveWorkspaceMembershipForUser.mockResolvedValue({
      id: 'm9',
      workspaceId: 'ws-other',
      role: WorkspaceRole.member,
    });
    await service.list('u2');

    const sameWorkspace = expect.objectContaining({
      where: { workspaceId: 'ws-1' },
    }) as unknown;
    expect(prisma.investment.findMany).toHaveBeenCalledWith(sameWorkspace);
    expect(prisma.workspaceMember.findMany).toHaveBeenCalledWith(sameWorkspace);
  });

  it('refuses the summary without finance.view before reading amounts', async () => {
    const { service, prisma } = setup(editor);

    await expect(service.investmentsSummary('u2')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.investment.findMany).not.toHaveBeenCalled();
  });

  it('lists every member without amounts when finance.view is missing', async () => {
    const { service, prisma } = setup(editor);
    const list = await service.list('u2');

    expect(list.map((row) => row.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
    for (const row of list) expect(row).not.toHaveProperty('investmentSummary');
    expect(prisma.investment.findMany).not.toHaveBeenCalled();
  });

  describe('transactions of one member', () => {
    it('are open to an owner for anyone in the workspace', async () => {
      const { service } = setup(owner);
      await expect(service.memberInvestments('u1', 'm2')).resolves.toEqual([]);
      await expect(
        service.memberInvestments('u1', 'other-workspace'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('are open to a member for their own, as in member finance', async () => {
      const { service } = setup(editor);
      await expect(service.memberInvestments('u2', 'm2')).resolves.toEqual([]);
    });

    it.each([
      ['with', accountant],
      ['without', editor],
    ])(
      'are closed to a member %s finance.view for someone else',
      async (_label, viewer) => {
        const { service, prisma } = setup(viewer);
        await expect(
          service.memberInvestments('u2', 'm1'),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(prisma.investment.findMany).not.toHaveBeenCalled();
        expect(prisma.transaction.findMany).not.toHaveBeenCalled();
      },
    );
  });
});
