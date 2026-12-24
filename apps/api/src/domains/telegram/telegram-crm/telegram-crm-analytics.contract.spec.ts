import type {
  CrmAnalyticsPoint,
  CrmAnalyticsSummary,
  DisplayMoney,
} from '@telegram-system/shared';

/** Characterization of the public CRM analytics contract (STRUCT-07). */
describe('CRM analytics shared contract', () => {
  it('keeps the serialized point and summary shapes', () => {
    const point: CrmAnalyticsPoint = {
      date: '2026-12-01',
      allClients: 10,
      taggedClients: 6,
      untaggedClients: 4,
      buyers: 2,
      conversionRate: 20,
    };
    const display = undefined as DisplayMoney | undefined;
    const summary: CrmAnalyticsSummary = {
      allClients: 10,
      taggedClients: 6,
      untaggedClients: 4,
      buyers: 2,
      conversionRate: 20,
      averagePaidOrderValue: '12.50',
      currency: 'USD',
      displayAveragePaidOrderValue: display,
      points: [point],
    };
    expect(JSON.parse(JSON.stringify(summary))).toEqual({
      allClients: 10,
      taggedClients: 6,
      untaggedClients: 4,
      buyers: 2,
      conversionRate: 20,
      averagePaidOrderValue: '12.50',
      currency: 'USD',
      points: [point],
    });
  });
});
