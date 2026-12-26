"use client";

import dynamic from "next/dynamic";
import { useState, type ComponentProps } from "react";
import { CampaignChannelAvatar, isInteractiveClickTarget } from "../campaign-list-presentation";
import { Row, StatusPill } from "@/components/ui/v2/primitives";
import { useDisplayMoneyFormat } from "@/components/ui/use-display-money-format";
import type { AdCampaign, AdCampaignKpiStatus } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AdCampaignRowActions } from "../ad-campaign-row-actions";
import type { AdCampaignsTable } from "../campaigns-table";
import { displayCampaignTitle } from "../campaign-display-title";
import { campaignRowNumbers, subscriberPrice } from "../campaign-row-numbers";
import { useCampaignText } from "../use-campaign-text";
import { channelName } from "@/lib/channel-name";

const CampaignInviteLinkHistoryModal = dynamic(
  () => import("../campaign-invite-link-history-modal").then((m) => m.CampaignInviteLinkHistoryModal),
  { ssr: false, loading: () => null },
);

export const KPI_PILL: Record<AdCampaignKpiStatus, { label: string; tone: "paid" | "waiting" | "error" | "muted" }> = {
  good: { label: "KPI hit", tone: "paid" },
  acceptable: { label: "KPI ok", tone: "waiting" },
  bad: { label: "KPI missed", tone: "error" },
  unknown: { label: "KPI unknown", tone: "muted" },
};

type Props = Pick<ComponentProps<typeof AdCampaignsTable>,
  | "campaigns" | "rates" | "moneySettings" | "onEdit" | "onDelete" | "onToggleExclude">;

/** Campaigns as rows: subscriber cost on the right and management actions under "⋯". */
export function PurchaseRows({ campaigns, rates, moneySettings, onEdit, onDelete, onToggleExclude }: Partial<Props> & { campaigns: AdCampaign[] }) {
  const t = useCampaignText();
  const i18n = useOptionalI18n();
  const formatMoney = useDisplayMoneyFormat();
  const mode = moneySettings?.currencyDisplayMode ?? "code";
  const [history, setHistory] = useState<AdCampaign | null>(null);
  return (
    <div className="mb-5">
      {campaigns.map((campaign) => {
        const numbers = campaignRowNumbers(campaign, rates);
        const money = campaign.resultMoney;
        const currency = money?.currency ?? campaign.currency;
        const price = subscriberPrice(campaign, numbers.costPerJoined);
        const channel = campaign.telegramChannel;
        const date = campaign.placementDate || campaign.startedAt || campaign.createdAt;
        const sources = (campaign.advertisingChannels || []).map((source) => source.title || ("name" in source ? source.name : "")).filter(Boolean);
        const caption = [channelName(channel?.title), date && new Date(date).toLocaleDateString(i18n?.locale), ...sources.slice(0, 2),
          campaign.excludeFromAnalytics && t("Excluded"),
          numbers.narrowed && [numbers.narrowed.since && `${t("Counted since")} ${new Date(numbers.narrowed.since).toLocaleDateString(i18n?.locale)}`,
            `${t("total on links")} ${numbers.narrowed.linkTotal.toLocaleString(i18n?.locale)}`].filter(Boolean).join(", ")];
        const pill = KPI_PILL[numbers.kpiStatus ?? "unknown"];
        return (
          <div key={campaign.id} id={`campaign-${campaign.id}`} className="flex items-center gap-2 border-b border-neutral-800">
            <div
              className="min-w-0 flex-1 cursor-pointer"
              onClick={(event) => {
                if (!isInteractiveClickTarget(event.target)) setHistory(campaign);
              }}
            >
              <Row
                avatar={<CampaignChannelAvatar campaign={campaign} size="md" />}
                title={<button type="button" onClick={() => setHistory(campaign)} className="block min-h-6 rounded text-left hover:underline focus-visible:outline">{displayCampaignTitle(campaign, "local")}</button>}
                caption={caption.filter(Boolean).join(" · ")}
                amount={<>
                  <div>{price == null ? "—" : formatMoney(price, currency, mode)}</div>
                  <div className="text-[13px] font-normal text-neutral-500">{formatMoney(money?.spend ?? numbers.cost, currency, mode)}</div>
                  {money?.rateUnavailable ? <div className="text-[13px] font-normal text-neutral-500">{t("Exchange rate unavailable")}</div> : null}
                </>}
                status={<StatusPill value={t(pill.label)} tone={pill.tone} />}
              />
            </div>
            <AdCampaignRowActions
              campaign={campaign}
              onEdit={onEdit}
              onDelete={onDelete}
              onToggleExclude={onToggleExclude}
            />
          </div>
        );
      })}
      {history ? <CampaignInviteLinkHistoryModal campaign={history} onClose={() => setHistory(null)} /> : null}
    </div>
  );
}
