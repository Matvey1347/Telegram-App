import { api, silentFeedbackConfig } from "../../http/api-client";
import {
  getPaginated,
  quietCrud,
  quietMutationConfig,
} from "../../http/api-helpers";
import { streamProgressAction } from "../../http/api-progress";
import { createMarketingApi } from "./marketing-api";
import { createTelegramAdSalesApi } from "./telegram-ad-sales-api";

const marketingApi = createMarketingApi({
  api,
  quietCrud,
  getPaginated,
  quietMutationConfig,
  streamProgressAction,
});

export const { promosApi, adCampaignsApi, telegramSyncApi, adHypothesesApi } =
  marketingApi;

export const telegramAdSalesApi = createTelegramAdSalesApi({
  api,
  getPaginated,
  silentFeedbackConfig,
  streamProgressAction,
});
