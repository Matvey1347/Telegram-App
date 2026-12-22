import { TelegramAdSalesAnalyticsController } from './telegram-ad-sales-analytics.controller';
import * as inventorySnapshots from './telegram-ad-sales-inventory-snapshots';
import * as performanceAnalytics from './telegram-ad-sales-performance-analytics';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

jest.mock('./telegram-ad-sales-inventory-snapshots');
jest.mock('./telegram-ad-sales-performance-analytics');

describe('TelegramAdSalesAnalyticsController delegation', () => {
  const user = { sub: 'user-1' } as never;
  const input = { dateFrom: '2026-08-01' } as never;
  const operations = {};
  const currencyConversionService = {};
  const service = Object.assign(
    Object.create(TelegramAdSalesService.prototype) as TelegramAdSalesService,
    { operations, currencyConversionService },
  );
  const controller = new TelegramAdSalesAnalyticsController(service);
  const byUser = [operations, 'user-1', input];
  const byId = [operations, 'user-1', 'id-1', input];

  it.each([
    ['analyticsSummary', performanceAnalytics, 'analyticsSummary', byUser],
    ['analyticsOverview', performanceAnalytics, 'analyticsOverview', byUser],
    ['revenueSeries', performanceAnalytics, 'revenueSeries', byUser],
    ['pricingSeries', performanceAnalytics, 'pricingSeries', byUser],
    ['inventory', performanceAnalytics, 'inventoryAnalytics', byUser],
    ['alerts', performanceAnalytics, 'analyticsAlerts', byUser],
    ['revenueScenario', performanceAnalytics, 'revenueScenario', byUser],
    ['inventoryDetails', performanceAnalytics, 'inventoryDetails', byUser],
    [
      'rebuildInventory',
      inventorySnapshots,
      'rebuildInventorySnapshots',
      byUser,
    ],
    [
      'priceFillCorrelation',
      inventorySnapshots,
      'priceFillCorrelation',
      byUser,
    ],
    [
      'channelAnalytics',
      performanceAnalytics,
      'channelAnalytics',
      [...byId, currencyConversionService],
    ],
    ['networkAnalytics', performanceAnalytics, 'networkAnalytics', byId],
  ] as const)(
    '%s forwards its arguments and returns the money payload as is',
    async (endpoint, module, target, expected) => {
      type Fn = (...a: unknown[]) => Promise<unknown>;
      const payload = { paidRevenue: '100.50', currency: 'USD' };
      const spy = jest.mocked(
        (module as unknown as Record<string, Fn>)[target],
      );
      spy.mockResolvedValue(payload);
      const handler = (controller as unknown as Record<string, Fn>)[
        endpoint
      ].bind(controller) as Fn;
      const args = expected.length > 3 ? [user, 'id-1', input] : [user, input];

      await expect(handler(...args)).resolves.toBe(payload);
      expect(spy).toHaveBeenCalledWith(...expected);
    },
  );
});
