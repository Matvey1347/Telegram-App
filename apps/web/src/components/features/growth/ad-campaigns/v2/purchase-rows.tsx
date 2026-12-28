"use client";

import dynamic from "next/dynamic";
import { useState, type ComponentProps } from "react";
import { CampaignChannelAvatar, compactCampaignRowClass, compactCampaignTableClass, isInteractiveClickTarget } from "../campaign-list-presentation";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import type { AdCampaign, AdCampaignKpiStatus } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AdCampaignRowActions } from "../ad-campaign-row-actions";
import type { AdCampaignsTable } from "../campaigns-table";
import { displayCampaignTitleWithDate } from "../campaign-display-title";
import { campaignRowNumbers, subscriberPrice } from "../campaign-row-numbers";
import { useCampaignText } from "../use-campaign-text";
import { useUiText } from "@/i18n/ui-text";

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

/** Campaigns as rows: what one subscriber cost on the right, every action under "⋯". */
export function PurchaseRows({ campaigns, rates, onEdit, onDelete, onToggleExclude }: Partial<Props> & { campaigns: AdCampaign[] }) {
  const tx = useUiText();
  const t = useCampaignText();
  const i18n = useOptionalI18n();
  const [history, setHistory] = useState<AdCampaign | null>(null);
  const rows = campaigns.map((campaign) => {
    const numbers = campaignRowNumbers(campaign, rates);
    const money = campaign.resultMoney;
    const currency = money?.currency ?? campaign.currency;
    const price = subscriberPrice(campaign, numbers.costPerJoined);
    const title = displayCampaignTitleWithDate(campaign);
    const avatar = <CampaignChannelAvatar campaign={campaign} size="md" />;
    const link = <button type="button" onClick={() => setHistory(campaign)} className="block whitespace-normal [overflow-wrap:anywhere] text-left font-semibold hover:underline focus-visible:outline">{title}</button>;
    const actions = (
        <AdCampaignRowActions
          campaign={campaign}
          onEdit={onEdit}
          onDelete={onDelete}
          onToggleExclude={onToggleExclude}
        />
    );
    const incomplete = campaign.periodCountsUnavailable;
    const status = incomplete ? "unknown" : numbers.kpiStatus;
    const tone = { good: "text-emerald-600", acceptable: "text-yellow-600", bad: "text-red-600", unknown: "" }[status ?? "unknown"];
    const spend = money?.spend ?? numbers.cost;
    const amount = (value: number | null) => value == null ? "—" : <DisplayMoneyAmount money={{ amount: String(value), currency }} compact={false} />;
      const joined = incomplete ? campaign.analytics?.joinedCount : numbers.joined;
      const pending = incomplete ? campaign.analytics?.requestedCount : numbers.pending;
      const observedLeft = campaign.analytics?.leftCount ?? campaign.leftCount;
      const left = Math.max(0, observedLeft ?? 0);
      const peak = numbers.joined + left;
      const history = campaign.inviteLinkHistorySummary ?? campaign.inviteLinkHistory?.summary;
      const churnRate = history?.drawdownPercent != null
        ? history.drawdownPercent / 100
        : observedLeft != null && peak > 0 ? left / peak : null;
      const churn = incomplete || churnRate == null ? "—" : churnRate.toLocaleString(i18n?.locale, { style: "percent", maximumFractionDigits: 1 });
      return (
        <tr key={campaign.id} id={`campaign-${campaign.id}`} className={`${compactCampaignRowClass} cursor-pointer`} onClick={(event) => { if (!isInteractiveClickTarget(event.target)) setHistory(campaign); }}>
          <th scope="row" className="min-w-60 text-left">
            <div className="flex items-center gap-3">{avatar}<div className="min-w-0">
              {link}
              {numbers.narrowed && <small>{t("total on links")} {numbers.narrowed.linkTotal}</small>}
              {campaign.excludeFromAnalytics && <small>{t("Excluded")}</small>}
            </div></div>
          </th>
          <td>{amount(spend)}{money?.rateUnavailable && <div>{t("Exchange rate unavailable")}</div>}</td>
          <td>
            <div>{t("Pending")} <strong>{pending ?? "—"}</strong></div>
            <div>{t("Joined")} <strong>{joined ?? "—"}</strong></div>
          </td>
          <td className={tone} title={t(KPI_PILL[status ?? "unknown"].label)}>{amount(price)}</td>
          <td>{amount(!incomplete && joined ? spend / joined : null)}</td>
          <td>{churn}</td>
          <td>{actions}</td>
        </tr>
      );
  });
  return (
    <div className="mb-5">
      <div className="overflow-x-auto">
          <table className={compactCampaignTableClass}>
            <thead className="text-neutral-500">
              <tr>
                <th className="text-left">{t("Campaign")}</th>
                <th>{t("Spend")}</th>
                <th>{t("Attributed")}</th>
                <th>{i18n?.t("ads.per_request") ?? tx("Per request")}</th>
                <th>{i18n?.t("ads.per_subscriber") ?? tx("Per subscriber")}</th>
                <th>{i18n?.t("ads.unsubscribed_share") ?? tx("Unsubscribed")}</th>
                <th><span className="sr-only">{t("Actions")}</span></th>
              </tr>
            </thead>
            <tbody>{rows}</tbody>
          </table>
      </div>
      {history ? <CampaignInviteLinkHistoryModal campaign={history} onClose={() => setHistory(null)} /> : null}
    </div>
  );
}
