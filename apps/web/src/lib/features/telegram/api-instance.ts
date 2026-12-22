import { api, silentFeedbackConfig } from "../../http/api-client";
import {
  crud,
  getAllPaginatedItems,
  getPaginated,
  quietMutationConfig,
} from "../../http/api-helpers";
import { streamBulkAction, streamProgressAction } from "../../http/api-progress";
import { createTelegramChannelHelpers } from "./telegram-channel-helpers-api";
import { createTelegramChannelsApi } from "./telegram-channels-api";
import { createTelegramContentHypothesesApi } from "./telegram-content-hypotheses-api";
import { createTelegramPublicationSchedulesApi } from "./telegram-publication-schedules-api";
import { createTelegramSourcesApi } from "./telegram-sources-api";
import { createTelegramSystemBotApi } from "./telegram-system-bot-api";

export const telegramSystemBotApi = createTelegramSystemBotApi(api);
export const telegramChannelsApi = createTelegramChannelsApi({
  api,
  crud,
  getPaginated,
  getAllPaginatedItems,
  streamBulkAction,
  streamProgressAction,
  silentFeedbackConfig,
  quietMutationConfig,
});
export const telegramPublicationSchedulesApi =
  createTelegramPublicationSchedulesApi(api, silentFeedbackConfig);
export const telegramContentHypothesesApi =
  createTelegramContentHypothesesApi(api);
const telegramSourcesApi = createTelegramSourcesApi({
  api,
  crud,
  getPaginated,
  getAllPaginatedItems,
  streamProgressAction,
});

export const {
  telegramChannelNetworksApi,
  telegramUserAccountsApi,
  telegramBotsApi,
} = telegramSourcesApi;

export const telegramChannelHelpers = createTelegramChannelHelpers({
  api,
  getPaginated,
  streamProgressAction,
  silentFeedbackConfig,
});

export const {
  syncTelegramChannelNow,
  syncTelegramChannelNowWithProgress,
  syncTelegramChannelHistorical,
  syncTelegramChannelDeep,
  syncTelegramChannelPostMetrics,
  getTelegramChannelAnalytics,
  getTelegramChannelPosts,
  getAllTelegramChannelPosts,
  getTelegramChannelInviteLinks,
  getTelegramChannelInviteLinksForSelect,
  getTelegramChannelInitialInviteLink,
  getAllTelegramChannelInviteLinks,
  getTelegramChannelInviteLinkHistory,
  getTelegramChannelPromos,
} = telegramChannelHelpers;

