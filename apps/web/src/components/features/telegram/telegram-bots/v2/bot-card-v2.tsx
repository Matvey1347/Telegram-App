"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeftRight, ChartNoAxesCombined, Headphones, Pencil, RefreshCw, Server, Trash2, UserRoundPen } from "lucide-react";
import type { SupportBotView, SupportProduct, TelegramBotRuntimeEnvironment, TelegramBotRuntimeSummary } from "@telegram-system/shared";
import { CardMenuAction, CardMenuLink } from "@/components/ui/card-actions-menu";
import type { TelegramBot } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { RuntimeDetails, RuntimeSetupState } from "../bot-card-shell";
import { BotRuntimeAvatar } from "../bot-runtime-avatar";
import { financeBotAdminHref } from "../finance/finance-bot-admin-routes";
import type { useSystemBot } from "../use-system-bot";
import { BotCardFrame, BotStatusLine, BotSupportView, type BotView } from "./bot-card-frame";
import { AccessFigures, AudienceFigures, FinanceFigures } from "./bot-figures";
import { botAvatarUrl, botName, nexeloqMark, userName } from "./bot-presentation";
import { botStatus, savedError } from "./bot-status";
import type { BotsV2Props } from "./bots-v2";
import { useBotText } from "./use-bot-text";

type SupportProps = {
  support?: SupportBotView;
  onSupport: (product: SupportProduct) => void;
};

const caption = (...parts: Array<string | null>) => parts.filter(Boolean).join(" · ");

/** A bot this API runs shows its live details; any other one only what is known about it here. */
function RuntimeState({ bot, runtime, ru }: { bot: TelegramBot; runtime: TelegramBotRuntimeSummary; ru: boolean }) {
  const say = useBotText();
  if (runtime.isProcessOwner)
    return (
      <div className="relative z-10 *:mt-0!">
        <RuntimeDetails runtime={runtime} appType={bot.applicationType} botId={bot.id} hideEnvironmentLabel={bot.runtimes.length === 1} ru={ru} />
      </div>
    );
  const error = savedError(runtime);
  return (
    <>
      <BotStatusLine status={botStatus(runtime)} />
      {error ? (
        <p className={`text-[13px] wrap-anywhere ${runtime.runtimeStatus === "ERROR" ? "text-rose-300" : "text-neutral-500"}`}>
          {say("botsV2.lastError", { error })}
        </p>
      ) : null}
    </>
  );
}

