import type { TelegramChannel } from "@/lib/api";
import {
  DEFAULT_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
  MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
} from "@telegram-system/shared";

export type ChannelSettingsDraft = {
  presentationIconId: string;
  presentationIconDirty?: boolean;
  description: string;
  tgStatUrl: string;
  publicInviteLinkId: string;
  defaultInviteLinkId: string;
  botInviteLinkId: string;
  broadcastInviteLinkId: string;
  audienceTransferInviteLinkId: string;
  folderDefaultInviteLinkIds: string[];
  mutualPromotionInviteLinkIds: string[];
  adBaseCpm: string;
  internalCpm: string;
  adBaseCurrency: string;
  adBaseCurrencyChosen?: boolean;
  targetCpa: string;
  stopCpaFrom: string;
  autoSyncEnabled: boolean;
  postSyncLimit: number;
};

/** The database gives every channel USD: until a figure is saved in it, nobody chose it. Any other saved currency was chosen. */
export function channelMoneyCurrency(channel: TelegramChannel, displayCurrency?: string) {
  const saved = channel.adBaseCurrency || channel.kpiCurrency;
  if (saved && saved !== "USD") return saved;
  const hasFigure = [channel.adBaseCpm, channel.internalCpm, channel.targetCpa, channel.stopCpaFrom].some((value) => value != null);
  return (hasFigure ? saved || displayCurrency : displayCurrency || saved) || "USD";
}

export function createChannelSettingsDraft(
  channel: TelegramChannel,
  displayCurrency?: string,
): ChannelSettingsDraft {
  return {
    presentationIconId: channel.presentationIconId || "",
    presentationIconDirty: false,
    description: channel.shortDescription || "",
    tgStatUrl: channel.tgStatUrl || "",
    publicInviteLinkId: channel.publicInviteLinkId || "",
    defaultInviteLinkId: channel.defaultInviteLinkId || "",
    botInviteLinkId: channel.botInviteLinkId || "",
    broadcastInviteLinkId: channel.broadcastInviteLinkId || "",
    audienceTransferInviteLinkId: channel.audienceTransferInviteLinkId || "",
    folderDefaultInviteLinkIds: channel.folderDefaultInviteLinkIds ?? [],
    mutualPromotionInviteLinkIds: channel.mutualPromotionInviteLinkIds ?? [],
    adBaseCpm: channel.adBaseCpm == null ? "" : String(channel.adBaseCpm),
    internalCpm: channel.internalCpm == null ? "" : String(channel.internalCpm),
    adBaseCurrency: channelMoneyCurrency(channel, displayCurrency),
    targetCpa: channel.targetCpa == null ? "" : String(channel.targetCpa),
    stopCpaFrom: channel.stopCpaFrom == null ? "" : String(channel.stopCpaFrom),
    autoSyncEnabled: channel.autoSyncEnabled ?? true,
    postSyncLimit:
      channel.postSyncLimit ?? DEFAULT_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
  };
}

function nonNegative(value: string) {
  return Math.max(0, Number(value) || 0);
}

function optionalNumber(value: string) {
  return value.trim() ? nonNegative(value) : null;
}

export function buildChannelSettingsPayload(draft: ChannelSettingsDraft) {
  return {
    ...(draft.presentationIconDirty ? { presentationIconId: draft.presentationIconId || null } : {}),
    shortDescription: draft.description.trim() || null,
    tgStatUrl: draft.tgStatUrl.trim() || null,
    publicInviteLinkId: draft.publicInviteLinkId || null,
    defaultInviteLinkId: draft.defaultInviteLinkId || null,
    botInviteLinkId: draft.botInviteLinkId || null,
    broadcastInviteLinkId: draft.broadcastInviteLinkId || null,
    audienceTransferInviteLinkId: draft.audienceTransferInviteLinkId || null,
    folderDefaultInviteLinkIds: draft.folderDefaultInviteLinkIds,
    mutualPromotionInviteLinkIds: draft.mutualPromotionInviteLinkIds,
    adBaseCpm: optionalNumber(draft.adBaseCpm),
    internalCpm: optionalNumber(draft.internalCpm),
    // Without figures the currency is only a suggestion: another setting must not save it.
    ...(draft.adBaseCurrencyChosen || [draft.adBaseCpm, draft.internalCpm, draft.targetCpa, draft.stopCpaFrom].some((value) => value.trim())
      ? { adBaseCurrency: draft.adBaseCurrency, kpiCurrency: draft.adBaseCurrency }
      : {}),
    targetCpa: optionalNumber(draft.targetCpa),
    stopCpaFrom: optionalNumber(draft.stopCpaFrom),
    autoSyncEnabled: draft.autoSyncEnabled,
    postSyncLimit: draft.postSyncLimit,
  };
}

export function channelSettingsDraftIsInvalid(draft: ChannelSettingsDraft) {
  const numericValues = [
    draft.adBaseCpm,
    draft.internalCpm,
    draft.targetCpa,
    draft.stopCpaFrom,
  ];
  const hasInvalidNumber = numericValues.some(
    (value) =>
      value.trim() && (!Number.isFinite(Number(value)) || Number(value) < 0),
  );
  const hasInvalidKpi =
    draft.targetCpa.trim() &&
    draft.stopCpaFrom.trim() &&
    Number(draft.targetCpa) >= Number(draft.stopCpaFrom);
  const hasInvalidPostSyncLimit =
    !Number.isInteger(draft.postSyncLimit) ||
    draft.postSyncLimit < 1 ||
    draft.postSyncLimit > MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT;
  return Boolean(hasInvalidNumber || hasInvalidKpi || hasInvalidPostSyncLimit);
}
