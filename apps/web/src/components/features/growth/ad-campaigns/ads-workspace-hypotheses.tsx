"use client";

import type { ComponentProps, MouseEventHandler } from "react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdCampaignsTable } from "@/components/features/growth/ad-campaigns/campaigns-table";
import { AdHypothesisAvatar } from "@/components/features/growth/ad-campaigns/ad-hypothesis-avatar";
import { AdHypothesisRowActions } from "@/components/features/growth/ad-campaigns/ad-hypothesis-row-actions";
import {
  adHypothesesApi,
  type AdCampaign,
  type AdCampaignKpiStatus,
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
import { useI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";
import {
  formatMetric,
  campaignPendingCount,
  campaignAttributedCount,
} from "./ads-workspace-campaign-summary";
import { displayCampaignTitleWithDate } from "./campaign-display-title";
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

function kpiMetricTextClass(status?: AdCampaignKpiStatus | null) {
  if (status === "good") return "text-emerald-300";
  if (status === "acceptable") return "text-yellow-200";
  if (status === "bad") return "text-rose-200";
  return "text-white";
}

function performanceCardClass(status?: AdCampaignKpiStatus | null) {
  if (status === "good") return "border-emerald-700/70 bg-emerald-950/20";
  if (status === "acceptable") return "border-yellow-700/70 bg-yellow-950/20";
  if (status === "bad") return "border-rose-700/70 bg-rose-950/20";
  return "border-slate-800 bg-slate-950/40";
}
function MemberChip({
  member,
}: {
  member: NonNullable<AdCampaign["assignedMember"]>;
}) {
  const { t } = useI18n();
  const label = member.user?.name || t("ads.workspace.memberFallback");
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
      title={t("ads.workspace.assignedMemberTitle", { name: label })}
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
function kpiStatusClass(status?: AdCampaignKpiStatus | null) {
  if (status === "good")
    return "border-emerald-700 bg-emerald-950/20 text-emerald-200";
  if (status === "acceptable")
    return "border-yellow-700 bg-yellow-950/20 text-yellow-200";
  if (status === "bad") return "border-rose-700 bg-rose-950/20 text-rose-200";
  return "border-slate-700 bg-slate-950/30 text-slate-300";
}

function kpiStatusLabel(status?: AdCampaignKpiStatus | null): TranslationKey {
  if (status === "good") return "ads.kpi_hit";
  if (status === "acceptable") return "ads.kpi_ok";
  if (status === "bad") return "ads.kpi_missed";
  return "ads.kpi_unknown";
}

function kpiStatusTitle(status?: AdCampaignKpiStatus | null): TranslationKey {
  if (status === "good") return "ads.cpa_is_inside_target_kpi_range";
  if (status === "acceptable") return "ads.cpa_is_inside_acceptable_kpi_range";
  if (status === "bad") return "ads.cpa_is_inside_stop_kpi_range";
  return "ads.kpi_range_or_enough_cpa_data_is_missing";
}

function KpiStatusBadge({
  status,
  onMouseEnter,
  onMouseLeave,
}: {
  status?: AdCampaignKpiStatus | null;
  onMouseEnter?: MouseEventHandler<HTMLSpanElement>;
  onMouseLeave?: MouseEventHandler<HTMLSpanElement>;
}) {
  const { t } = useI18n();
  return (
    <span
      className={`inline-flex rounded border px-2 py-0.5 text-xs ${kpiStatusClass(status)} ${status && status !== "unknown" && onMouseEnter ? "cursor-help" : ""}`}
      title={t(kpiStatusTitle(status))}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {t(kpiStatusLabel(status))}
    </span>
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
  const { t } = useI18n();
  return (
    <>
      {loading ? <LoadingState /> : null}
      {error ? (
        <ErrorState text={t("ads.workspace.hypothesesLoadError")} />
      ) : null}
      {!loading && !error && !hypotheses.length ? (
        <EmptyState text={t("ads.workspace.noHypotheses")} />
      ) : null}
      {hypotheses.length ? (
        <div className="table-scroll mb-5 w-full rounded-lg border border-neutral-800">
          <table className="w-full min-w-[880px] table-fixed text-left text-sm">
            <thead className="bg-slate-950 text-xs uppercase text-neutral-400">
              <tr>
                <th className="w-[52%] px-4 py-3 font-medium">{t("ads.workspace.hypothesisLabel")}</th>
                <th className="w-[38%] px-4 py-3 font-medium">{t("ads.performance")}</th>
                <th className="w-[10%] px-4 py-3 text-right font-medium">
                  {t("ads.actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800">
              {hypotheses.map((hypothesis, index) => (
                <tr
                  key={hypothesis.id}
                  className={`align-top text-slate-200 transition-colors hover:bg-neutral-900 ${index % 2 ? "bg-neutral-950" : "bg-black"}`}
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
                                {t("ads.workspace.systemTag")}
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
                                {t("ads.workspace.campaignsLabel")}{" "}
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
                                {t("ads.workspace.campaignsLabel")} {" "}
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
                    <div
                      className={`rounded-xl border p-3 ${performanceCardClass(hypothesis.summary?.kpiStatus)}`}
                    >
                      <div className="mb-3 flex items-start justify-between gap-2">
                        <KpiStatusBadge
                          status={hypothesis.summary?.kpiStatus}
                        />
                      </div>
                      <div className="grid grid-cols-[minmax(90px,1fr)_minmax(80px,0.75fr)_minmax(80px,0.85fr)] gap-3">
                        <div>
                          <p className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
                            {t("ads.spend")}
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
                          <p className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
                            {t("ads.attributed")}
                          </p>
                          <p
                            className={`font-semibold leading-snug ${kpiMetricTextClass(hypothesis.summary?.kpiStatus)}`}
                          >
                            {formatMetric(
                              hypothesis.summary?.totalAttributedSubscribers,
                            )}
                          </p>
                          <div className="mt-1 space-y-0.5 text-xs leading-snug text-slate-500">
                            <p>
                              {t("ads.joined")}{" "}
                              {formatMetric(
                                hypothesis.summary?.totalJoinedSubscribers,
                              )}
                            </p>
                            {Number(
                              hypothesis.summary?.totalPendingSubscribers ?? 0,
                            ) > 0 ? (
                              <p>
                                {t("ads.pending")}{" "}
                                {formatMetric(
                                  hypothesis.summary?.totalPendingSubscribers,
                                )}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <div>
                          <p className="mb-1 text-[10px] uppercase tracking-wide text-slate-500">
                            CPA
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
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <div className="flex justify-end">
                      <AdHypothesisRowActions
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
  const { t } = useI18n();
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
      title={hypothesis ? t("ads.workspace.hypothesisCampaignsTitleForName", { name: hypothesis.name }) : t("ads.workspace.hypothesisCampaignsTitle")}
      size="xl"
    >
      {detailQuery.isLoading ? <LoadingState /> : null}
      {detailQuery.error ? (
        <ErrorState text={t("ads.workspace.hypothesisCampaignsLoadError")} onRetry={() => void detailQuery.refetch()} />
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
        <HypothesisCampaignsEmptyState />
      ) : null}
    </Modal>
  );
}

export function HypothesisCampaignsEmptyState() {
  const { t } = useI18n();
  return <EmptyState text={t("ads.workspace.noCampaignsInHypothesis")} />;
}

export function HypothesisInviteLinkHistoryModal({
  hypothesis,
  onClose,
}: {
  hypothesis: AdHypothesis | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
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
      title={hypothesis ? t("ads.workspace.hypothesisTrendTitleForName", { name: hypothesis.name }) : t("ads.workspace.hypothesisTrendTitle")}
      size="xl"
    >
      {historyQuery.isLoading ? <LoadingState /> : null}
      {historyQuery.error ? (
        <ErrorState text={t("ads.workspace.hypothesisTrendLoadError")} onRetry={() => void historyQuery.refetch()} />
      ) : null}
      {history ? (
        <div className="space-y-4">
          <InviteLinkHistoryPanel
            title={t("ads.workspace.hypothesisInviteLinkTrendTitle")}
            subtitle={t("ads.workspace.hypothesisInviteLinkTrendDescription")}
            points={history.points}
            summary={history.summary}
          />
          <div className="rounded-lg border border-slate-800 bg-slate-900/20 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-300">
                {t("ads.workspace.inviteLinksBreakdown")}
              </h3>
              <span className="text-xs text-slate-500">
                {t("ads.workspace.campaignsAndLinksCount", {
                  campaigns: formatMetric(history.summary.campaignsCount),
                  links: formatMetric(history.summary.inviteLinksCount),
                })}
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
                        {t("ads.workspace.currentAndPeakJoined", {
                          current: formatMetric(link.summary.currentJoinedCount),
                          peak: formatMetric(link.summary.peakJoinedCount),
                        })}
                      </p>
                      <p>
                        {t("ads.workspace.pendingCount", {
                          count: formatMetric(link.summary.currentRequestedCount),
                        })}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200">
                    {t("ads.workspace.dropPercent", {
                      percent: formatMetric(link.summary.drawdownPercent, 1),
                    })}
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
  const { t } = useI18n();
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
          <span>{t("ads.workspace.attributedCount", { count: formatMetric(attributed) })}</span>
          <span>{t("ads.workspace.joinedCount", { count: formatMetric(joined) })}</span>
          {pending > 0 ? <span>{t("ads.workspace.pendingCount", { count: formatMetric(pending) })}</span> : null}
        </div>
      </div>
    </label>
  );
}
