import { resolveTitleTemplate } from "@telegram-system/shared";
import type { AdCampaign } from "@/lib/api-types/growth/ad-campaigns";
import {
  formatAdCampaignLocalDate,
  toAdCampaignInputDate,
} from "./ad-campaign-route-state";

type CampaignTitleFields = Pick<
  AdCampaign,
  | "placementDate"
  | "startedAt"
  | "createdAt"
  | "title"
  | "customTitleTemplate"
  | "advertisingChannels"
  | "promo"
  | "telegramChannel"
>;

type CampaignDateBasis = "local" | "prefix" | "utc";

function titleDate(campaign: CampaignTitleFields, dateBasis: CampaignDateBasis) {
  const source =
    campaign.placementDate || campaign.startedAt || campaign.createdAt;
  if (dateBasis === "prefix") return toAdCampaignInputDate(source);
  if (!source) return "";
  const date = new Date(source);
  if (Number.isNaN(date.getTime())) return "";
  return dateBasis === "utc"
    ? date.toISOString().slice(0, 10)
    : formatAdCampaignLocalDate(date);
}
export function displayCampaignTitle(
  campaign: CampaignTitleFields,
  dateBasis: CampaignDateBasis,
) {
  return titleWithoutDatePrefix(campaign, titleDate(campaign, dateBasis));
}

function titleWithoutDatePrefix(campaign: CampaignTitleFields, date: string) {
  const customTitle = resolveTitleTemplate(campaign?.customTitleTemplate, {
    date,
  });
  if (customTitle) return customTitle;
  let title = String(campaign?.title || "").trim();
  title = title.replace(/^Telegram ad campaign:\s*/i, "").trim();
  if (date) {
    title = title
      .replace(new RegExp(`^${date}\\s*\\|\\s*`), "")
      .replace(new RegExp(`^${date}\\b\\s*[-|:]?\\s*`), "")
      .trim();
  }
  if (!title || /^Campaign\s+\d{4}-\d{2}-\d{2}$/i.test(title)) {
    return generatedCampaignDisplayTitle(campaign);
  }
  return title;
}

export function displayCampaignTitleWithDate(
  campaign: CampaignTitleFields,
  dateBasis: "local" | "prefix" = "local",
) {
  const date = titleDate(campaign, dateBasis);
  const title = titleWithoutDatePrefix(campaign, date);
  return date && !String(campaign.customTitleTemplate || "").trim()
    ? `${date} | ${title}`
    : title;
}
function generatedCampaignDisplayTitle(campaign: CampaignTitleFields) {
  const sources = (campaign?.advertisingChannels || [])
    .map((source) => source.title || ("name" in source ? source.name : ""))
    .filter(Boolean);
  const promo = campaign?.promo?.title;
  const parts = [...sources.slice(0, 2), promo].filter(Boolean);
  if (parts.length) return [...new Set(parts)].join(" | ");
  return campaign?.telegramChannel?.title || "Campaign";
}
