import type {
  CreateTelegramAdProductDto,
  RecommendTelegramAdPolicyDto,
  TelegramAdPriceHistoryQueryDto,
  TelegramAdProductsQueryDto,
  UpdateTelegramAdChannelPricingDto,
  UpdateTelegramAdSalesMemberPreferencesDto,
  UpdateTelegramAdPolicyDto,
  UpdateTelegramAdProductDto,
} from './dto';
import * as catalogAndPolicy from './telegram-ad-sales-catalog-and-policy';
import * as quotingAndAvailability from './telegram-ad-sales-quoting-and-availability';
import { TelegramAdSalesPaymentsService } from './telegram-ad-sales-payments.service';

/** Retains the sales service's catalog API while isolating its delegation. */
export abstract class TelegramAdSalesCatalogFacade extends TelegramAdSalesPaymentsService {
  getChannelBaseline(userId: string, channelId: string) {
    return catalogAndPolicy.getChannelBaseline(
      this.operations,
      userId,
      channelId,
    );
  }
  getChannelSetup(userId: string, channelId: string) {
    return catalogAndPolicy.getChannelSetup(this.operations, userId, channelId);
  }
  updateChannelPricing(
    userId: string,
    channelId: string,
    dto: UpdateTelegramAdChannelPricingDto,
  ) {
    return catalogAndPolicy.updateChannelPricing(
      this.operations,
      userId,
      channelId,
      dto,
    );
  }
  listProducts(userId: string, query: TelegramAdProductsQueryDto) {
    return catalogAndPolicy.listProducts(this.operations, userId, query);
  }
  listChannelProducts(userId: string, channelId: string) {
    return catalogAndPolicy.listChannelProducts(
      this.operations,
      userId,
      channelId,
    );
  }
  listProductsByChannels(userId: string, requestedChannelIds: string[]) {
    return catalogAndPolicy.listProductsByChannels(
      this.operations,
      userId,
      requestedChannelIds,
    );
  }
  createProduct(
    userId: string,
    channelId: string,
    dto: CreateTelegramAdProductDto,
  ) {
    return catalogAndPolicy.createProduct(
      this.operations,
      userId,
      channelId,
      dto,
    );
  }
  updateProduct(userId: string, id: string, dto: UpdateTelegramAdProductDto) {
    return catalogAndPolicy.updateProduct(this.operations, userId, id, dto);
  }
  deactivateProduct(userId: string, id: string) {
    return catalogAndPolicy.deactivateProduct(this.operations, userId, id);
  }
  getAdSalesMemberPreferences(userId: string) {
    return catalogAndPolicy.getAdSalesMemberPreferences(
      this.operations,
      userId,
    );
  }
  updateAdSalesMemberPreferences(
    userId: string,
    dto: UpdateTelegramAdSalesMemberPreferencesDto,
  ) {
    return catalogAndPolicy.updateAdSalesMemberPreferences(
      this.operations,
      userId,
      dto,
    );
  }
  getPolicy(userId: string, channelId: string) {
    return catalogAndPolicy.getPolicy(this.operations, userId, channelId);
  }
  upsertPolicy(
    userId: string,
    channelId: string,
    dto: UpdateTelegramAdPolicyDto,
  ) {
    return catalogAndPolicy.upsertPolicy(
      this.operations,
      userId,
      channelId,
      dto,
    );
  }
  recommendPolicy(
    userId: string,
    channelId: string,
    dto: RecommendTelegramAdPolicyDto,
  ) {
    return catalogAndPolicy.recommendPolicy(
      this.operations,
      userId,
      channelId,
      dto,
    );
  }
  priceHistory(
    userId: string,
    channelId: string,
    query: TelegramAdPriceHistoryQueryDto,
  ) {
    return quotingAndAvailability.priceHistory(
      this.operations,
      userId,
      channelId,
      query,
    );
  }
}
