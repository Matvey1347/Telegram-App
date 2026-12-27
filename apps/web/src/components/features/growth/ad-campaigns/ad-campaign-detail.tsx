"use client";

import Link from "@/components/navigation/link";
import { RotateCw } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import {
  ErrorState,
  Button,
  Card,
  LoadingState,
  PageHeader,
} from "@/components/ui/primitives";
import { useIsV2 } from "@/components/layout/v2/section-tabs";

import {
  formatDateTime,
  formatNumber,
  dataQualityClass,
  statusClass,
  AnalyticsPanel,
  AdmissionViewAnalyticsPanel,
  InfoPill,
  AttributionPreview,
  InfoRow,
} from "./ad-campaign-detail-panels";

import { RetentionPanel } from "./ad-campaign-retention-panel";
import { PlacementsPanel } from "./ad-campaign-placements-panel";
import { AdCampaignFunnelInsights } from "./ad-campaign-funnel-insights";
import { displayCampaignTitle } from "./campaign-display-title";
import { useCampaignDetail } from "./use-campaign-detail";
import { CampaignDetailV2 } from "./v2/campaign-detail-v2";
import { useUiText } from "@/i18n/ui-text";
import { useCampaignText } from "./use-campaign-text";

export function AdCampaignDetail({ id }: { id: string }) {
  const v2 = useIsV2();
  return <AppShell>{v2 ? <CampaignDetailV2 id={id} /> : <AdCampaignDetailContent id={id} />}</AppShell>;
}

