import {
  CRM_BOARD_STATUSES,
  CRM_MANUAL_SALES_STATUSES,
  deriveCrmBoardStatus,
} from '@telegram-system/shared';

describe('"Заливы" CRM status', () => {
  it('can be set by hand and has its own tab', () => {
    expect(CRM_MANUAL_SALES_STATUSES).toContain('LEADS');
    expect(CRM_BOARD_STATUSES).toContain('LEADS');
  });

  it('keeps the client in that tab whatever the messages say', () => {
    expect(
      deriveCrmBoardStatus(
        {
          manualSalesStatus: 'LEADS',
          lastInboundAt: null,
          lastOutboundAt: '2026-01-01T00:00:00Z',
          hasScheduledTelegramMessages: true,
        },
        Date.parse('2026-12-01T00:00:00Z'),
      ),
    ).toBe('LEADS');
  });
});
