import { buildTelegramAdSaleListWhere } from './telegram-ad-sales-sale-list-query';

describe('buildTelegramAdSaleListWhere leads filters', () => {
  const query = (extra: Record<string, unknown>) =>
    ({ page: 1, pageSize: 25, ...extra }) as never;

  it('unpaidLeads keeps excluding deals that have an active payment', () => {
    const where = buildTelegramAdSaleListWhere(
      'ws',
      query({ unpaidLeads: 'true' }),
    );
    expect(where).toMatchObject({
      dealKind: 'LEADS',
      payments: { none: { status: 'ACTIVE' } },
    });
  });

  it('payableLeads selects every live leads deal, paid or not, so a paid one can be topped up', () => {
    const where = buildTelegramAdSaleListWhere(
      'ws',
      query({ payableLeads: 'true' }),
    );
    expect(where).toMatchObject({
      workspaceId: 'ws',
      dealKind: 'LEADS',
      status: { not: 'CANCELLED' },
    });
    expect(where).not.toHaveProperty('payments');
  });
});
