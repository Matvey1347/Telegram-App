import { TelegramAdSalesEditWorkflowService } from './telegram-ad-sales-edit-workflow.service';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

function setup() {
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
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
    ],
    payments: [{ id: 'payment-a', updatedAt: '2026-11-01T00:00:00.000Z' }],
  };
  const sales = {
    getSale: jest.fn().mockResolvedValue(sale),
    updateSale: jest.fn().mockResolvedValue(undefined),
    updatePlacement: jest.fn().mockResolvedValue({
      id: 'placement-a',
      status: 'RESERVED',
      managedPostId: null,
    }),
    createManagedPostFromPlacement: jest
      .fn()
      .mockResolvedValue({ id: 'post-a' }),
    schedulePlacement: jest.fn().mockResolvedValue(undefined),
    attachManagedPost: jest.fn().mockResolvedValue(undefined),
    updatePayment: jest.fn().mockResolvedValue(undefined),
    assertActiveAccounts: jest.fn().mockResolvedValue(undefined),
    assertDealEditCanMoveRemoval: jest.fn().mockResolvedValue(undefined),
  };
  const channels = {
    updateManagedPost: jest.fn().mockResolvedValue(undefined),
  };
  return {
    sales,
    channels,
    service: new TelegramAdSalesEditWorkflowService(
      sales as unknown as TelegramAdSalesService,
      channels as never,
    ),
    sale,
  };
}

const placement = {
  id: 'placement-a',
  scheduledAt: '2026-11-04T14:00:00.000Z',
  timezone: 'Europe/Warsaw',
  agreedPrice: 10,
  currency: 'USD',
  managedPostDraft: {
    title: 'Campaign',
    text: 'Text',
    imageUrls: [],
    buttonRows: [],
  },
};

