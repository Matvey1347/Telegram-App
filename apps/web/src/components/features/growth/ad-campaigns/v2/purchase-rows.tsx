"use client";

import dynamic from "next/dynamic";
import Link from "@/components/navigation/link";
import { useState, type ComponentProps } from "react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Row } from "@/components/ui/v2/primitives";
import { useDisplayMoneyFormat } from "@/components/ui/use-display-money-format";
import type { AdCampaign, AdCampaignKpiStatus } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AdCampaignRowActions } from "../ad-campaign-row-actions";
import type { AdCampaignsTable } from "../campaigns-table";
import { displayCampaignTitleWithDate } from "../campaign-display-title";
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
  | "campaigns" | "rates" | "moneySettings" | "onEdit" | "onDelete" | "onToggleExclude"
  | "onRefreshInviteLinks" | "refreshingInviteLinkCampaignId" | "inviteLinkRefreshProgress">;

/** Campaigns as rows: what one subscriber cost on the right, every action under "⋯". */
export function PurchaseRows({ campaigns, rates, moneySettings, onEdit, onDelete, table,
  onRefreshInviteLinks, refreshingInviteLinkCampaignId, inviteLinkRefreshProgress }: Partial<Props> & { campaigns: AdCampaign[]; table?: boolean }) {
  const t = useCampaignText();
  const i18n = useOptionalI18n();
  const formatMoney = useDisplayMoneyFormat();
  const mode = moneySettings?.currencyDisplayMode ?? "code";
  const [history, setHistory] = useState<AdCampaign | null>(null);
  const rows = campaigns.map((campaign) => {
    const numbers = campaignRowNumbers(campaign, rates);
    const money = campaign.resultMoney;
    const currency = money?.currency ?? campaign.currency;
    const price = subscriberPrice(campaign, numbers.costPerJoined);
    const channel = campaign.telegramChannel;

    const sources = (campaign.advertisingChannels || []).map((source) => source.title || ("name" in source ? source.name : "")).filter(Boolean);
    const progress = inviteLinkRefreshProgress?.campaignId === campaign.id ? inviteLinkRefreshProgress : null;
    const title = displayCampaignTitleWithDate(campaign);
    const avatar = <IconAvatar icon={channel?.presentationIconPresentation} label={channel?.title || campaign.title} size="lg" bordered={false} />;
    const link = <Link href={`/ad-campaigns/${campaign.id}`} className="block whitespace-normal [overflow-wrap:anywhere] font-semibold">{title}</Link>;
    const actions = (
        <AdCampaignRowActions
          campaign={campaign}
          onEdit={onEdit}
          onDelete={onDelete}
          onOpenHistory={() => setHistory(campaign)}
          onRefreshInviteLinks={onRefreshInviteLinks}
          refreshingInviteLinks={refreshingInviteLinkCampaignId === campaign.id}
          refreshInviteLinksProgress={progress}
        />
    );
    const incomplete = campaign.periodCountsUnavailable;
    const status = incomplete ? "unknown" : numbers.kpiStatus;
    const tone = { good: "text-emerald-600", acceptable: "text-yellow-600", bad: "text-red-600", unknown: "" }[status ?? "unknown"];
    const spend = money?.spend ?? numbers.cost;
    const amount = (value: number | null) => value == null ? "—" : formatMoney(value, currency, mode);
    if (table) {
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
        <tr key={campaign.id} id={`campaign-${campaign.id}`} className="border-b border-neutral-800">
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
    }
    const caption = [channelName(channel?.title), ...sources.slice(0, 2),
      campaign.excludeFromAnalytics && t("Excluded"),
      numbers.narrowed && [numbers.narrowed.since && `${t("Counted since")} ${new Date(numbers.narrowed.since).toLocaleDateString(i18n?.locale)}`,
        `${t("total on links")} ${numbers.narrowed.linkTotal.toLocaleString(i18n?.locale)}`].filter(Boolean).join(", "), progress && `${progress.current}/${progress.total}`];

    return (
      <div key={campaign.id} id={`campaign-${campaign.id}`} className="flex items-center gap-2 border-b border-neutral-800">
        <div className="min-w-0 flex-1">
          <Row
            avatar={avatar}
            title={link}
            caption={caption.filter(Boolean).join(" · ")}
            amount={<>
              <div className={tone}>{price == null ? "—" : formatMoney(price, currency, mode)}</div>
              <div className="text-[13px] font-normal text-neutral-500">{formatMoney(money?.spend ?? numbers.cost, currency, mode)}</div>
              {money?.rateUnavailable ? <div className="text-[13px] font-normal text-neutral-500">{t("Exchange rate unavailable")}</div> : null}
            </>}
          />
        </div>
        {actions}
      </div>
    );
  });
  return (
    <div className="mb-5">
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm tabular-nums [&_td]:whitespace-nowrap [&_td]:px-2 [&_th]:p-2">
            <thead className="text-neutral-500">
              <tr>
                <th className="text-left">{t("Campaign")}</th>
                <th>{t("Spend")}</th>
                <th>{t("Attributed")}</th>
                <th>{i18n?.t("ads.per_request") ?? "Per request"}</th>
                <th>{i18n?.t("ads.per_subscriber") ?? "Per subscriber"}</th>
                <th>{i18n?.t("ads.unsubscribed_share") ?? "Unsubscribed"}</th>
                <th><span className="sr-only">{t("Actions")}</span></th>
              </tr>
            </thead>
            <tbody>{rows}</tbody>
          </table>
        </div>
      ) : rows}
      {history ? <CampaignInviteLinkHistoryModal campaign={history} onClose={() => setHistory(null)} /> : null}
    </div>
  );
}
