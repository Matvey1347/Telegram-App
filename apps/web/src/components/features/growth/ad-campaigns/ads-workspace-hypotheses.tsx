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
import { CampaignListTable, campaignTableRowClass, compactCampaignRowClass, compactCampaignTableClass, isInteractiveClickTarget } from "./campaign-list-presentation";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { CampaignPerformanceCard, CampaignPerformanceMetrics } from "./campaign-performance-card";
import { KpiStatusBadge } from "./campaign-kpi-status-badge";
import { kpiMetricTextClass } from "./campaign-performance-metrics";
import { ClassicHypothesisRowActions } from "./classic-hypothesis-row-actions";
import { useCampaignText } from "./use-campaign-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { SourceChip } from "./ads-workspace-source-chip";
import { useUiText } from "@/i18n/ui-text";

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
  const tx = useUiText();
  const label = member.user?.name || tx("Member");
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
      title={tx("Assigned member: {label}\nClick to open workspace members.\nCtrl/Cmd + click opens it in a new tab.", { label })}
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
/** Says what an unsubscribe percentage is made of: recorded leaves or a drop from the peak. */
function UnsubscribedNote({ left, joined, estimated }: { left: number; joined: number; estimated: boolean }) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const values = { left, joined };
  const note = estimated ? {
    hint: i18n?.t("ads.membership_estimated_hint") ?? tx("Estimated by the drop from the highest synced subscriber count of the links; recorded leaves are used where available."),
    sample: i18n?.t("ads.membership_estimated_sample", values) ?? tx("{left} of {joined}", values),
    label: i18n?.t("ads.membership_estimated") ?? tx("Estimate"),
  } : {
    hint: i18n?.t("ads.membership_incomplete_hint") ?? tx("Only recorded joins and leaves are counted; older activity may be missing."),
    sample: i18n?.t("ads.membership_sample", values) ?? tx("{left} of {joined} recorded", values),
    label: i18n?.t("ads.membership_incomplete") ?? tx("Incomplete data"),
  };
  return <div className="text-xs font-medium text-amber-700" title={note.hint}><div>{note.sample}</div><div>{note.label}</div></div>;
}

