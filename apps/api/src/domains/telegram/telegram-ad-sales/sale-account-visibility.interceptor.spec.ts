import { lastValueFrom, of } from 'rxjs';
import { SaleAccountVisibilityInterceptor } from './sale-account-visibility.interceptor';

describe('sale account visibility', () => {
  const response = {
    items: [
      {
        expectedAccountId: 'other',
        payments: [
          {
            id: 'p1',
            accountId: 'mine',
            account: { id: 'mine', name: 'Cash', currency: 'USD' },
            amount: '10',
            currency: 'USD',
          },
          {
            id: 'p2',
            accountId: 'other',
            account: { id: 'other', name: 'Bank', currency: 'EUR' },
            amount: '20',
            currency: 'EUR',
            transaction: { accountId: 'other' },
          },
        ],
      },
    ],
  };
  async function read(view: boolean, ownOnly: boolean) {
    const auth = {
      can: jest.fn((_: string, key: string) =>
        Promise.resolve(
          key === 'finance.view'
            ? view
            : key === 'finance.editOwn'
              ? ownOnly
              : false,
        ),
      ),
      require: jest.fn().mockResolvedValue({ workspaceId: 'w', memberId: 'm' }),
    };
    const prisma = {
      account: { findMany: jest.fn().mockResolvedValue([{ id: 'mine' }]) },
    };
    const interceptor = new SaleAccountVisibilityInterceptor(
      prisma as never,
      auth as never,
    );
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ user: { sub: 'u' } }) }),
    };
    return lastValueFrom(
      interceptor.intercept(context as never, { handle: () => of(response) }),
    ) as Promise<typeof response>;
  }
  it('hides all account details without Finance while preserving payment amounts and currencies', async () => {
    const result = await read(false, false);
    expect(result.items[0].expectedAccountId).toBeUndefined();
    expect(result.items[0].payments).toEqual([
      { id: 'p1', amount: '10', currency: 'USD' },
      { id: 'p2', amount: '20', currency: 'EUR', transaction: {} },
    ]);
  });
  it('shows only own accounts when access is restricted to own', async () => {
    const result = await read(true, true);
    expect(result.items[0].expectedAccountId).toBeUndefined();
    expect(result.items[0].payments[0]).toEqual(response.items[0].payments[0]);
    expect(result.items[0].payments[1]).toEqual({
      id: 'p2',
      amount: '20',
      currency: 'EUR',
      transaction: {},
    });
  });
  it('preserves accounts for unrestricted Finance access', async () => {
    expect(await read(true, false)).toEqual(response);
  });
});
