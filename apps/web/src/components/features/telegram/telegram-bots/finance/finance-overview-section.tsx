"use client";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  BadgeDollarSign,
  CircleDollarSign,
  CreditCard,
  Cpu,
  Gift,
  ReceiptText,
  TrendingUp,
  UserRoundCheck,
  UsersRound,
} from "lucide-react";
import type { BotBillingOverviewView } from "@telegram-system/shared";
import { Card } from "@/components/ui/primitives";
import { QueryContentState } from "@/components/ui/query-content-state";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";
import {
  formatBillingDate,
  formatAiCost,
  formatBillingMoney,
} from "./finance-billing-format";
import { useUiLocale, useUiText } from "@/i18n/ui-text";
export function FinanceOverviewSection({ botId, environment = "PRODUCTION" }: {
  botId: string;
  environment?: "LOCAL" | "PRODUCTION";
}) {
  const tx = useUiText();
  const overview = useQuery({
    queryKey: botBillingKeys.overview(botId, environment),
    queryFn: () => botBillingApi.overview(botId, environment),
  });
  return (
    <QueryContentState
      isLoading={overview.isLoading}
      isError={overview.isError}
      isEmpty={!overview.data}
      loadingText={tx("Loading billing overview")}
      errorText={tx("Could not load Finance billing overview.")}
      emptyText={tx("Billing overview is unavailable")}
      onRetry={() => void overview.refetch()}
    >
      {overview.data ? <Overview data={overview.data} /> : null}
    </QueryContentState>
  );
}
const activityLabels: Record<BotBillingOverviewView["recentActivity"][number]["type"], string> = {
  SUBSCRIPTION: "Subscription",
  PAYMENT_SUCCEEDED: "Payment received",
  PAYMENT_FAILED: "Payment failed",
};

