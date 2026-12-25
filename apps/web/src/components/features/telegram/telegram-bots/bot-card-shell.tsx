"use client";

import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ChartNoAxesCombined,
  CheckCircle2,
  CircleX,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Server,
  Settings,
  UserRoundPen,
  Trash2,
} from "lucide-react";
import type {
  SupportBotView,
  TelegramBotApplicationType,
  TelegramBotRuntimeEnvironment,
  TelegramBotRuntimeSummary,
} from "@telegram-system/shared";
import type { TelegramBot } from "@/lib/api";
import { Button, Tooltip } from "@/components/ui/primitives";
import {
  TelegramCardActionsMenu,
  TelegramCardMenuAction,
  TelegramCardMenuLink,
} from "../telegram/telegram-card-actions-menu";
import { runtimeAppPresentation } from "./runtime-app-presentation";
import { BotRuntimeAvatar } from "./bot-runtime-avatar";
import { BotRuntimeEnvironmentTabs } from "./bot-runtime-environment-tabs";
import { BotSupportPanel } from "./telegram-support-inbox";
import { SupportBotIdentity } from "./support-bot-identity";

export function BotCardShell({
  bot,
  checkingEnvironment,
  onCheck,
  onRequestDelete,
  onSwitch,
  onConfigureRuntime,
  onEditProfile,
  support,
  children,
}: {
  bot: TelegramBot;
  checkingEnvironment: TelegramBotRuntimeEnvironment | null;
  onCheck: (environment: TelegramBotRuntimeEnvironment) => void;
  onRequestDelete: (environment: TelegramBotRuntimeEnvironment) => void;
  onSwitch: () => void;
  onConfigureRuntime: (environment: TelegramBotRuntimeEnvironment) => void;
  onEditProfile?: (environment: TelegramBotRuntimeEnvironment) => void;
  support?: SupportBotView;
  children: ReactNode;
}) {
  const hasSingleRuntime = bot.runtimes.length === 1;
  const [environment, setEnvironment] = useState<TelegramBotRuntimeEnvironment>(
    () => bot.runtimes[0]?.environment ?? "PRODUCTION",
  );
  const runtime = bot.runtimes.find((item) => item.environment === environment);
  const [supportSelected, setSupportSelected] = useState(false);
  const showSupport = supportSelected && bot.applicationType === "FINANCE";
  const additionalEnvironment =
    environment === "LOCAL" ? "PRODUCTION" : "LOCAL";
  const appType = bot.applicationType;
  const currentApp = bot.applications.find((option) => option.type === appType);
  const configureHref =
    appType === "FINANCE" ? `/telegram-bots/${bot.id}/finance?environment=${environment}` : null;

  return (
    <article className="rounded-lg border border-neutral-800 bg-neutral-950 p-3 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        {showSupport ? (
          <SupportBotIdentity product="GROSHLY" bot={support} />
        ) : (
          <div className="flex min-w-0 items-center gap-3">
            <BotRuntimeAvatar
              type={appType}
              avatarUrl={
                appType === "FINANCE"
                  ? environment === "LOCAL"
                    ? "/brand/groshly-dev-icon.png"
                    : "/brand/groshly-icon.png"
                  : runtime?.avatarUrl
              }
            />
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold text-white">
                {runtime?.firstName || bot.label}
              </h3>
              <p className="truncate text-sm text-neutral-400">
                {runtime?.username
                  ? `@${runtime.username.replace(/^@/, "")}`
                  : runtime
                    ? "No public username"
                    : "Local test bot is not configured"}
              </p>
            </div>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-2">
          {appType === "FINANCE" && <span className="rounded-full border border-sky-800 bg-sky-950 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">ENV</span>}
          <TelegramCardActionsMenu
            label={`Actions for ${runtime?.firstName || bot.label}`}
          >
            {configureHref ? (
              <TelegramCardMenuLink
                href={configureHref}
                label={
                  appType === "FINANCE"
                    ? "Dashboard"
                    : `View ${currentApp?.label || applicationLabel(appType)}`
                }
                icon={
                  appType === "FINANCE" ? (
                    <ChartNoAxesCombined
                      data-testid="configure-bot-app-icon"
                      size={17}
                    />
                  ) : (
                    <Settings data-testid="configure-bot-app-icon" size={17} />
                  )
                }
              />
            ) : null}
            {appType !== "FINANCE" && (
              <>
                <TelegramCardMenuAction
                  label={
                    checkingEnvironment === environment ? "Refreshing" : "Refresh"
                  }
                  icon={
                    checkingEnvironment === environment ? (
                      <LoaderCircle className="animate-spin" size={17} />
                    ) : (
                      <RefreshCw size={17} />
                    )
                  }
                  disabled={!runtime || checkingEnvironment === environment}
                  onClick={() => onCheck(environment)}
                />
                <TelegramCardMenuAction
                  label={runtime ? "Edit token" : "Add token"}
                  icon={<Pencil size={17} />}
                  onClick={() => onConfigureRuntime(environment)}
                />
                {hasSingleRuntime ? (
                  <TelegramCardMenuAction
                    label={`Add ${additionalEnvironment === "LOCAL" ? "local" : "production"} version`}
                    icon={<Server size={17} />}
                    onClick={() => onConfigureRuntime(additionalEnvironment)}
                  />
                ) : null}
                <TelegramCardMenuAction
                  label="Edit bot"
                  icon={<UserRoundPen size={17} />}
                  disabled={!runtime}
                  onClick={() => onEditProfile?.(environment)}
                />
                <TelegramCardMenuAction
                  label="Change app"
                  icon={
                    <ArrowLeftRight data-testid="change-bot-app-icon" size={17} />
                  }
                  onClick={onSwitch}
                />
                <div className="my-1 border-t border-neutral-800" />
                <TelegramCardMenuAction
                  label="Delete bot"
                  icon={<Trash2 size={17} />}
                  danger
                  onClick={() => onRequestDelete(environment)}
                />
              </>
            )}
          </TelegramCardActionsMenu>
        </div>
      </div>
      <BotRuntimeEnvironmentTabs
        environment={environment}
        availableEnvironments={bot.runtimes.map((item) => item.environment)}
        onChange={(next) => {
          setEnvironment(next);
          setSupportSelected(false);
        }}
        support={
          appType === "FINANCE"
            ? {
                selected: supportSelected,
                open: support?.open,
                needsReply: support?.needsReply,
                onSelect: () => setSupportSelected(true),
              }
            : undefined
        }
      />
      {showSupport ? (
        <BotSupportPanel bot={support} />
      ) : (
        <>
          {runtime ? (
            <RuntimeDetails
              runtime={runtime}
              appType={appType}
              botId={bot.id}
              hideEnvironmentLabel={hasSingleRuntime}
            />
          ) : (
            <RuntimeSetupState
              environment={environment}
              onConfigure={() => onConfigureRuntime(environment)}
            />
          )}
          {runtime || appType === "FINANCE" ? (
            <div className="mt-2 border-t border-neutral-800 pt-2">
              {children}
            </div>
          ) : null}
        </>
      )}
    </article>
  );
}