function CompactHypothesesSection({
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
  onEdit?: (hypothesis: AdHypothesis) => void;
  onDelete?: (hypothesis: AdHypothesis) => void;
  onOpenCampaigns: (hypothesis: AdHypothesis) => void;
  onOpenHistory: (hypothesis: AdHypothesis) => void;
  onToggleExclude?: (
    hypothesis: AdHypothesis,
    excludeFromAnalytics: boolean,
  ) => void;
}) {
  const tx = useUiText();
  const t = useCampaignText();
  const i18n = useOptionalI18n();
  return (
    <>
      {loading ? <LoadingState /> : null}
      {error ? (
        <ErrorState text={tx("Failed to load hypotheses.")} />
      ) : null}
      {!loading && !error && !hypotheses.length ? (
        <EmptyState text={tx("No hypotheses yet.")} />
      ) : null}
      {hypotheses.length ? (
        <div className="mb-5 overflow-x-auto">
          <table className={compactCampaignTableClass}>
            <thead className="text-neutral-500"><tr>
              <th className="text-left">{t("Hypothesis")}</th>
              <th>{t("Spend")}</th><th>{t("Attributed")}</th>
              <th>{i18n?.t("ads.per_request") ?? tx("Per request")}</th>
              <th>{i18n?.t("ads.per_subscriber") ?? tx("Per subscriber")}</th>
              <th>{i18n?.t("ads.unsubscribed_share") ?? tx("Unsubscribed")}</th>
              <th><span className="sr-only">{t("Actions")}</span></th>
            </tr></thead>
            <tbody>{hypotheses.map((hypothesis) => {
              const summary = hypothesis.summary;
              const currency = summary?.displayCurrency ?? moneySettings.primaryCurrency;
              const spend = summary?.totalSpendDisplay ?? (summary?.displaySpendByCurrency ? null : summary?.totalSpend);
              const joined = summary?.totalJoinedSubscribers;
              const observedJoined = summary?.observedMembershipJoined;
              const observedLeft = summary?.observedMembershipLeft;
              const churn = observedJoined && observedLeft != null ? (observedLeft / observedJoined).toLocaleString(i18n?.locale, { style: "percent", maximumFractionDigits: 1 }) : "—";
              const cpa = summary?.displaySpendByCurrency ? summary.avgCpaDisplay : summary?.avgCpaDisplay ?? summary?.avgCpa;
              const tone = { good: "text-emerald-600", acceptable: "text-yellow-600", bad: "text-red-600", unknown: "" }[summary?.kpiStatus ?? "unknown"];
              const label = hypothesis.isSystem && hypothesis.systemScope?.kind === "all_channels"
                ? i18n?.t("ads.all_channels") ?? "All channels"
                : hypothesis.isSystem && hypothesis.systemScope?.kind === "network"
                  ? `${i18n?.t("ads.network") ?? "Network"}: ${hypothesis.name.replace(/^Network:\s*/, "")}`
                  : hypothesis.name;
              const amount = (value: number | null | undefined) => value == null ? "—" : <DisplayMoneyAmount money={{ amount: String(value), currency }} compact={false} />;
              return <tr key={hypothesis.id} className={`${compactCampaignRowClass} cursor-pointer`}
                onClick={(event) => { if (!isInteractiveClickTarget(event.target)) onOpenHistory(hypothesis); }}>
                <th scope="row" className="min-w-60 text-left">
                  <div className="flex items-center gap-3"><AdHypothesisAvatar hypothesis={hypothesis} compactTable displayName={label} />
                    <div className="min-w-0"><button type="button" className="font-semibold hover:underline focus-visible:outline" onClick={() => onOpenHistory(hypothesis)}>{label}</button>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-normal text-neutral-500">
                      {!hypothesis.isSystem ? <button type="button" className="hover:underline" onClick={() => onOpenCampaigns(hypothesis)}>{i18n?.t("ads.campaign_count") ?? tx("Campaigns")}: {formatMetric(summary?.campaignsCount ?? hypothesis.campaignsCount)}</button> : <span>{i18n?.t("ads.campaign_count") ?? tx("Campaigns")}: {formatMetric(summary?.campaignsCount ?? hypothesis.campaignsCount)}</span>}
                      {hypothesis.assignedMember && <MemberChip member={hypothesis.assignedMember} />}
                      {hypothesis.telegramChannel && <SourceChip source={hypothesis.telegramChannel} compact />}
                      </div>
                      {hypothesis.description && <div className="text-xs font-normal text-neutral-500">{hypothesis.description}</div>}
                    </div></div>
                </th>
                <td>{summary?.displaySpendByCurrency ? summary.displaySpendByCurrency.map((money) => <div key={money.currency}><DisplayMoneyAmount money={money} compact={false} /></div>) : amount(spend)}</td>
                <td><div>{t("Pending")} <strong>{formatMetric(summary?.totalPendingSubscribers)}</strong></div><div>{t("Joined")} <strong>{formatMetric(joined)}</strong></div></td>
                <td className={tone}>{amount(cpa)}</td>
                <td>{amount(cpa != null && spend != null && joined ? spend / joined : null)}</td>
                <td>{churn}{churn !== "—" && <UnsubscribedNote left={observedLeft!} joined={observedJoined!} estimated={Boolean(summary?.membershipEstimated)} />}</td>
                <td><AdHypothesisRowActions hypothesis={hypothesis} onEdit={onEdit} onToggleExclude={onToggleExclude} onDelete={onDelete} /></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      ) : null}
    </>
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
  onEdit?: (hypothesis: AdHypothesis) => void;
  onDelete?: (hypothesis: AdHypothesis) => void;
  onOpenCampaigns: (hypothesis: AdHypothesis) => void;
  onOpenHistory: (hypothesis: AdHypothesis) => void;
  onToggleExclude?: (
    hypothesis: AdHypothesis,
    excludeFromAnalytics: boolean,
  ) => void;
}) {
  const t = useCampaignText();
  const tx = useUiText();
  const isV2 = useIsV2();
  if (isV2) return <CompactHypothesesSection hypotheses={hypotheses} loading={loading} error={error} moneySettings={moneySettings} onEdit={onEdit} onDelete={onDelete} onOpenCampaigns={onOpenCampaigns} onOpenHistory={onOpenHistory} onToggleExclude={onToggleExclude} />;
  return (
    <>
      {loading ? <LoadingState /> : null}
      {error ? (
        <ErrorState text={tx("Failed to load hypotheses.")} />
      ) : null}
      {!loading && !error && !hypotheses.length ? (
        <EmptyState text={tx("No hypotheses yet.")} />
      ) : null}
      {hypotheses.length ? (
        <CampaignListTable tableClassName="w-full min-w-[880px] table-fixed text-left text-sm">
            <thead className="bg-slate-950 text-xs uppercase text-neutral-400">
              <tr>
                <th className="w-[52%] px-4 py-3 font-medium">{tx("Hypothesis")}</th>
                <th className="w-[38%] px-4 py-3 font-medium">{tx("Performance")}</th>
                <th className="w-[10%] px-4 py-3 text-right font-medium">
                  {tx("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800">
              {hypotheses.map((hypothesis, index) => (
                <tr
                  key={hypothesis.id}
                  className={campaignTableRowClass(index)}
                >
                  <td className="px-4 py-4">
                    <div className="space-y-3">
                      <div className="flex items-start gap-3">
                        <AdHypothesisAvatar hypothesis={hypothesis} />
                        <div className="min-w-0">
                          <p className="font-semibold text-white">
                            {hypothesis.name}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            {hypothesis.isSystem ? (
                              <span className="rounded-full border border-cyan-700/80 bg-cyan-950/40 px-2 py-0.5 text-xs font-medium text-cyan-200">
                                {tx("System")}
                              </span>
                            ) : null}
                            {hypothesis.assignedMember ? (
                              <MemberChip member={hypothesis.assignedMember} />
                            ) : null}
                            {hypothesis.telegramChannel ? (
                              <SourceChip
                                source={hypothesis.telegramChannel}
                                compact
                              />
                            ) : null}
                            {hypothesis.isSystem ? (
                              <span className="inline-flex items-center rounded-full border border-slate-700 px-2 py-0.5 text-xs text-slate-300">
                                {tx("Campaigns")}{" "}
                                {formatMetric(
                                  hypothesis.summary?.campaignsCount ??
                                    hypothesis.campaignsCount,
                                )}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onOpenCampaigns(hypothesis)}
                                className="inline-flex items-center rounded-full border border-blue-700 px-2 py-0.5 text-xs text-blue-200 transition-colors hover:border-blue-500 hover:text-white"
                              >
                                {tx("Campaigns")}{" "}
                                {formatMetric(
                                  hypothesis.summary?.campaignsCount ??
                                    hypothesis.campaignsCount,
                                )}
                              </button>
                            )}
                          </div>
                          {hypothesis.description ? (
                            <p className="mt-2 line-clamp-2 text-xs text-slate-500">
                              {hypothesis.description}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <CampaignPerformanceCard status={hypothesis.summary?.kpiStatus}>
                      <CampaignPerformanceMetrics>
                        <div>
                          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                            {tx("Spend")}
                          </p>
                          {hypothesis.summary?.displaySpendByCurrency
                            ? hypothesis.summary.displaySpendByCurrency.map((money) => (
                                <div key={money.currency} className="font-semibold leading-snug text-white">
                                  <DisplayMoneyAmount money={money} compact={false} />
                                </div>
                              ))
                            : <NativeMoney
                            amount={
                              hypothesis.summary?.totalSpendDisplay ??
                              hypothesis.summary?.totalSpend
                            }
                            currency={
                              hypothesis.summary?.displayCurrency ??
                              moneySettings.primaryCurrency
                            }
                            displayMode={moneySettings.currencyDisplayMode}
                            className="font-semibold leading-snug text-white"
                          />}
                        </div>
                        <div>
                          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                            {tx("Attributed")}
                          </p>
                          <p
                            className={`font-semibold leading-snug ${kpiMetricTextClass(hypothesis.summary?.kpiStatus)}`}
                          >
                            {formatMetric(
                              hypothesis.summary?.totalAttributedSubscribers,
                            )}
                          </p>
                          <div className="mt-0.5 space-y-0.5 text-[11px] leading-snug text-slate-500">
                            <p>
                              {tx("Joined")}{" "}
                              {formatMetric(
                                hypothesis.summary?.totalJoinedSubscribers,
                              )}
                            </p>
                            {Number(
                              hypothesis.summary?.totalPendingSubscribers ?? 0,
                            ) > 0 ? (
                              <p>
                                {t("Pending")}{" "}
                                {formatMetric(
                                  hypothesis.summary?.totalPendingSubscribers,
                                )}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <div>
                          <p className="mb-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                            {tx("CPA")}
                          </p>
                          <NativeMoney
                            amount={
                              hypothesis.summary?.displaySpendByCurrency
                                ? hypothesis.summary.avgCpaDisplay
                                : hypothesis.summary?.avgCpaDisplay ?? hypothesis.summary?.avgCpa
                            }
                            currency={
                              hypothesis.summary?.displayCurrency ??
                              moneySettings.primaryCurrency
                            }
                            displayMode={moneySettings.currencyDisplayMode}
                            className={`font-semibold leading-snug ${kpiMetricTextClass(hypothesis.summary?.kpiStatus)}`}
                          />
                        </div>
                      </CampaignPerformanceMetrics>
                      <div className="mt-2">
                        <KpiStatusBadge status={hypothesis.summary?.kpiStatus} />
                      </div>
                    </CampaignPerformanceCard>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex justify-end">
                      <ClassicHypothesisRowActions
                        hypothesis={hypothesis}
                        onOpenHistory={onOpenHistory}
                        onEdit={onEdit}
                        onToggleExclude={onToggleExclude}
                        onDelete={onDelete}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
        </CampaignListTable>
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
  const tx = useUiText();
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
        hypothesis ? tx("{name} campaigns", { name: hypothesis.name }) : tx("Hypothesis campaigns")
      }
      size="xl"
    >
      {detailQuery.isLoading ? <LoadingState /> : null}
      {detailQuery.error ? (
        <ErrorState text={tx("Failed to load hypothesis campaigns.")} onRetry={() => void detailQuery.refetch()} />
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
        <EmptyState text={tx("No campaigns in this hypothesis.")} />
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
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const t = useCampaignText();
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
      title={hypothesis?.name ?? i18n?.t("ads.hypothesis_history") ?? tx("Hypothesis invite-link trend")}
      size="xl"
    >
      {historyQuery.isLoading ? <LoadingState /> : null}
      {historyQuery.error ? (
        <ErrorState text={i18n?.t("ads.hypothesis_history_error") ?? tx("Failed to load hypothesis trend.")} onRetry={() => void historyQuery.refetch()} />
      ) : null}
      {history ? (
        <div className="space-y-4">
          <InviteLinkHistoryPanel
            flat
            title={i18n?.t("ads.hypothesis_history") ?? tx("Hypothesis invite-link trend")}
            subtitle={i18n?.t("ads.hypothesis_history_subtitle") ?? tx("Aggregate joined and pending requests across all linked campaigns after each sync.")}
            points={history.points}
            summary={history.summary}
          />
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-300">
                {t("Invite links breakdown")}
              </h3>
              <span className="text-xs text-slate-500">
                {formatMetric(history.summary.campaignsCount)} {t("Campaigns")} ·{" "}
                {formatMetric(history.summary.inviteLinksCount)} {t("links")}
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
                        {t("current")} {formatMetric(link.summary.currentJoinedCount)}{" "}
                        / {t("peak")} {formatMetric(link.summary.peakJoinedCount)}
                      </p>
                      <p>
                        {t("Pending")}{" "}
                        {formatMetric(link.summary.currentRequestedCount)}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200">
                    {t("drop")} {formatMetric(link.summary.drawdownPercent, 1)}%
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
  const t = useCampaignText();
  const tx = useUiText();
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
          <span>{tx("Attributed")} {formatMetric(attributed)}</span>
          <span>{tx("Joined")} {formatMetric(joined)}</span>
          {pending > 0 ? <span>{t("Pending")} {formatMetric(pending)}</span> : null}
        </div>
      </div>
    </label>
  );
}