function Overview({ data }: { data: BotBillingOverviewView }) {
  const tx = useUiText();
  const locale = useUiLocale();
  const analytics = data.analytics;
  const conversion = analytics.registeredUsers
    ? (analytics.paidUsers / analytics.registeredUsers) * 100
    : 0;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          icon={UsersRound}
          label={tx("Registered users")}
          value={analytics.registeredUsers}
        />
        <Metric
          icon={UserRoundCheck}
          label={tx("Paying users")}
          value={analytics.paidUsers}
        />
        <Metric
          icon={Gift}
          label={tx("Granted users")}
          value={analytics.grantedUsers}
        />
        <Metric
          icon={AlertTriangle}
          label={tx("Failed payments")}
          value={analytics.failedPayments}
          attention={analytics.failedPayments > 0}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Metric
          icon={CreditCard}
          label={tx("Active subscriptions")}
          value={analytics.activeSubscriptions}
        />
        <Metric
          icon={Gift}
          label={tx("Without subscription")}
          value={analytics.freeUsers}
        />
        <Metric
          icon={TrendingUp}
          label={tx("Conversion")}
          value={`${conversion.toFixed(1)}%`}
        />
        <Metric
          icon={ReceiptText}
          label={tx("Monthly subscribers")}
          value={analytics.monthly}
        />
        <Metric
          icon={BadgeDollarSign}
          label={tx("Yearly subscribers")}
          value={analytics.yearly}
        />
        <Metric
          icon={CircleDollarSign}
          label={tx("Canceled")}
          value={analytics.canceled}
        />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <MoneyRows
          title="MRR"
          description={tx("Contracted monthly recurring revenue")}
          rows={analytics.mrr}
        />
        <MoneyRows
          title={tx("Collected revenue")}
          description={tx("Successful payments")}
          rows={analytics.collectedRevenue}
        />
      </div>
      <AiUsagePanel data={data.aiUsage} />
      {data.recentActivity.length ? (
        <Card>
          <h2 className="font-semibold text-white">{tx("Recent activity")}</h2>
          <div className="mt-3 divide-y divide-neutral-800">
            {data.recentActivity.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span className="text-neutral-200">
                  {tx(activityLabels[item.type])}
                  {item.plan ? ` · ${item.plan.name}` : ""}
                  {item.amountMinor != null
                    ? ` · ${formatBillingMoney(item.amountMinor, item.currency)}`
                    : ""}
                </span>
                <span className="text-xs text-neutral-500">
                  {formatBillingDate(item.occurredAt, locale)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

function AiUsagePanel({ data }: { data: BotBillingOverviewView["aiUsage"] }) {
  const tx = useUiText();
  const locale = useUiLocale();
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-lg border border-neutral-700 bg-neutral-950 p-2 text-sky-300">
            <Cpu size={20} />
          </div>
          <div>
            <h2 className="font-semibold text-white">
              {tx("AI usage · current month")}
            </h2>
            <p className="text-xs text-neutral-500">
              {tx("Recorded provider usage for this bot across Local and Production")}
            </p>
          </div>
        </div>
        <p className="text-xl font-semibold tabular-nums text-white">
          {formatAiCost(
            data.requests === data.unpricedRequests
              ? null
              : data.estimatedCostMicros,
          )}
        </p>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-4">
        {[
          ["AI requests", data.requests.toLocaleString()],
          ["Input tokens", data.inputTokens.toLocaleString()],
          ["Cached input", data.cachedInputTokens.toLocaleString()],
          ["Output tokens", data.outputTokens.toLocaleString()],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-lg border border-neutral-800 bg-neutral-950/40 p-3"
          >
            <p className="text-xs text-neutral-500">{tx(label)}</p>
            <p className="mt-1 font-medium tabular-nums text-white">{value}</p>
          </div>
        ))}
      </div>
      {!data.requests && (
        <p className="mt-3 text-xs text-neutral-400">
          {tx("No AI receipts recorded for this bot this month.")}
          {data.lastRecordedAt && ` ${tx("Last recorded request: {value}.", { value: new Date(data.lastRecordedAt).toLocaleDateString(locale) })}`}
        </p>
      )}
      {data.unpricedRequests ? (
        <p className="mt-3 text-xs text-amber-300">
          {tx("Requests without token usage or a price yet: {count}. They are excluded from the cost total.", { count: data.unpricedRequests })}
        </p>
      ) : null}
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <UsageTable
          title={tx("By model")}
          rows={data.byModel.map((row) => ({
            key: row.model,
            label: row.model,
            detail: tx("Requests: {requests} · Tokens: {tokens}", { requests: row.requests, tokens: (row.inputTokens + row.outputTokens).toLocaleString() }),
            cost: row.estimatedCostMicros,
          }))}
        />
        <UsageTable
          title={tx("By user")}
          rows={data.byUser.map((row) => ({
            key: row.telegramBotUserId,
            label: row.username
              ? `@${row.username}`
              : row.firstName || row.telegramUserId,
            detail: tx("{plan} · Requests: {requests} · Telegram {id}", { plan: row.planName ?? tx("Free"), requests: row.requests, id: row.telegramUserId }),
            cost: row.estimatedCostMicros,
          }))}
        />
      </div>
    </Card>
  );
}

function UsageTable({
  title,
  rows,
}: {
  title: string;
  rows: Array<{
    key: string;
    label: string;
    detail: string;
    cost: number | null;
  }>;
}) {
  const tx = useUiText();
  return (
    <div>
      <h3 className="text-sm font-medium text-neutral-300">{title}</h3>
      {rows.length ? (
        <div className="mt-2 divide-y divide-neutral-800 rounded-lg border border-neutral-800">
          {rows.map((row) => (
            <div
              key={row.key}
              className="flex items-center justify-between gap-3 p-3 text-sm"
            >
              <div className="min-w-0">
                <p className="truncate text-white">{row.label}</p>
                <p className="truncate text-xs text-neutral-500">
                  {row.detail}
                </p>
              </div>
              <span className="shrink-0 tabular-nums text-neutral-200">
                {formatAiCost(row.cost)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-sm text-neutral-500">{tx("No AI requests yet.")}</p>
      )}
    </div>
  );
}
function Metric({
  label,
  value,
  attention = false,
  icon: Icon,
}: {
  label: string;
  value: number | string;
  attention?: boolean;
  icon: typeof AlertTriangle;
}) {
  return (
    <Card
      className={`flex items-center gap-3 p-3 ${attention ? "border-amber-700/70" : ""}`}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-neutral-700 bg-neutral-950 text-sky-300">
        <Icon size={18} aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="truncate text-xs text-neutral-500">{label}</p>
        <p
          className={`mt-0.5 flex items-center gap-1.5 text-xl font-semibold ${attention ? "text-amber-300" : "text-white"}`}
        >
          {attention ? <Icon size={15} aria-hidden /> : null}
          {typeof value === "number" ? value.toLocaleString() : value}
        </p>
      </div>
    </Card>
  );
}
function MoneyRows({
  title,
  description,
  rows,
}: {
  title: string;
  description: string;
  rows: Array<{ currency: string | null; amountMinor: number }>;
}) {
  const tx = useUiText();
  return (
    <Card>
      <h2 className="font-semibold text-white">{title}</h2>
      <p className="mt-1 text-xs text-neutral-500">{description}</p>
      {rows.length ? (
        <div className="mt-3 space-y-2">
          {rows.map((row) => (
            <div
              key={row.currency ?? "unknown"}
              className="flex justify-between border-b border-neutral-800 pb-2 text-sm last:border-0"
            >
              <span className="text-neutral-400">
                {row.currency ?? tx("Unknown currency")}
              </span>
              <span className="font-medium text-white">
                {formatBillingMoney(row.amountMinor, row.currency)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-neutral-400">{tx("No payments yet.")}</p>
      )}
    </Card>
  );
}