export function RuntimeSetupState({
  environment,
  onConfigure,
  ru = false,
}: {
  environment: TelegramBotRuntimeEnvironment;
  onConfigure: () => void;
  /** Russian v2 copy; classic keeps its English labels. */
  ru?: boolean;
}) {
  const copy = (ru ? RU_SETUP : EN_SETUP)[environment];
  return (
    <div className="mt-2 rounded-lg border border-dashed border-neutral-700 bg-neutral-900/60 p-2.5">
      <p className="text-sm font-medium text-neutral-100">
        {copy.title}
      </p>
      <p className="mt-1 text-xs text-neutral-400">
        {copy.hint}
      </p>
      <Button className="mt-2" onClick={onConfigure}>
        {copy.action}
      </Button>
    </div>
  );
}
export function RuntimeDetails({
  runtime,
  appType,
  botId,
  hideEnvironmentLabel,
  ru = false,
}: {
  runtime: TelegramBotRuntimeSummary;
  appType: TelegramBotApplicationType;
  botId: string;
  hideEnvironmentLabel: boolean;
  /** Russian v2 copy; classic keeps its English labels. */
  ru?: boolean;
}) {
  const statusLabel = runtimeStatusLabel(runtime);
  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <Tooltip content={runtimeStatusTooltip(runtime, ru)}>
          <StatusBadge tone={runtimeStatusTone(runtime)}>
            {statusLabel === "RUNNING" ? (
              <CheckCircle2 size={13} />
            ) : statusLabel === "STARTING" ? (
              <LoaderCircle className="animate-spin" size={13} />
            ) : (
              <CircleX size={13} />
            )}
            {ru ? RU_STATUS[statusLabel] : statusLabel}
          </StatusBadge>
        </Tooltip>
        <StatusBadge tone={appType === "NONE" ? "muted" : "info"}>
          {runtimeAppPresentation(appType).emoji} {applicationLabel(appType, ru)}
        </StatusBadge>
        {appType === "FINANCE" ? (
          <span className="ml-auto text-xs text-neutral-500">
            {ru ? "Приложение Finance:" : "Finance App:"}{" "}
            <RuntimeAppLink
              runtime={runtime}
              url={financeAppUrl(runtime, appType, botId)}
              ru={ru}
            />
          </span>
        ) : null}
      </div>
      {!runtime.isProcessOwner ? (
        <p className="mt-2 rounded-lg border border-neutral-700 bg-neutral-900/60 p-2 text-xs text-neutral-300">
          {ru
            ? `${hideEnvironmentLabel ? "Бот" : runtime.environment === "LOCAL" ? "Локальная версия" : "Рабочая версия"} не запущена в этом процессе API. Сохранённый webhook не считается активным.`
            : `${hideEnvironmentLabel ? "This bot is" : `${runtime.environment === "LOCAL" ? "Local" : "Production"} runtime is`} not running in this API process. Its saved webhook is not treated as live.`}
        </p>
      ) : null}
      {runtime.isProcessOwner &&
      runtime.environment === "PRODUCTION" &&
      runtime.runtimeStatus !== "ACTIVE" ? (
        <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-100">
          {ru
            ? "Токен сохранён. Разверните рабочий API с публичным webhook URL, чтобы активировать этот runtime."
            : `${hideEnvironmentLabel ? "Token" : "Production token"} is saved. Deploy the production API with its public webhook URL to activate this runtime.`}
        </p>
      ) : null}
      {runtime.isProcessOwner &&
      runtime.environment === "LOCAL" &&
      runtime.runtimeStatus !== "ACTIVE" ? (
        <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-100">
          {ru ? (
            <>
              Токен сохранён. Запустите <code className="rounded bg-amber-950/40 px-1">pnpm dev:bots</code> на этом компьютере, чтобы поднять локальный API, веб-приложение и ngrok; доступный webhook тогда зарегистрируется автоматически.
            </>
          ) : (
            <>
              {hideEnvironmentLabel ? "Token" : "Local token"} is saved. Run{" "}
              <code className="rounded bg-amber-950/40 px-1">pnpm dev:bots</code> on
              this computer to start the local API, web app and ngrok; the reachable
              webhook is then registered automatically.
            </>
          )}
        </p>
      ) : null}
      {runtime.lastRuntimeError || runtime.lastErrorMessage ? (
        <div className="mt-2 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-100">
          <AlertTriangle className="mt-0.5 shrink-0" size={16} />
          <span className="min-w-0 break-words">
            {runtime.lastRuntimeError || runtime.lastErrorMessage}
          </span>
        </div>
      ) : null}
    </>
  );
}
function RuntimeAppLink({
  runtime,
  url,
  ru,
}: {
  runtime: TelegramBotRuntimeSummary;
  url: string | null;
  ru: boolean;
}) {
  const running = runtime.isProcessOwner && runtime.runtimeStatus === "ACTIVE";
  if (!running || !url) return <>{ru ? "не запущено" : "NOT RUNNING"}</>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="break-all text-sky-300 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      {ru ? "запущено" : "RUNNING"}
    </a>
  );
}
function financeAppUrl(
  runtime: TelegramBotRuntimeSummary,
  appType: TelegramBotApplicationType,
  botId: string,
) {
  if (appType !== "FINANCE") return null;
  const knownUrl =
    runtime.miniApp.actualUrl ||
    runtime.miniApp.expectedUrl ||
    runtime.webApp.url;
  if (knownUrl) return knownUrl;
  // `dev:bots` has one public gateway: its webhook base and Mini App base are
  // deliberately the same. This exposes a usable local link before a manual
  // runtime check has persisted BotFather/menu-button state.
  if (runtime.environment !== "LOCAL" || !runtime.webhookUrl) return null;
  const marker = "/api/telegram/bots/runtime/";
  const index = runtime.webhookUrl.indexOf(marker);
  if (index < 0) return null;
  return `${runtime.webhookUrl.slice(0, index)}/finance/${encodeURIComponent(botId)}`;
}
function StatusBadge({
  tone,
  children,
}: {
  tone: "success" | "warning" | "danger" | "muted" | "info";
  children: ReactNode;
}) {
  const cls =
    tone === "success"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
      : tone === "warning"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
        : tone === "danger"
          ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
          : tone === "info"
            ? "border-sky-500/30 bg-sky-500/10 text-sky-200"
            : "border-neutral-700 bg-neutral-900 text-neutral-300";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs ${cls}`}
    >
      {children}
    </span>
  );
}
export function runtimeStatusLabel(runtime: TelegramBotRuntimeSummary) {
  if (runtime.isProcessOwner && runtime.runtimeStatus === "STARTING") {
    return "STARTING";
  }
  if (runtime.isProcessOwner && runtime.runtimeStatus === "ERROR") {
    return "ERROR";
  }
  return webhookIsRunning(runtime) ? "RUNNING" : "STOPPED";
}
export function runtimeStatusTone(runtime: TelegramBotRuntimeSummary) {
  const label = runtimeStatusLabel(runtime);
  return label === "RUNNING"
    ? "success"
    : label === "STARTING"
      ? "warning"
      : "danger";
}
function webhookIsRunning(runtime: TelegramBotRuntimeSummary) {
  return (
    runtime.isProcessOwner &&
    runtime.runtimeStatus === "ACTIVE" &&
    runtime.webhookConnectionStatus === "CONNECTED"
  );
}
const RU_STATUS: Record<ReturnType<typeof runtimeStatusLabel>, string> = {
  RUNNING: "работает",
  STARTING: "запускается",
  ERROR: "ошибка",
  STOPPED: "выключен",
};
function runtimeStatusTooltip(runtime: TelegramBotRuntimeSummary, ru: boolean) {
  const label = runtimeStatusLabel(runtime);
  if (ru) {
    if (label === "RUNNING") return "Runtime активен, webhook подключён.";
    if (label === "STARTING") return "Runtime запускается.";
    if (label === "ERROR") return "Runtime остановлен из-за ошибки.";
    return "Runtime или его webhook остановлен.";
  }
  if (label === "RUNNING") {
    return "Runtime is active and its webhook is connected.";
  }
  if (label === "STARTING") return "Runtime is starting.";
  if (label === "ERROR") return "Runtime stopped because of an error.";
  return "Runtime or its webhook is stopped.";
}
const EN_SETUP: Record<TelegramBotRuntimeEnvironment, { title: string; hint: string; action: string }> = {
  LOCAL: {
    title: "Local bot is not configured",
    hint: "Connect a separate BotFather test token for this machine. It is kept separate from production.",
    action: "Connect local test bot",
  },
  PRODUCTION: {
    title: "Production bot is not configured",
    hint: "Connect the production BotFather token to make this runtime available.",
    action: "Connect production bot",
  },
};
const RU_SETUP: typeof EN_SETUP = {
  LOCAL: {
    title: "Локальный бот не настроен",
    hint: "Подключите для этого компьютера отдельный тестовый токен BotFather. Он хранится отдельно от рабочего.",
    action: "Подключить локального бота",
  },
  PRODUCTION: {
    title: "Рабочий бот не настроен",
    hint: "Подключите рабочий токен BotFather, чтобы бот заработал.",
    action: "Подключить рабочего бота",
  },
};
function applicationLabel(type: TelegramBotApplicationType, ru: boolean) {
  if (type === "FINANCE") return "Finance";
  return ru ? "Доступ" : "Access";
}
