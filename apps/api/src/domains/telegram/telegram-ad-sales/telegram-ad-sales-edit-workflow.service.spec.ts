import { TelegramAdSalesEditWorkflowService } from './telegram-ad-sales-edit-workflow.service';

const AT = '2026-11-01T00:00:00.000Z';
const setup = (saved: object = {}) => {
  const sale = {
    id: 'sale-a',
    placements: [
      {
        id: 'placement-a',
        status: 'RESERVED',
        telegramChannelId: 'channel-a',
        managedPostId: null,
        scheduledAt: '2026-11-04T14:00:00.000Z',
        agreedPrice: '10',
        currency: 'USD',
        updatedAt: AT,
        ...saved,
      },
    ],
    payments: [
      { id: 'payment-a', accountId: 'active', updatedAt: AT },
      { id: 'payment-b', accountId: 'inactive', updatedAt: AT },
    ],
  };
  const sales = {
    getSale: jest.fn().mockResolvedValue(sale),
    assertActiveAccounts: jest.fn((_user: string, ids: string[]) =>
      ids.includes('inactive')
        ? Promise.reject(new Error('Account not found'))
        : Promise.resolve(),
    ),
    assertDealEditCanMoveRemoval: jest.fn().mockResolvedValue(undefined),
  };
  const service = new TelegramAdSalesEditWorkflowService(sales as never);
  const validate = (edit: object) =>
    service.validate('user-a', 'sale-a', {
      placements: [],
      payments: [],
      ...edit,
    } as never);
  return { sale, sales, validate };
};
const placement = {
  id: 'placement-a',
  scheduledAt: '2026-11-04T14:00:00.000Z',
  timezone: 'Europe/Warsaw',
  agreedPrice: 10,
  currency: 'USD',
};

describe('what an edit of a deal is refused for before its first write', () => {
  it('returns the deal the edit was checked against', async () => {
    const { sale, validate } = setup();
    const payments = [{ id: 'payment-a', amount: 5 }];
    await expect(validate({ placements: [placement], payments })).resolves.toBe(
      sale,
    );
  });

  it('refuses when the removal time of a post cannot be moved now', async () => {
    const { sales, validate } = setup();
    sales.assertDealEditCanMoveRemoval.mockRejectedValue(new Error('busy'));
    const placements = [{ ...placement, telegramAdProductId: 'product-b' }];
    await expect(validate({ placements })).rejects.toThrow('busy');
    expect(sales.assertDealEditCanMoveRemoval).toHaveBeenCalledWith(
      'user-a',
      'sale-a',
      placements,
    );
  });

  it('checks the account of every payment, the stored one when the draft names none', async () => {
    const { sales, validate } = setup();
    await expect(
      validate({
        payments: [{ id: 'payment-a', accountId: 'inactive', amount: 0 }],
      }),
    ).rejects.toThrow('Account not found');
    await expect(
      validate({
        payments: [
          { id: 'payment-a', accountId: 'active', amount: 0 },
          { id: 'payment-b', amount: 0 },
        ],
      }),
    ).rejects.toThrow('Account not found');
    expect(sales.assertActiveAccounts).toHaveBeenLastCalledWith('user-a', [
      'active',
      'inactive',
    ]);
    await expect(
      validate({ payments: [{ id: 'payment-a', accountId: '', amount: 0 }] }),
    ).rejects.toThrow('Choose an account');
  });

  it('refuses a draft older than the saved record, and one of another deal', async () => {
    const { validate } = setup();
    const expectedUpdatedAt = '2026-10-31T00:00:00.000Z';
    await expect(
      validate({ placements: [{ ...placement, expectedUpdatedAt }] }),
    ).rejects.toThrow('changed since it was opened');
    await expect(
      validate({ payments: [{ id: 'payment-a', expectedUpdatedAt }] }),
    ).rejects.toThrow('changed since it was opened');
    await expect(
      validate({ placements: [{ ...placement, id: 'other' }] }),
    ).rejects.toThrow('no longer belongs');
  });

  it('refuses a new price together with a new time of a scheduled post', async () => {
    const { validate } = setup({
      managedPostId: 'post-a',
      status: 'SCHEDULED',
    });
    const scheduledAt = '2026-11-05T14:00:00.000Z';
    await expect(
      validate({
        placements: [{ ...placement, scheduledAt, agreedPrice: 20 }],
      }),
    ).rejects.toThrow('separately');
    await expect(
      validate({ placements: [{ ...placement, scheduledAt }] }),
    ).resolves.toBeDefined();
  });
});
