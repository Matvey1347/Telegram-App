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

describe('WorkspaceMembersService investment aggregation', () => {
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

  const setup = () => {
    const prisma = {
      workspaceMember: { findMany: jest.fn().mockResolvedValue(members) },
      investment: { findMany: jest.fn().mockResolvedValue(investments) },
    };
    const workspaceService = {
      resolveWorkspaceMembershipForUser: jest
        .fn()
        .mockResolvedValue({ workspaceId: 'ws-1' }),
    };
    return {
      prisma,
      service: new WorkspaceMembersService(
        prisma as never,
        workspaceService as never,
      ),
    };
  };

  it('list and summary agree on sums, shares and visibility', async () => {
    const { service, prisma } = setup();
    const list = await service.list('u1');
    const summary = await service.investmentsSummary('u1');

    const m1 = list.find((r) => r.id === 'm1')!.investmentSummary;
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
    const m4 = list.find((r) => r.id === 'm4')!.investmentSummary;
    expect(m4.isInvestor).toBe(false);
    expect(m4.investmentsCount).toBe(1);

    expect(summary.map((s) => s.member.id)).toEqual(['m1', 'm2', 'm4']);
    for (const item of summary) {
      const row = list.find((r) => r.id === item.member.id)!.investmentSummary;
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
});
