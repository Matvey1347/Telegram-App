"use client";

import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { BotBillingOverviewView } from "@telegram-system/shared";
import { QueryContentState } from "@/components/ui/query-content-state";
import { Card, Row } from "@/components/ui/v2/primitives";
import { formatDate } from "@/lib/date-format";
import { botBillingApi } from "@/lib/features/finance/bot-billing-api";
import { botBillingKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { formatAiCost, formatBillingMoney } from "../finance/finance-billing-format";
import { Figures } from "./bot-figures";
import { useBotText } from "./use-bot-text";

/** Everything the classic overview shows, in the v2 design. */
export function FinanceOverviewV2({ botId, environment }: { botId: string; environment: "LOCAL" | "PRODUCTION" }) {
  const say = useBotText();
  const overview = useQuery({
    queryKey: botBillingKeys.overview(botId, environment),
    queryFn: () => botBillingApi.overview(botId, environment),
  });
  return (
    <QueryContentState
      isLoading={overview.isLoading}
      isError={overview.isError}
      isEmpty={!overview.data}
      loadingText={say("botPanel.loading")}
      errorText={say("botPanel.loadFailed")}
      emptyText={say("botPanel.empty")}
      onRetry={() => void overview.refetch()}
    >
      {overview.data ? <Overview data={overview.data} /> : null}
    </QueryContentState>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="text-[17px] font-[680]">{title}</h2>
      {hint ? <p className="text-[13px] text-neutral-500">{hint}</p> : null}
      <div className="mt-2">{children}</div>
    </section>
  );
}

function Overview({ data }: { data: BotBillingOverviewView }) {
  const say = useBotText();
  const locale = useOptionalI18n()?.locale;
  const { analytics, recentActivity } = data;
  const conversion = analytics.registeredUsers ? (analytics.paidUsers / analytics.registeredUsers) * 100 : 0;
  return (
    <div className="space-y-6">
      <Section title={say("botPanel.main")}>
        <Figures
          wide
          label={say("botPanel.main")}
          items={[
            { label: say("botPanel.registered"), value: analytics.registeredUsers },
            { label: say("botPanel.paid"), value: analytics.paidUsers },
            { label: say("botPanel.conversion"), value: `${conversion.toFixed(1)}%` },
            { label: say("botPanel.failedPayments"), value: analytics.failedPayments, alert: analytics.failedPayments > 0 },
          ]}
        />
      </Section>
      <Section title={say("botPanel.subscriptions")}>
        <Figures
          wide
          label={say("botPanel.subscriptions")}
          items={[
            { label: say("botPanel.activeSubscriptions"), value: analytics.activeSubscriptions },
            { label: say("botPanel.monthly"), value: analytics.monthly },
            { label: say("botPanel.yearly"), value: analytics.yearly },
            { label: say("botPanel.canceled"), value: analytics.canceled },
            { label: say("botPanel.granted"), value: analytics.grantedUsers },
            { label: say("botPanel.free"), value: analytics.freeUsers },
          ]}
        />
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Money title={say("botPanel.mrr")} rows={analytics.mrr} />
        <Money title={say("botPanel.collected")} hint={say("botPanel.collectedHint")} rows={analytics.collectedRevenue} />
      </div>
      <AiUsage data={data.aiUsage} />
      {recentActivity.length ? (
        <Section title={say("botPanel.activity")}>
          <Card className="py-1">
            {recentActivity.map((item) => (
              <Row
                key={item.id}
                title={[say(`botPanel.${item.type}`), item.plan?.name].filter(Boolean).join(" · ")}
                caption={formatDate(item.occurredAt, locale)}
                amount={item.amountMinor == null ? null : formatBillingMoney(item.amountMinor, item.currency)}
              />
            ))}
          </Card>
        </Section>
      ) : null}
    </div>
  );
}

function Money({ title, hint, rows }: { title: string; hint?: string; rows: Array<{ currency: string | null; amountMinor: number }> }) {
  const say = useBotText();
  return (
    <Section title={title} hint={hint}>
      {rows.length ? (
        <Card className="py-1">
          {rows.map((row) => (
            <Row
              key={row.currency ?? "unknown"}
              title={row.currency ?? say("botPanel.unknownCurrency")}
              amount={formatBillingMoney(row.amountMinor, row.currency)}
            />
          ))}
        </Card>
      ) : (
        <p className="text-[15px] text-neutral-500">{say("botPanel.noPayments")}</p>
      )}
    </Section>
  );
}

function AiUsage({ data }: { data: BotBillingOverviewView["aiUsage"] }) {
  const say = useBotText();
  const locale = useOptionalI18n()?.locale;
  // Nothing is priced yet: an unknown cost must not look like zero.
  const cost = data.requests === data.unpricedRequests ? null : data.estimatedCostMicros;
  return (
    <Section title={say("botPanel.aiUsage")} hint={say("botPanel.aiHint")}>
      {data.requests ? (
        <div className="space-y-4">
          <Figures
            wide
            label={say("botPanel.aiUsage")}
            items={[
              { label: say("botPanel.aiCost"), value: formatAiCost(cost) },
              { label: say("botPanel.aiRequests"), value: data.requests },
              { label: say("botPanel.aiInput"), value: data.inputTokens },
              { label: say("botPanel.aiCached"), value: data.cachedInputTokens },
              { label: say("botPanel.aiOutput"), value: data.outputTokens },
            ]}
          />
          {data.unpricedRequests ? (
            <p className="text-[13px] text-amber-300">{say("botPanel.aiUnpriced", { count: data.unpricedRequests })}</p>
          ) : null}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Usage
              title={say("botPanel.byModel")}
              rows={data.byModel.map((row) => ({
                id: row.model,
                title: row.model,
                caption: say("botPanel.modelDetail", { requests: row.requests, tokens: (row.inputTokens + row.outputTokens).toLocaleString() }),
                cost: row.estimatedCostMicros,
              }))}
            />
            <Usage
              title={say("botPanel.byUser")}
              rows={data.byUser.map((row) => ({
                id: row.telegramBotUserId,
                title: row.username ? `@${row.username}` : row.firstName || row.telegramUserId,
                caption: say("botPanel.userDetail", { plan: row.planName ?? say("botPanel.freePlan"), requests: row.requests, id: row.telegramUserId }),
                cost: row.estimatedCostMicros,
              }))}
            />
          </div>
        </div>
      ) : (
        <p className="text-[15px] text-neutral-500">
          {say("botPanel.aiNone")}
          {data.lastRecordedAt ? ` ${say("botPanel.aiLast", { date: formatDate(data.lastRecordedAt, locale) })}` : null}
        </p>
      )}
    </Section>
  );
}

function Usage({ title, rows }: { title: string; rows: Array<{ id: string; title: string; caption: string; cost: number | null }> }) {
  if (!rows.length) return null;
  return (
    <Card className="pb-1">
      <h3 className="text-[15px] font-[640]">{title}</h3>
      {rows.map((row) => (
        <Row key={row.id} title={row.title} caption={row.caption} amount={formatAiCost(row.cost)} />
      ))}
    </Card>
  );
}
