"use client";

import { ArrowLeft, RotateCw } from "lucide-react";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { CardMenuAction, CardMenuLink } from "@/components/ui/card-actions-menu";
import { ErrorState, LoadingState } from "@/components/ui/primitives";
import { useDisplayMoneyFormat } from "@/components/ui/use-display-money-format";
import { Card, PageHeader, Row, StatusPill } from "@/components/ui/v2/primitives";
import { AdmissionViewAnalyticsPanel, AnalyticsPanel, AttributionPreview, formatDateTime, formatNumber } from "../ad-campaign-detail-panels";
import { AdCampaignFunnelInsights } from "../ad-campaign-funnel-insights";
import { PlacementsPanel } from "../ad-campaign-placements-panel";
import { RetentionPanel } from "../ad-campaign-retention-panel";
import { displayCampaignTitle } from "../campaign-display-title";
import { campaignRowNumbers, subscriberPrice } from "../campaign-row-numbers";
import { useCampaignDetail } from "../use-campaign-detail";
import { useCampaignText } from "../use-campaign-text";
import { KPI_PILL } from "./purchase-rows";
import { channelName } from "@/lib/channel-name";
import { useUiText } from "@/i18n/ui-text";

const BLOCK_TITLE = "text-[17px] font-[640]";

/** The campaign page: what a subscriber cost first, then the same analytics in quieter blocks. */
export function CampaignDetailV2({ id }: { id: string }) {
  const tx = useUiText();
  const { campaign, displayCurrency, isLoading, error, retention, retentionLoading, recalcMutation } = useCampaignDetail(id);
  const formatMoney = useDisplayMoneyFormat();
  const t = useCampaignText();
  if (error) return <ErrorState text={tx("Failed to load campaign.")} />;
  if (isLoading || !displayCurrency || !campaign) return <LoadingState />;

  const numbers = campaignRowNumbers(campaign, undefined);
  const money = campaign.resultMoney;
  const currency = money?.currency ?? campaign.currency;
  const price = subscriberPrice(campaign, numbers.costPerJoined);
  const title = displayCampaignTitle(campaign, "utc");
  const pill = KPI_PILL[money?.kpi?.status ?? "unknown"];
  const sources = campaign.advertisingChannels || [];
  const promos = campaign.promos?.length ? campaign.promos.map((promo) => promo.title).join(", ") : campaign.promo?.title;
  const links = campaign.inviteLinks?.length
    ? campaign.inviteLinks.map((link) => link.name).join(", ")
    : campaign.telegramInviteLink?.name || campaign.telegramInviteLinkId;

  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <PageTabHead title={tx("Campaign · {title} · Telegram System", { title })} />
      <PageHeader
        title={title}
        subtitle={channelName(campaign.telegramChannel?.title) || tx("Campaign analytics")}
        menu={{ label: tx("Campaign actions"), children: <>
          <CardMenuLink label={tx("Back to campaigns")} href="/ad-campaigns" icon={<ArrowLeft size={16} />} />
          <CardMenuAction label={recalcMutation.isPending ? tx("Recalculating...") : tx("Recalculate")} icon={<RotateCw size={16} />}
            disabled={recalcMutation.isPending} onClick={() => recalcMutation.mutate()} />
        </> }}
      />
      <Card>
        <p className="text-[13px] text-neutral-500">{tx("Price per subscriber")}</p>
        <p className="text-[36px] font-bold tabular-nums">{price == null ? "—" : formatMoney(price, currency)}</p>
        <p className="text-[15px]">{tx("Spent")} {formatMoney(money?.spend ?? numbers.cost, currency)}</p>
        {money?.rateUnavailable ? <p className="text-[13px] text-neutral-500">{t("Exchange rate unavailable")}</p> : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <StatusPill value={t(pill.label)} tone={pill.tone} />
          {campaign.overallStatus ? <StatusPill value={campaign.overallStatus} /> : null}
          {campaign.excludeFromAnalytics ? <StatusPill value={t("Excluded")} /> : null}
        </div>
        <p className="mt-2 text-sm text-neutral-300">{tx(campaign.decisionText || "Not enough data yet.")}</p>
      </Card>

      <AnalyticsPanel campaign={campaign} />
      <AdCampaignFunnelInsights key={campaign.id} campaign={campaign} />
      <AdmissionViewAnalyticsPanel campaign={campaign} />
      <RetentionPanel data={retention} isLoading={retentionLoading} />
      <PlacementsPanel campaignId={id} />

      <Card>
        <h2 className={BLOCK_TITLE}>{tx("Attribution")}</h2>
        <div className="mt-2 grid gap-2">
          <AttributionPreview item={campaign.telegramChannel} kind="channel" fallback="-" />
          {sources.map((source) => (
            <AttributionPreview key={source.selectionId || source.id} item={source} fallback={tx("Advertising source")}
              kind={source.sourceKind === "person" || source.kind === "person" ? "person" : "channel"} />
          ))}
        </div>
        <Row title={tx("Promos")} amount={promos || "-"} />
        <Row title={tx("Invite links")} amount={links || "-"} />
        <Row title={tx("Attribution")} amount={campaign.isMixedAttribution ? tx("Mixed attribution") : tx("Clean attribution")} />
      </Card>

      <Card>
        <h2 className={BLOCK_TITLE}>{tx("Data quality")}</h2>
        <Row title={tx("Quality")} caption={[campaign.adDataQualityReason, campaign.adDataQualityWarning].flatMap((text) => text ? [tx(text)] : []).join(" ")}
          amount={tx(campaign.adDataQuality || "normal")} />
        <Row title={tx("Calculated")} amount={formatDateTime(campaign.analyticsLastCalculatedAt)} />
        <Row title={tx("Auto synced")} amount={formatDateTime(campaign.analyticsLastAutoSyncedAt)} />
        <Row title={tx("Manual synced")} amount={formatDateTime(campaign.analyticsLastManualSyncedAt)} />
        <Row title={tx("Clicks after")} amount={formatNumber(campaign.clicksAfter)} />
      </Card>
    </div>
  );
}
