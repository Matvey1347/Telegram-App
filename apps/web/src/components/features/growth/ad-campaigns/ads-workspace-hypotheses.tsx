"use client";

import type { ComponentProps } from "react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdCampaignsTable } from "@/components/features/growth/ad-campaigns/campaigns-table";
import { AdHypothesisAvatar } from "@/components/features/growth/ad-campaigns/ad-hypothesis-avatar";
import { AdHypothesisRowActions } from "@/components/features/growth/ad-campaigns/ad-hypothesis-row-actions";
import {
  adHypothesesApi,
  type AdCampaign,
  type AdHypothesis,
  type ExchangeRate,
  type TelegramInviteLink,
} from "@/lib/api";
import type { MoneyStack } from "@/components/ui/money-stack";
import { ErrorState, EmptyState, LoadingState, Modal } from "@/components/ui/primitives";
import { NativeMoney } from "@/components/ui/native-money";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { adHypothesisKeys } from "@/lib/query-keys";
import { useFinanceValuationCurrency } from "@/providers/finance-display-provider";
import {
  formatMetric,
  campaignPendingCount,
  campaignAttributedCount,
} from "./ads-workspace-campaign-summary";
import { displayCampaignTitleWithDate } from "./campaign-display-title";
import { compactCampaignRowClass, compactCampaignTableClass, isInteractiveClickTarget } from "./campaign-list-presentation";
import { useCampaignText } from "./use-campaign-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { SourceChip } from "./ads-workspace-source-chip";

// recharts живёт в этих компонентах: не в начальном чанке.
const InviteLinkHistoryPanel = dynamic(
  () => import("@/components/features/telegram/telegram/invite-link-history-panel").then((m) => m.InviteLinkHistoryPanel),
  { ssr: false, loading: () => null },
);
const InviteLinkPreviewModal = dynamic(
  () => import("@/components/features/telegram/telegram/invite-link-preview-modal").then((m) => m.InviteLinkPreviewModal),
  { ssr: false, loading: () => null },
);

type CampaignMoneySettings = NonNullable<
  ComponentProps<typeof MoneyStack>["settings"]
>;

