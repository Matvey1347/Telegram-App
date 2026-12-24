import type { CurrencyConversionService } from '../../../common/currency-conversion.service';
import type {
  TelegramAdAlertsQueryDto,
  TelegramAdAnalyticsQueryDto,
  TelegramAdAnalyticsSeriesQueryDto,
  TelegramAdChannelAnalyticsQueryDto,
  TelegramAdInventoryDetailsQueryDto,
  TelegramAdInventoryRebuildDto,
  TelegramAdNetworkAnalyticsQueryDto,
  TelegramAdPriceFillCorrelationQueryDto,
  TelegramAdRevenueScenarioDto,
} from './dto';
import * as inventorySnapshots from './telegram-ad-sales-inventory-snapshots';
import * as performanceAnalytics from './telegram-ad-sales-performance-analytics';
import { TelegramAdSalesCatalogFacade } from './telegram-ad-sales-catalog.facade';

/** Preserves the sales service API and its existing Nest provider token. */
export abstract class TelegramAdSalesAnalyticsFacade extends TelegramAdSalesCatalogFacade {
  protected abstract readonly currencyConversionService: CurrencyConversionService;
  analyticsSummary(userId: string, query: TelegramAdAnalyticsQueryDto) {
    return performanceAnalytics.analyticsSummary(
      this.operations,
      userId,
      query,
    );
  }
  channelAnalytics(
    userId: string,
    channelId: string,
    query: TelegramAdChannelAnalyticsQueryDto,
  ) {
    return performanceAnalytics.channelAnalytics(
      this.operations,
      userId,
      channelId,
      query,
      this.currencyConversionService,
    );
  }
  analyticsOverview(userId: string, query: TelegramAdAnalyticsSeriesQueryDto) {
    return performanceAnalytics.analyticsOverview(
      this.operations,
      userId,
      query,
    );
  }
  networkAnalytics(
    userId: string,
    networkId: string,
    query: TelegramAdNetworkAnalyticsQueryDto,
  ) {
    return performanceAnalytics.networkAnalytics(
      this.operations,
      userId,
      networkId,
      query,
    );
  }
  revenueSeries(userId: string, query: TelegramAdAnalyticsSeriesQueryDto) {
    return performanceAnalytics.revenueSeries(this.operations, userId, query);
  }
  pricingSeries(userId: string, query: TelegramAdAnalyticsSeriesQueryDto) {
    return performanceAnalytics.pricingSeries(this.operations, userId, query);
  }
  inventoryAnalytics(userId: string, query: TelegramAdAnalyticsSeriesQueryDto) {
    return performanceAnalytics.inventoryAnalytics(
      this.operations,
      userId,
      query,
    );
  }
  analyticsAlerts(userId: string, query: TelegramAdAlertsQueryDto) {
    return performanceAnalytics.analyticsAlerts(this.operations, userId, query);
  }
  rebuildInventorySnapshots(
    userId: string,
    dto: TelegramAdInventoryRebuildDto,
  ) {
    return inventorySnapshots.rebuildInventorySnapshots(
      this.operations,
      userId,
      dto,
    );
  }
  priceFillCorrelation(
    userId: string,
    query: TelegramAdPriceFillCorrelationQueryDto,
  ) {
    return inventorySnapshots.priceFillCorrelation(
      this.operations,
      userId,
      query,
    );
  }
  revenueScenario(userId: string, dto: TelegramAdRevenueScenarioDto) {
    return performanceAnalytics.revenueScenario(this.operations, userId, dto);
  }
  inventoryDetails(userId: string, query: TelegramAdInventoryDetailsQueryDto) {
    return performanceAnalytics.inventoryDetails(
      this.operations,
      userId,
      query,
    );
  }
}