function AdCampaignDetailContent({ id }: { id: string }) {
  const tx = useUiText();
  const t = useCampaignText();
  const { campaign, displayCurrency, isLoading, error, retention, retentionLoading, recalcMutation } = useCampaignDetail(id);

  return (
    <>
      {campaign ? (
        <PageTabHead
          title={tx("Campaign · {campaign} · Telegram System", { campaign: displayCampaignTitle(campaign, "utc") })}
        />
      ) : null}
      <PageHeader
        title={campaign ? displayCampaignTitle(campaign, "utc") : tx("Ad Campaign")}
        subtitle={campaign?.telegramChannel?.title || tx("Campaign analytics")}
        action={
          <Link
            href="/ad-campaigns"
            className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800"
          >
            {tx("Back")}
          </Link>
        }
      />
      {isLoading || !displayCurrency ? <LoadingState /> : null}
      {error ? (
        <ErrorState text={tx("Failed to load campaign.")} />
      ) : null}
      {campaign ? (
        <div className="mx-auto max-w-6xl space-y-3">
          <Card>
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded border px-2 py-0.5 text-xs ${statusClass(campaign.overallStatus)}`}
                  >
                    {tx(campaign.overallStatus || "unknown")}
                  </span>
                  {campaign.adDataQuality ? (
                    <span
                      className={`rounded border px-2 py-0.5 text-xs ${dataQualityClass(campaign.adDataQuality)}`}
                    >
                      {tx(campaign.adDataQuality)}
                    </span>
                  ) : null}
                  {campaign.excludeFromAnalytics ? (
                    <span className="rounded border border-slate-700 px-2 py-0.5 text-xs text-slate-300">
                      {tx("Excluded")}
                    </span>
                  ) : null}
                </div>
                <p className="text-sm text-slate-300">
                  {tx(campaign.decisionText || "Not enough data yet.")}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm md:w-[360px]">
                <InfoPill
                  label={tx("Cost")}
                  value={
                    <DisplayMoneyAmount compact={false} money={{
                      amount: String(campaign.resultMoney?.spend ?? campaign.price ?? 0),
                      currency: campaign.resultMoney?.currency ?? campaign.currency,
                      rateUnavailable: campaign.resultMoney?.rateUnavailable,
                    }} />
                  }
                />
              </div>
            </div>
          </Card>

          <AnalyticsPanel campaign={campaign} />
          <AdCampaignFunnelInsights key={campaign.id} campaign={campaign} />
          <AdmissionViewAnalyticsPanel campaign={campaign} />
          <RetentionPanel data={retention} isLoading={retentionLoading} />
          <PlacementsPanel campaignId={id} />

          <section className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
            <Card>
              <h3 className="mb-3 text-lg font-semibold">{tx("Attribution")}</h3>
              <div className="space-y-3">
                <div>
                  <p className="mb-2 text-xs uppercase tracking-wide text-slate-500">
                    {tx("Own channel")}
                  </p>
                  <AttributionPreview
                    item={campaign.telegramChannel}
                    kind="channel"
                    fallback="-"
                  />
                </div>
                <div>
                  <p className="mb-2 text-xs uppercase tracking-wide text-slate-500">
                    {tx("Advertising sources")}
                  </p>
                  <div className="grid gap-2">
                    {(campaign.advertisingChannels || []).length ? (
                      (campaign.advertisingChannels || []).map(
                        (source) => (
                          <AttributionPreview
                            key={source.selectionId || source.id}
                            item={source}
                            kind={
                              source.sourceKind === "person" ||
                              source.kind === "person"
                                ? "person"
                                : "channel"
                            }
                            fallback={tx("Advertising source")}
                          />
                        ),
                      )
                    ) : (
                      <p className="rounded-lg border border-slate-800 bg-slate-950/30 px-3 py-2 text-sm text-slate-500">
                        {tx("No advertising sources")}
                      </p>
                    )}
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <InfoRow
                    label={tx("Promos")}
                    value={
                      campaign.promos?.length
                        ? campaign.promos.map((promo) => promo.title).join(", ")
                        : campaign.promo?.title || "-"
                    }
                  />
                  <InfoRow
                    label={tx("Invite links")}
                    value={
                      campaign.inviteLinks?.length
                        ? campaign.inviteLinks
                            .map((inviteLink) => inviteLink.name)
                            .join(", ")
                        : campaign.telegramInviteLink?.name ||
                          campaign.telegramInviteLinkId ||
                          "-"
                    }
                  />
                  <InfoRow
                    label={tx("Attribution")}
                    value={campaign.isMixedAttribution ? t("Mixed") : t("Clean")}
                  />
                </div>
              </div>
            </Card>
            <div className="space-y-3">
              <Card>
                <h3 className="mb-3 text-lg font-semibold">{tx("Data quality")}</h3>
                <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs text-slate-400">{tx("Quality")}</p>
                    <span
                      className={`inline-flex rounded border px-2 py-0.5 text-xs ${dataQualityClass(campaign.adDataQuality)}`}
                    >
                      {tx(campaign.adDataQuality || "normal")}
                    </span>
                  </div>
                  {campaign.adDataQualityReason ? (
                    <p className="mt-2 text-sm text-slate-300">
                      {tx(campaign.adDataQualityReason)}
                    </p>
                  ) : null}
                  {campaign.adDataQualityWarning ? (
                    <p className="mt-2 text-sm text-amber-100">
                      {tx(campaign.adDataQualityWarning)}
                    </p>
                  ) : null}
                </div>
              </Card>
              <Card>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-lg font-semibold">{tx("Sync metadata")}</h3>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={recalcMutation.isPending}
                    onClick={() => recalcMutation.mutate()}
                  >
                    <span className="inline-flex items-center gap-2">
                      <RotateCw size={16} />{" "}
                      {recalcMutation.isPending
                        ? tx("Recalculating...")
                        : tx("Recalculate")}
                    </span>
                  </Button>
                </div>
                <div className="space-y-2 text-sm">
                  <InfoRow
                    label={tx("Calculated")}
                    value={formatDateTime(campaign.analyticsLastCalculatedAt)}
                  />
                  <InfoRow
                    label={tx("Auto synced")}
                    value={formatDateTime(campaign.analyticsLastAutoSyncedAt)}
                  />
                  <InfoRow
                    label={tx("Manual synced")}
                    value={formatDateTime(campaign.analyticsLastManualSyncedAt)}
                  />
                  <InfoRow
                    label={tx("Clicks after")}
                    value={formatNumber(campaign.clicksAfter)}
                  />
                </div>
              </Card>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