export function ManagedBotCard({ bot, support, onSupport, checking, ...actions }: BotsV2Props & SupportProps & { bot: TelegramBot }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const say = useBotText();
  const [view, setView] = useState<BotView>(
    () => (bot.runtimes.find((item) => item.environment === "PRODUCTION") ?? bot.runtimes[0])?.environment ?? "PRODUCTION",
  );
  const [environment, setEnvironment] = useState<TelegramBotRuntimeEnvironment>(view === "LOCAL" ? "LOCAL" : "PRODUCTION");
  const runtime = bot.runtimes.find((item) => item.environment === environment);
  const finance = bot.applicationType === "FINANCE";
  const href = finance ? financeBotAdminHref(bot.id, "overview", environment) : undefined;
  const refreshing = checking?.id === bot.id && checking.environment === environment;
  const other = bot.runtimes[0]?.environment === "LOCAL" ? "PRODUCTION" : "LOCAL";
  const showSupport = view === "SUPPORT" && support;
  let menu: ReactNode;
  if (href)
    menu = (
      <>
        <CardMenuLink href={href} label={say("botsV2.openPanel")} icon={<ChartNoAxesCombined size={16} />} />
        {support ? <CardMenuAction label={say("botsV2.openSupport")} icon={<Headphones size={16} />} onClick={() => onSupport("GROSHLY")} /> : null}
      </>
    );
  else
    menu = (
      <>
        <CardMenuAction
          label={say("botsV2.refresh")}
          icon={<RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />}
          disabled={!runtime || refreshing}
          onClick={() => actions.onCheck(bot.id, environment)}
        />
        <CardMenuAction label={say(runtime ? "botsV2.editToken" : "botsV2.addToken")} icon={<Pencil size={16} />} onClick={() => actions.onConfigureRuntime(bot, environment)} />
        {bot.runtimes.length === 1 ? (
          <CardMenuAction label={say(other === "LOCAL" ? "botsV2.addLocal" : "botsV2.addProduction")} icon={<Server size={16} />} onClick={() => actions.onConfigureRuntime(bot, other)} />
        ) : null}
        <CardMenuAction label={say("botsV2.editBot")} icon={<UserRoundPen size={16} />} disabled={!runtime} onClick={() => actions.onEditProfile(bot, environment)} />
        <CardMenuAction label={say("botsV2.changeApp")} icon={<ArrowLeftRight size={16} />} onClick={() => actions.onSwitch(bot)} />
        <CardMenuAction label={say("botsV2.deleteBot")} icon={<Trash2 size={16} />} danger onClick={() => actions.onRequestDelete(bot, environment)} />
      </>
    );
  return (
    <BotCardFrame
      avatar={<BotRuntimeAvatar type={bot.applicationType} avatarUrl={botAvatarUrl(bot, runtime)} />}
      name={botName(bot, runtime)}
      caption={caption(userName(runtime?.username), finance ? "Groshly" : say("botsV2.channelAccess"))}
      href={href}
      menu={menu}
      view={view}
      onView={(next) => {
        setView(next);
        if (next !== "SUPPORT") setEnvironment(next);
      }}
      support={finance ? support : undefined}
    >
      {showSupport ? (
        <BotSupportView support={support} onOpen={() => onSupport("GROSHLY")} />
      ) : (
        <>
          {runtime ? (
            <RuntimeState bot={bot} runtime={runtime} ru={ru} />
          ) : finance ? (
            // Groshly versions come from the server configuration, there is no token to add here.
            <p className="text-[13px] text-neutral-500">{say("botsV2.notConnected")}</p>
          ) : (
            <div className="relative z-10">
              <RuntimeSetupState environment={environment} onConfigure={() => actions.onConfigureRuntime(bot, environment)} ru={ru} />
            </div>
          )}
          {!runtime ? null : finance ? (
            <FinanceFigures botId={bot.id} environment={environment} metrics={bot.applicationSummary?.finance?.[environment]} shared={bot.runtimes.length > 1} />
          ) : (
            <AccessFigures summary={bot.channelAccessSummary} />
          )}
        </>
      )}
    </BotCardFrame>
  );
}

export function SystemBotCardV2({ system, support, onSupport }: SupportProps & { system: ReturnType<typeof useSystemBot> }) {
  const say = useBotText();
  const { systemBot, refresh, setEditingEnvironment } = system;
  const runtimes = systemBot?.runtimes ?? [];
  const [environment, setEnvironment] = useState<TelegramBotRuntimeEnvironment>(
    () => (runtimes.find((item) => item.environment === "PRODUCTION") ?? runtimes[0])?.environment ?? "PRODUCTION",
  );
  const [view, setView] = useState<BotView>(environment);
  const runtime = runtimes.find((item) => item.environment === environment);
  const name = runtime?.name || runtime?.username || "Nexeloq";
  return (
    <BotCardFrame
      avatar={<BotRuntimeAvatar type="NONE" avatarUrl={nexeloqMark} />}
      name={name}
      caption={caption(userName(runtime?.username), say("botsV2.systemBot"))}
      menu={
        <>
          <CardMenuAction label={say("botsV2.refreshTelegram")} icon={<RefreshCw size={16} />} disabled={!runtime?.configured} onClick={() => void refresh()} />
          <CardMenuAction label={say("botsV2.editBot")} icon={<Pencil size={16} />} disabled={!runtime?.configured} onClick={() => setEditingEnvironment(environment)} />
          {support ? <CardMenuAction label={say("botsV2.openSupport")} icon={<Headphones size={16} />} onClick={() => onSupport("NEXELOQ")} /> : null}
        </>
      }
      view={view}
      onView={(next) => {
        setView(next);
        if (next !== "SUPPORT") setEnvironment(next);
      }}
      support={support}
    >
      {view === "SUPPORT" && support ? (
        <BotSupportView support={support} onOpen={() => onSupport("NEXELOQ")} />
      ) : runtime ? (
        <>
          <BotStatusLine
            status={
              runtime.configured
                ? { tone: "paid", label: "botsV2.connected" }
                : { tone: "muted", label: "botsV2.viewOnly", hint: "botsV2.viewOnlyHint" }
            }
          />
          <AudienceFigures registered={systemBot?.analytics.registeredUsers} active={systemBot?.analytics.activeUsers} />
        </>
      ) : (
        <p className="text-[13px] text-neutral-500">{say("botsV2.notConnected")}</p>
      )}
    </BotCardFrame>
  );
}
