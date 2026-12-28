"use client";

import { useState } from "react";
import { Pencil, RefreshCw } from "lucide-react";
import type {
  SupportBotView,
  TelegramBotApplicationType,
  TelegramBotRuntimeEnvironment,
} from "@telegram-system/shared";
import type { ReactNode } from "react";
import { ErrorState } from "@/components/ui/primitives";
import { configuredBotsApi } from "@/lib/features/telegram/configured-bots-api";
import { BotRuntimeAvatar } from "./bot-runtime-avatar";
import { BotRuntimeEnvironmentTabs } from "./bot-runtime-environment-tabs";
import { SystemBotProfile } from "./system-bot-profile";
import { useSystemBot } from "./use-system-bot";
import {
  TelegramCardActionsMenu,
  TelegramCardMenuAction,
} from "../telegram/telegram-card-actions-menu";

import { BotSupportPanel } from "./telegram-support-inbox";
import { BotAudienceMetrics } from "./bot-audience-metrics";
import { SupportBotIdentity } from "./support-bot-identity";
import { useUiText } from "@/i18n/ui-text";

export function ConfiguredBotCards({
  support,
  children,
}: {
  support?: SupportBotView;
  children?: ReactNode;
}) {
  const tx = useUiText();
  const system = useSystemBot();
  const { overview, systemBot, refresh, setEditingEnvironment } = system;
  if (!children && !overview.isError && !systemBot?.runtimes.length)
    return null;
  return (
    <section aria-label={tx("Configured bots")} className="space-y-3">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {systemBot?.runtimes.length ? (
          <SystemBotCard
            data={systemBot}
            avatarRefreshKey={overview.dataUpdatedAt}
            onRefresh={refresh}
            onEdit={setEditingEnvironment}
            support={support}
          />
        ) : overview.isError ? (
          <ErrorState text={tx("Could not load system bot analytics.")} onRetry={() => void overview.refetch()} />
        ) : null}
        {children}
      </div>
      <SystemBotProfile system={system} />
    </section>
  );
}

function SystemBotCard({
  data,
  avatarRefreshKey,
  onRefresh,
  onEdit,
  support,
}: {
  data: NonNullable<
    Awaited<ReturnType<typeof configuredBotsApi.overview>>["systemBot"]
  >;
  avatarRefreshKey: number;
  onRefresh: () => Promise<void>;
  support?: SupportBotView;
  onEdit: (environment: "LOCAL" | "PRODUCTION") => void;
}) {
  const tx = useUiText();
  const [environment, setEnvironment] = useState<"LOCAL" | "PRODUCTION">(
    data.runtimes.find((runtime) => runtime.selected)?.environment ??
      data.runtimes[0]?.environment ??
      "PRODUCTION",
  );
  const bot = data.runtimes.find(
    (runtime) => runtime.environment === environment,
  );
  return (
    <BotAnalyticsCard
      title={bot?.name || bot?.username || tx("System Bot")}
      appType="NONE"
      runtimes={data.runtimes}
      environment={environment}
      onEnvironmentChange={setEnvironment}
      avatarRefreshKey={avatarRefreshKey}
      support={support}
      actions={
        <TelegramCardActionsMenu label={tx("System bot actions")}>
          <TelegramCardMenuAction
            label={tx("Refresh from Telegram")}
            icon={<RefreshCw size={17} />}
            onClick={() => void onRefresh()}
          />
          <TelegramCardMenuAction
            label={tx("Edit bot")}
            icon={<Pencil size={17} />}
            onClick={() => onEdit(environment)}
          />
        </TelegramCardActionsMenu>
      }
    >
      <BotAudienceMetrics
        label={tx("System bot audience")}
        registered={data.analytics.registeredUsers}
        active={data.analytics.activeUsers}
      />
    </BotAnalyticsCard>
  );
}

function BotAnalyticsCard({
  title,
  appType,
  runtimes,
  environment,
  onEnvironmentChange,
  avatarRefreshKey,
  actions,
  support,
  children,
}: {
  title: string;
  appType: TelegramBotApplicationType;
  runtimes: Array<{
    environment: "LOCAL" | "PRODUCTION";
    username: string | null;
    name: string | null;
    description?: string | null;
    avatarUrl: string | null;
    configured: boolean;
    selected: boolean;
  }>;
  environment: TelegramBotRuntimeEnvironment;
  onEnvironmentChange: (environment: TelegramBotRuntimeEnvironment) => void;
  avatarRefreshKey: number;
  actions?: ReactNode;
  support?: SupportBotView;
  children: ReactNode;
}) {
  const tx = useUiText();
  const runtime = runtimes.find((item) => item.environment === environment);
  const [supportSelected, setSupportSelected] = useState(false);
  const showSupport = supportSelected;
  return (
    <article className="rounded-lg border border-neutral-800 bg-neutral-950 p-3 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        {showSupport ? (
          <SupportBotIdentity product="NEXELOQ" bot={support} />
        ) : (
          <div className="flex min-w-0 items-start gap-3">
            <BotRuntimeAvatar
              type={appType}
              avatarUrl={runtime?.avatarUrl}
              refreshKey={avatarRefreshKey}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold text-white">{title}</h3>
                <span
                  className={`inline-flex rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                    appType === "FINANCE"
                      ? "border-emerald-800 bg-emerald-950/50 text-emerald-300"
                      : "border-sky-800 bg-sky-950/50 text-sky-300"
                  }`}
                >
                  {appType === "FINANCE" ? tx("Finance bot") : tx("System bot")}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-neutral-500">
                {runtime?.username
                  ? `@${runtime.username.replace(/^@/, "")}`
                  : tx("Not configured")}
              </p>
            </div>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-full border border-sky-800 bg-sky-950 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">{tx("ENV")}</span>
          {actions}
        </div>
      </div>
      <BotRuntimeEnvironmentTabs
        environment={environment}
        availableEnvironments={runtimes.map((item) => item.environment)}
        onChange={(next) => {
          onEnvironmentChange(next);
          setSupportSelected(false);
        }}
        support={{
          selected: supportSelected,
          open: support?.open,
          needsReply: support?.needsReply,
          onSelect: () => setSupportSelected(true),
        }}
      />
      {showSupport ? (
        <BotSupportPanel bot={support} />
      ) : (
        <div className="mt-3">{children}</div>
      )}
    </article>
  );
}