function MemberChip({
  member,
}: {
  member: NonNullable<AdCampaign["assignedMember"]>;
}) {
  const label = member.user?.name || "Member";
  const avatarImageUrl =
    member.avatarPresentation?.type === "image"
      ? member.avatarPresentation.url
      : undefined;
  const avatarEmoji =
    member.avatarPresentation?.type === "unicode"
      ? member.avatarPresentation.value
      : undefined;
  return (
    <a
      href="/workspace-members"
      title={`Assigned member: ${label}\nClick to open workspace members.\nCtrl/Cmd + click opens it in a new tab.`}
      className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/70 px-2 py-1 text-xs text-slate-200 transition-colors hover:border-slate-500 hover:text-white"
    >
      {avatarImageUrl ? (
        <img
          src={avatarImageUrl}
          alt=""
          className="h-4 w-4 shrink-0 rounded-full object-cover"
        />
      ) : null}
      {!avatarImageUrl && avatarEmoji ? (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[12px] leading-none">
          {avatarEmoji}
        </span>
      ) : null}
      {!avatarImageUrl && !avatarEmoji ? (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-slate-600 text-[10px] text-slate-400">
          {label.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
      <span className="truncate">{label}</span>
    </a>
  );
}
export function HypothesesSection({
  hypotheses,
  loading,
  error,
  moneySettings,
  onEdit,
  onDelete,
  onOpenCampaigns,
  onOpenHistory,
  onToggleExclude,
}: {
  hypotheses: AdHypothesis[];
  loading: boolean;
  error: unknown;
  moneySettings: CampaignMoneySettings;
  onEdit: (hypothesis: AdHypothesis) => void;
  onDelete: (hypothesis: AdHypothesis) => void;
  onOpenCampaigns: (hypothesis: AdHypothesis) => void;
  onOpenHistory: (hypothesis: AdHypothesis) => void;
  onToggleExclude: (
    hypothesis: AdHypothesis,
    excludeFromAnalytics: boolean,
  ) => void;
}) {
  const t = useCampaignText();
  const i18n = useOptionalI18n();
  return (
    <>
      {loading ? <LoadingState /> : null}
      {error ? (
        <ErrorState text="Failed to load hypotheses." />
      ) : null}
      {!loading && !error && !hypotheses.length ? (
        <EmptyState text="No hypotheses yet." />
      ) : null}
      {hypotheses.length ? (
        <div className="mb-5 overflow-x-auto">
          <table className={compactCampaignTableClass}>
            <thead className="text-neutral-500"><tr>
              <th className="text-left">{t("Hypothesis")}</th>
              <th>{t("Spend")}</th><th>{t("Attributed")}</th>
              <th>{i18n?.t("ads.per_request") ?? "Per request"}</th>
              <th>{i18n?.t("ads.per_subscriber") ?? "Per subscriber"}</th>
              <th>{i18n?.t("ads.unsubscribed_share") ?? "Unsubscribed"}</th>
              <th><span className="sr-only">{t("Actions")}</span></th>
            </tr></thead>
            <tbody>{hypotheses.map((hypothesis) => {
              const summary = hypothesis.summary;
              const currency = summary?.displayCurrency ?? moneySettings.primaryCurrency;
              const spend = summary?.totalSpendDisplay ?? (summary?.displaySpendByCurrency ? null : summary?.totalSpend);
              const joined = summary?.totalJoinedSubscribers;
              return <tr key={hypothesis.id} className={`${compactCampaignRowClass} cursor-pointer`}
                onClick={(event) => { if (!isInteractiveClickTarget(event.target)) onOpenHistory(hypothesis); }}>
                <th scope="row" className="min-w-60 text-left">
                  <div className="flex items-center gap-3"><AdHypothesisAvatar hypothesis={hypothesis} />
                    <div className="min-w-0"><button type="button" className="font-semibold hover:underline focus-visible:outline" onClick={() => onOpenHistory(hypothesis)}>{hypothesis.name}</button>
                      {!hypothesis.isSystem && <button type="button" className="ml-2 text-xs text-neutral-500 hover:underline" onClick={() => onOpenCampaigns(hypothesis)}>{t("Campaigns")} {formatMetric(summary?.campaignsCount ?? hypothesis.campaignsCount)}</button>}
                      {hypothesis.isSystem && <span className="ml-2 text-xs text-neutral-500">{t("Campaigns")} {formatMetric(summary?.campaignsCount ?? hypothesis.campaignsCount)}</span>}
                      {hypothesis.assignedMember && <MemberChip member={hypothesis.assignedMember} />}
                      {hypothesis.telegramChannel && <SourceChip source={hypothesis.telegramChannel} compact />}
                      {hypothesis.description && <div className="text-xs font-normal text-neutral-500">{hypothesis.description}</div>}
                    </div></div>
                </th>
                <td>{summary?.displaySpendByCurrency ? summary.displaySpendByCurrency.map((money) => <div key={money.currency}><DisplayMoneyAmount money={money} compact={false} /></div>) : <NativeMoney amount={spend} currency={currency} displayMode={moneySettings.currencyDisplayMode} />}</td>
                <td><div>{t("Pending")} <strong>{formatMetric(summary?.totalPendingSubscribers)}</strong></div><div>{t("Joined")} <strong>{formatMetric(joined)}</strong></div></td>
                <td><NativeMoney amount={summary?.displaySpendByCurrency ? summary.avgCpaDisplay : summary?.avgCpaDisplay ?? summary?.avgCpa} currency={currency} displayMode={moneySettings.currencyDisplayMode} /></td>
                <td><NativeMoney amount={spend != null && joined ? spend / joined : null} currency={currency} displayMode={moneySettings.currencyDisplayMode} /></td>
                <td>—</td>
                <td><AdHypothesisRowActions hypothesis={hypothesis} onOpenHistory={onOpenHistory} onEdit={onEdit} onToggleExclude={onToggleExclude} onDelete={onDelete} /></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

export function HypothesisCampaignsModal({
  hypothesis,
  moneySettings,
  rates,
  onClose,
}: {
  hypothesis: AdHypothesis | null;
  moneySettings: CampaignMoneySettings;
  rates: ExchangeRate[] | undefined;
  onClose: () => void;
}) {
  const displayCurrency = useFinanceValuationCurrency();
  const detailQuery = useQuery({
    queryKey: adHypothesisKeys.detail(hypothesis?.id, displayCurrency),
    queryFn: () => adHypothesesApi.get(hypothesis!.id, displayCurrency),
    enabled: Boolean(hypothesis?.id),
  });

  return (
    <Modal
      open={Boolean(hypothesis)}
      onClose={onClose}
      title={
        hypothesis ? `${hypothesis.name} campaigns` : "Hypothesis campaigns"
      }
      size="xl"
    >
      {detailQuery.isLoading ? <LoadingState /> : null}
      {detailQuery.error ? (
        <ErrorState text="Failed to load hypothesis campaigns." onRetry={() => void detailQuery.refetch()} />
      ) : null}
      {detailQuery.data?.campaigns?.length ? (
        <AdCampaignsTable
          campaigns={detailQuery.data.campaigns}
          moneySettings={moneySettings}
          rates={rates}
          showActions={false}
          showHypotheses={false}
        />
      ) : null}
      {!detailQuery.isLoading &&
      !detailQuery.error &&
      !detailQuery.data?.campaigns?.length ? (
        <EmptyState text="No campaigns in this hypothesis." />
      ) : null}
    </Modal>
  );
}

export function HypothesisInviteLinkHistoryModal({
  hypothesis,
  onClose,
}: {
  hypothesis: AdHypothesis | null;
  onClose: () => void;
}) {
  const [previewLink, setPreviewLink] = useState<TelegramInviteLink | null>(
    null,
  );
  const historyQuery = useQuery({
    queryKey: ["ad-hypothesis-history", hypothesis?.id],
    queryFn: () => adHypothesesApi.inviteLinkHistory(hypothesis!.id),
    enabled: Boolean(hypothesis?.id),
  });
  const history = historyQuery.data;

  return (
    <Modal
      open={Boolean(hypothesis)}
      onClose={onClose}
      title={hypothesis ? `${hypothesis.name} trend` : "Hypothesis trend"}
      size="xl"
    >
      {historyQuery.isLoading ? <LoadingState /> : null}
      {historyQuery.error ? (
        <ErrorState text="Failed to load hypothesis trend." onRetry={() => void historyQuery.refetch()} />
      ) : null}
      {history ? (
        <div className="space-y-4">
          <InviteLinkHistoryPanel
            title="Hypothesis invite-link trend"
            subtitle="Aggregate joined and pending requests across all linked campaigns after each sync."
            points={history.points}
            summary={history.summary}
          />
          <div className="rounded-lg border border-slate-800 bg-slate-900/20 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-300">
                Invite links breakdown
              </h3>
              <span className="text-xs text-slate-500">
                {formatMetric(history.summary.campaignsCount)} campaigns ·{" "}
                {formatMetric(history.summary.inviteLinksCount)} links
              </span>
            </div>
            <div className="space-y-2">
              {history.inviteLinks.map((link) => (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => setPreviewLink(link as TelegramInviteLink)}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-left transition-colors hover:border-slate-700 hover:bg-slate-950/60"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">
                      {link.name}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                      <p>
                        current {formatMetric(link.summary.currentJoinedCount)}{" "}
                        / peak {formatMetric(link.summary.peakJoinedCount)}
                      </p>
                      <p>
                        pending{" "}
                        {formatMetric(link.summary.currentRequestedCount)}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200">
                    drop {formatMetric(link.summary.drawdownPercent, 1)}%
                  </span>
                </button>
              ))}
            </div>
          </div>
          {previewLink ? (
            <InviteLinkPreviewModal
              inviteLink={previewLink}
              onClose={() => setPreviewLink(null)}
            />
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

export function CampaignSelectRow({
  campaign,
  checked,
  moneySettings,
  onToggle,
}: {
  campaign: AdCampaign;
  checked: boolean;
  moneySettings: CampaignMoneySettings;
  onToggle: () => void;
}) {
  const joined = campaign.analytics?.joinedCount ?? campaign.joinedCount ?? 0;
  const pending = campaignPendingCount(campaign);
  const attributed = campaignAttributedCount(campaign);
  const money = campaign.resultMoney;
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${checked ? "border-blue-700 bg-slate-900" : "border-slate-800 bg-slate-900/30 hover:border-slate-700"}`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="h-4 w-4 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-slate-100">
          {displayCampaignTitleWithDate(campaign, "prefix")}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {campaign.telegramChannel ? (
            <SourceChip source={campaign.telegramChannel} compact />
          ) : null}
          {campaign.assignedMember ? (
            <MemberChip member={campaign.assignedMember} />
          ) : null}
        </div>
        <div className="mt-2 truncate text-xs text-slate-300">
          {money
            ? <DisplayMoneyAmount money={{ amount: String(money.spend), currency: money.currency, rateUnavailable: money.rateUnavailable }} compact={false} />
            : <NativeMoney amount={campaign.price ?? campaign.costAmount} currency={campaign.currency} displayMode={moneySettings.currencyDisplayMode} />}
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-400">
          <span>Attributed {formatMetric(attributed)}</span>
          <span>Joined {formatMetric(joined)}</span>
          {pending > 0 ? <span>Pending {formatMetric(pending)}</span> : null}
        </div>
      </div>
    </label>
  );
}
