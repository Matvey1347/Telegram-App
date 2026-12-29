import { findWorkspaceMemberInvestmentTransactions } from './workspace-member-investments-read';

describe('findWorkspaceMemberInvestmentTransactions', () => {
  it('returns the same icon presentations consumed by Finance transaction rows', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'transaction-1',
        icon: null,
        account: {
          id: 'account-1',
          icon: { id: 'account-icon', type: 'emoji', emoji: '💳' },
        },
        categoryRef: {
          id: 'investment',
          icon: { id: 'category-icon', type: 'emoji', emoji: '📈' },
        },
        member: null,
        investment: { id: 'investment-1' },
      },
    ]);

    const rows = await findWorkspaceMemberInvestmentTransactions(
      { transaction: { findMany } } as never,
      'workspace-1',
      'member-1',
    );

    expect(rows[0]).toEqual(
      expect.objectContaining({
        account: expect.objectContaining({
          iconPresentation: expect.objectContaining({ value: '💳' }),
        }),
        categoryRef: expect.objectContaining({
          iconPresentation: expect.objectContaining({ value: '📈' }),
        }),
      }),
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          memberId: 'member-1',
          deletedAt: null,
        }),
      }),
    );
  });

  it('values the member investment on its transaction date in the requested currency', async () => {
    const date = new Date('2026-09-11T10:00:00Z');
    const findMany = jest.fn().mockResolvedValue([
      { id: 'foreign-investment', amount: 300, currency: 'UAH', date },
    ]);
    const prepareHistoricalRateSources = jest.fn().mockResolvedValue(
      new Map([[date.toISOString(), { getRate: () => 0.027 }]]),
    );
    const result = await findWorkspaceMemberInvestmentTransactions(
      { transaction: { findMany } } as never,
      'workspace-1',
      'member-1',
      { currency: 'USD', conversion: { prepareHistoricalRateSources } as never },
    );

    expect(prepareHistoricalRateSources).toHaveBeenCalledWith('workspace-1', [date]);
    expect(result[0]).toMatchObject({
      amount: 300,
      currency: 'UAH',
      displayAmount: { amount: '8.1', currency: 'USD' },
    });
  });
  it('marks a server-written investment row so the modal can translate it', async () => {
    const date = new Date('2026-09-11T10:00:00Z');
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'generated',
        description: 'Investment from Анна',
        date,
        createdAt: new Date('2026-09-12T10:00:00Z'),
        icon: null,
        account: null,
        categoryRef: null,
        member: { user: { name: 'Анна' } },
        investment: { id: 'investment-1', notes: null },
      },
      {
        id: 'typed',
        description: 'Investment from Анна',
        date,
        createdAt: new Date('2026-09-12T10:00:00Z'),
        icon: null,
        account: null,
        categoryRef: null,
        member: { user: { name: 'Анна' } },
        investment: { id: 'investment-2', notes: 'Anna wrote it by hand' },
      },
    ]);

    const rows = await findWorkspaceMemberInvestmentTransactions(
      { transaction: { findMany } } as never,
      'workspace-1',
      'member-1',
    );

    expect(rows[0]).toMatchObject({ id: 'generated', systemDescription: true });
    expect(rows[1]).toMatchObject({ id: 'typed', systemDescription: false });
  });
  it('recognizes a server-written row after its member is renamed', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'before-rename',
        description: 'Investment from Анна',
        date: new Date('2026-09-11T10:00:00Z'),
        createdAt: new Date('2026-09-12T10:00:00Z'),
        icon: null,
        account: null,
        categoryRef: null,
        member: { user: { name: 'Ann' } },
        investment: { id: 'investment-3', notes: null, descriptionGenerated: true },
      },
    ]);

    const rows = await findWorkspaceMemberInvestmentTransactions(
      { transaction: { findMany } } as never,
      'workspace-1',
      'member-1',
    );

    expect(rows[0]).toMatchObject({ id: 'before-rename', systemDescription: true });
  });
});