describe('TelegramAdSalesEditWorkflowService', () => {
  it('writes nothing when the removal time of a post cannot be moved now', async () => {
    const { channels, sales, service } = setup();
    sales.assertDealEditCanMoveRemoval.mockRejectedValue(new Error('busy'));
    const placements = [{ ...placement, telegramAdProductId: 'product-b' }];
    await expect(
      service.save(
        'user-a',
        'sale-a',
        { sale: { title: 'New' }, placements, payments: [{ id: 'payment-a', amount: 5 }] } as never,
        jest.fn(),
      ),
    ).rejects.toThrow('busy');
    expect(sales.assertDealEditCanMoveRemoval).toHaveBeenCalledWith('user-a', 'sale-a', placements);
    for (const write of [
      sales.updateSale,
      sales.updatePayment,
      sales.updatePlacement,
      channels.updateManagedPost,
    ])
      expect(write).not.toHaveBeenCalled();
  });

  it('saves payments (clearing shares) before a placement price cut to 0 and zeroes the external amount', async () => {
    const { sales, service } = setup();
    const order: string[] = [];
    sales.updatePayment.mockImplementation(() => { order.push('payment'); return Promise.resolve(); });
    sales.updatePlacement.mockImplementation(() => { order.push('placement'); return Promise.resolve({ id: 'placement-a', status: 'RESERVED', managedPostId: null }); });
    sales.updateSale.mockImplementation(() => { order.push('sale'); return Promise.resolve(); });
    await service.save('user-a', 'sale-a', {
      sale: { externalAgreedAmount: 0 },
      placements: [{ ...placement, agreedPrice: 0, managedPostDraft: undefined }],
      payments: [{ id: 'payment-a', amount: 0, allocations: [] }],
    } as never, () => undefined);
    expect(order).toEqual(['payment', 'placement', 'sale']);
    expect(sales.updateSale).toHaveBeenCalledWith('user-a', 'sale-a', { externalAgreedAmount: 0 });
  });

  it('saves "add later" and "no post" with the placement', async () => {
    const { sales, service } = setup();
    await service.save('user-a', 'sale-a', {
      placements: [{ ...placement, managedPostDraft: undefined, postPlan: 'NONE' }],
      payments: [],
    } as never, () => undefined);
    expect(sales.updatePlacement.mock.calls[0][3]).toMatchObject({ postPlan: 'NONE' });
  });

  it('writes nothing when a payment account is inactive, including the external amount', async () => {
    const { sales, service } = setup();
    sales.assertActiveAccounts.mockRejectedValue(new Error('Account not found'));
    await expect(service.save('user-a', 'sale-a', {
      sale: { externalAgreedAmount: 0 },
      placements: [{ ...placement, agreedPrice: 0, managedPostDraft: undefined }],
      payments: [{ id: 'payment-a', accountId: 'inactive', amount: 0, allocations: [] }],
    } as never, () => undefined)).rejects.toThrow('Account not found');
    expect(sales.updateSale).not.toHaveBeenCalled();
    expect(sales.updatePayment).not.toHaveBeenCalled();
    expect(sales.updatePlacement).not.toHaveBeenCalled();
  });

  it('checks the stored account of a payment whose draft omits accountId before writing anything', async () => {
    const { sales, service, sale } = setup();
    (sale.payments as unknown[]).push({ id: 'payment-b', accountId: 'inactive-stored', updatedAt: '2026-11-01T00:00:00.000Z' });
    (sale.payments[0] as { accountId?: string }).accountId = 'active';
    sales.assertActiveAccounts.mockImplementation((_u: string, ids: string[]) =>
      ids.includes('inactive-stored') ? Promise.reject(new Error('Account not found')) : Promise.resolve());
    await expect(service.save('user-a', 'sale-a', {
      placements: [],
      payments: [
        { id: 'payment-a', accountId: 'active', amount: 0, allocations: [] },
        { id: 'payment-b', amount: 0, allocations: [] },
      ],
    } as never, () => undefined)).rejects.toThrow('Account not found');
    expect(sales.assertActiveAccounts).toHaveBeenCalledWith('user-a', ['active', 'inactive-stored']);
    expect(sales.updatePayment).not.toHaveBeenCalled();
  });

  it('rejects an empty payment accountId before writing anything', async () => {
    const { sales, service } = setup();
    await expect(service.save('user-a', 'sale-a', {
      placements: [],
      payments: [
        { id: 'payment-a', accountId: 'active', amount: 0, allocations: [] },
        { id: 'payment-a', accountId: '', amount: 0, allocations: [] },
      ],
    } as never, () => undefined)).rejects.toThrow('Choose an account');
    expect(sales.updatePayment).not.toHaveBeenCalled();
    expect(sales.updateSale).not.toHaveBeenCalled();
  });

  it('keeps placements before payments when a price is raised', async () => {
    const { sales, service } = setup();
    const order: string[] = [];
    sales.updatePayment.mockImplementation(() => { order.push('payment'); return Promise.resolve(); });
    sales.updatePlacement.mockImplementation(() => { order.push('placement'); return Promise.resolve({ id: 'placement-a', status: 'RESERVED', managedPostId: null }); });
    await service.save('user-a', 'sale-a', {
      placements: [{ ...placement, agreedPrice: 20, managedPostDraft: undefined }],
      payments: [{ id: 'payment-a', amount: 20 }],
    } as never, () => undefined);
    expect(order).toEqual(['placement', 'payment']);
  });

  it('saves placement, creates and schedules its post in one reported workflow', async () => {
    const { sales, service, sale } = setup();
    const progress: Array<{
      operation: string;
      current: number;
      total: number;
    }> = [];
    const result: unknown = await service.save(
      'user-a',
      'sale-a',
      {
        placements: [placement],
        payments: [],
      },
      (item, current, total) =>
        progress.push({ operation: item.operation, current, total }),
    );

    expect(result).toBe(sale);
    expect(sales.updatePlacement).toHaveBeenCalledTimes(1);
    expect(sales.createManagedPostFromPlacement).toHaveBeenCalledTimes(1);
    expect(sales.schedulePlacement).toHaveBeenCalledWith(
      'user-a',
      'sale-a',
      'placement-a',
      {
        scheduledAt: placement.scheduledAt,
      },
    );
    expect(progress.map(({ operation }) => operation)).toEqual([
      'LOAD',
      'UPDATE_PLACEMENT',
      'CREATE_POST',
      'SCHEDULE_POST',
      'REFRESH',
    ]);
    expect(progress.at(-1)).toMatchObject({ current: 5, total: 5 });
  });

  it('reports a scheduling failure without losing the post link created before it', async () => {
    const { sales, service } = setup();
    sales.schedulePlacement.mockRejectedValueOnce(
      new Error('Telegram unavailable'),
    );
    const progress: string[] = [];

    await expect(
      service.save(
        'user-a',
        'sale-a',
        {
          placements: [placement],
          payments: [],
        },
        (item) => progress.push(item.operation),
      ),
    ).rejects.toThrow('Telegram unavailable');

    expect(sales.createManagedPostFromPlacement).toHaveBeenCalledTimes(1);
    expect(sales.schedulePlacement).toHaveBeenCalledTimes(1);
    expect(sales.getSale).toHaveBeenCalledTimes(1);
    expect(progress).toEqual(['LOAD', 'UPDATE_PLACEMENT', 'CREATE_POST']);
  });

  it('updates the existing post and preserves its link before saving a new schedule', async () => {
    const { sales, channels, service, sale } = setup();
    Object.assign(sale.placements[0], {
      managedPostId: 'post-a',
      status: 'SCHEDULED',
    });
    sales.updatePlacement.mockResolvedValueOnce({
      managedPostId: 'post-a',
    });
    await service.save(
      'user-a',
      'sale-a',
      {
        placements: [{ ...placement, managedPostId: null }],
        payments: [],
      },
      () => undefined,
    );
    expect(channels.updateManagedPost).toHaveBeenCalledWith(
      'user-a',
      'channel-a',
      'post-a',
      expect.objectContaining({ inPlaceOnly: true, text: 'Text' }),
    );
    expect(
      (sales.updatePlacement.mock.calls as unknown[][])[0][3],
    ).not.toHaveProperty('managedPostId');
    expect(sales.createManagedPostFromPlacement).not.toHaveBeenCalled();
  });

  it('passes the hours on top chosen for the placement', async () => {
    const { sales, service } = setup();
    await service.save(
      'user-a',
      'sale-a',
      { placements: [{ ...placement, topDurationMinutes: 120 }], payments: [] },
      () => undefined,
    );
    expect(
      (sales.updatePlacement.mock.calls as unknown[][])[0][3],
    ).toMatchObject({ topDurationMinutes: 120 });
  });

  it('rejects stale placement drafts before starting any remote operations', async () => {
    const { service, sales, channels } = setup();
    await expect(
      service.save(
        'user-a',
        'sale-a',
        {
          sale: { title: 'Updated' },
          placements: [
            { ...placement, expectedUpdatedAt: '2026-10-31T00:00:00.000Z' },
          ],
          payments: [],
        },
        () => undefined,
      ),
    ).rejects.toThrow('changed since it was opened');
    expect(sales.updateSale).not.toHaveBeenCalled();
    expect(channels.updateManagedPost).not.toHaveBeenCalled();
  });

  it('rejects price-plus-schedule changes before saving post changes remotely', async () => {
    const { service, sales, channels, sale } = setup();
    Object.assign(sale.placements[0], {
      managedPostId: 'post-a',
      status: 'SCHEDULED',
    });
    await expect(
      service.save(
        'user-a',
        'sale-a',
        {
          placements: [
            {
              ...placement,
              scheduledAt: '2026-11-05T14:00:00.000Z',
              agreedPrice: 20,
            },
          ],
          payments: [],
        },
        () => undefined,
      ),
    ).rejects.toThrow('separately');
    expect(channels.updateManagedPost).not.toHaveBeenCalled();
    expect(sales.updatePlacement).not.toHaveBeenCalled();
  });

  it('links a selected published post inside the same workflow', async () => {
    const { sales, service } = setup();
    await service.save(
      'user-a',
      'sale-a',
      {
        placements: [
          {
            ...placement,
            managedPostDraft: undefined,
            postAttachment: { telegramPostUrl: 'https://t.me/channel/42' },
          },
        ],
        payments: [],
      },
      () => undefined,
    );

    expect(sales.attachManagedPost).toHaveBeenCalledWith(
      'user-a',
      'sale-a',
      'placement-a',
      {
        telegramPostUrl: 'https://t.me/channel/42',
      },
    );
    expect(sales.createManagedPostFromPlacement).not.toHaveBeenCalled();
  });
});
