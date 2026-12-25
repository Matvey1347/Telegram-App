"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  ChartNoAxesCombined,
  Headphones,
  Pencil,
  RefreshCw,
  Server,
  Trash2,
  UserRoundPen,
} from "lucide-react";
import type {
  SupportBotView,
  SupportProduct,
  TelegramBotRuntimeEnvironment,
} from "@telegram-system/shared";
import { CardActionsMenu, CardMenuLink } from "@/components/ui/card-actions-menu";
import { Card, SegmentedControl, StatusPill } from "@/components/ui/v2/primitives";
import type { TelegramBot } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { RuntimeDetails, RuntimeSetupState } from "../bot-card-shell";
import { BotRuntimeAvatar } from "../bot-runtime-avatar";
import type { useSystemBot } from "../use-system-bot";
import { AccessFigures, AudienceFigures, FinanceFigures } from "./bot-figures";
import { botAvatarUrl, botName, botPurpose, userName } from "./bot-presentation";
import type { BotsV2Props } from "./bots-v2";

type SupportProps = {
  support?: SupportBotView;
  onSupport: (product: SupportProduct) => void;
};

const actionClass =
  "flex min-h-14 w-full items-center gap-3 border-b border-neutral-800 text-left text-[15px] font-[640] last:border-0 disabled:opacity-50";

function Action({ icon, label, danger, ...props }: {
  icon: ReactNode;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" {...props} className={`${actionClass} ${danger ? "text-rose-300" : ""}`}>
      <span aria-hidden>{icon}</span>
      {label}
    </button>
  );
}

function SupportAction({ product, support, onSupport }: SupportProps & { product: SupportProduct }) {
  const ru = useOptionalI18n()?.locale === "ru";
  if (!support) return null;
  return (
    <Action
      icon={<Headphones size={18} />}
      label={
        ru
          ? `Обращения: ${support.open} открыто, ${support.needsReply} ждут ответа`
          : `Requests: ${support.open} open, ${support.needsReply} awaiting reply`
      }
      onClick={() => onSupport(product)}
    />
  );
}

function CardHead({ avatar, title, caption, menu }: { avatar: ReactNode; title: string; caption: string; menu?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      {avatar}
      <div className="min-w-0 flex-1 wrap-anywhere">
        <h1 className="text-[22px] font-[710]">{title}</h1>
        <p className="text-[13px] text-neutral-500">{caption}</p>
      </div>
      {menu}
    </div>
  );
}

function EnvironmentTabs({ value, options, onChange }: {
  value: TelegramBotRuntimeEnvironment;
  options: TelegramBotRuntimeEnvironment[];
  onChange: (value: TelegramBotRuntimeEnvironment) => void;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  if (options.length < 2) return null;
  return (
    <SegmentedControl
      tabs
      ariaLabel={ru ? "Версия бота" : "Bot version"}
      value={value}
      onChange={onChange}
      options={options.map((option) => ({
        value: option,
        label: option === "LOCAL" ? (ru ? "Локальная" : "Local") : ru ? "Рабочая" : "Production",
      }))}
    />
  );
}

export function ManagedBotCard({ bot, support, onSupport, checking, ...actions }: BotsV2Props & SupportProps & { bot: TelegramBot }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [environment, setEnvironment] = useState<TelegramBotRuntimeEnvironment>(
    () =>
      bot.runtimes.find((item) => item.environment === "PRODUCTION")?.environment ??
      bot.runtimes[0]?.environment ??
      "PRODUCTION",
  );
  const runtime = bot.runtimes.find((item) => item.environment === environment);
  const finance = bot.applicationType === "FINANCE";
  const summary = bot.applicationSummary?.finance;
  const metrics = summary?.[environment];
  const refreshing = checking?.id === bot.id && checking.environment === environment;
  const other = bot.runtimes[0]?.environment === "LOCAL" ? "PRODUCTION" : "LOCAL";
  return (
    <>
      <CardHead
        avatar={<BotRuntimeAvatar type={bot.applicationType} avatarUrl={botAvatarUrl(bot, runtime)} />}
        title={botName(bot, runtime)}
        caption={[userName(runtime?.username), botPurpose(bot.applicationType, ru)].filter(Boolean).join(" · ")}
        menu={finance ? (
          <CardActionsMenu label={ru ? "Ещё" : "More"} triggerClassName="nx-more">
            <CardMenuLink
              href={`/telegram-bots/${bot.id}/finance?environment=${environment}`}
              label={ru ? "Аналитика" : "Analytics"}
              icon={<ChartNoAxesCombined size={16} />}
            />
          </CardActionsMenu>
        ) : null}
      />
      <EnvironmentTabs
        value={environment}
        options={finance ? bot.runtimes.map((item) => item.environment) : ["PRODUCTION", "LOCAL"]}
        onChange={setEnvironment}
      />
      <Card>
        {runtime ? (
          <RuntimeDetails runtime={runtime} appType={bot.applicationType} botId={bot.id} hideEnvironmentLabel={bot.runtimes.length === 1} ru={ru} />
        ) : (
          <RuntimeSetupState environment={environment} onConfigure={() => actions.onConfigureRuntime(bot, environment)} ru={ru} />
        )}
        {runtime || finance ? (
          <div className="mt-3">
            {finance ? (
              <FinanceFigures botId={bot.id} environment={environment} metrics={metrics} />
            ) : (
              <AccessFigures summary={bot.channelAccessSummary} />
            )}
          </div>
        ) : null}
      </Card>
      {finance && !support ? null : <Card>
        {finance ? (
          <SupportAction product="GROSHLY" support={support} onSupport={onSupport} />
        ) : (
          <>
            <Action
              icon={<RefreshCw size={18} className={refreshing ? "animate-spin" : ""} />}
              label={ru ? "Проверить связь" : "Refresh"}
              disabled={!runtime || refreshing}
              onClick={() => actions.onCheck(bot.id, environment)}
            />
            <Action
              icon={<Pencil size={18} />}
              label={runtime ? (ru ? "Сменить токен" : "Edit token") : ru ? "Добавить токен" : "Add token"}
              onClick={() => actions.onConfigureRuntime(bot, environment)}
            />
            {bot.runtimes.length === 1 ? (
              <Action
                icon={<Server size={18} />}
                label={
                  other === "LOCAL"
                    ? ru ? "Подключить локальную версию" : "Add local version"
                    : ru ? "Подключить рабочую версию" : "Add production version"
                }
                onClick={() => actions.onConfigureRuntime(bot, other)}
              />
            ) : null}
            <Action
              icon={<UserRoundPen size={18} />}
              label={ru ? "Имя и описание" : "Edit bot"}
              disabled={!runtime}
              onClick={() => actions.onEditProfile(bot, environment)}
            />
            <Action icon={<ArrowLeftRight size={18} />} label={ru ? "Сменить назначение" : "Change app"} onClick={() => actions.onSwitch(bot)} />
            <Action icon={<Trash2 size={18} />} label={ru ? "Удалить бота" : "Delete bot"} danger onClick={() => actions.onRequestDelete(bot, environment)} />
          </>
        )}
      </Card>}
    </>
  );
}

export function SystemBotCardV2({ system, support, onSupport }: SupportProps & { system: ReturnType<typeof useSystemBot> }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { systemBot, refresh, setEditingEnvironment, overview } = system;
  const runtimes = systemBot?.runtimes ?? [];
  const [environment, setEnvironment] = useState<TelegramBotRuntimeEnvironment>(
    () => runtimes.find((item) => item.selected)?.environment ?? runtimes[0]?.environment ?? "PRODUCTION",
  );
  const runtime = runtimes.find((item) => item.environment === environment);
  return (
    <>
      <CardHead
        avatar={<BotRuntimeAvatar type="NONE" avatarUrl={runtime?.avatarUrl} refreshKey={overview.dataUpdatedAt} />}
        title={runtime?.name || runtime?.username || "System Bot"}
        caption={[userName(runtime?.username), ru ? "системный" : "system bot"].filter(Boolean).join(" · ")}
      />
      <EnvironmentTabs value={environment} options={runtimes.map((item) => item.environment)} onChange={setEnvironment} />
      <Card>
        <StatusPill
          tone={runtime?.configured ? "paid" : "muted"}
          value={runtime?.configured ? (ru ? "подключён" : "connected") : ru ? "не подключён" : "not connected"}
        />
        <div className="mt-3">
          <AudienceFigures
            registered={systemBot?.analytics.registeredUsers}
            active={systemBot?.analytics.activeUsers}
          />
        </div>
      </Card>
      <Card>
        <Action icon={<RefreshCw size={18} />} label={ru ? "Обновить из Telegram" : "Refresh from Telegram"} onClick={() => void refresh()} />
        <Action icon={<Pencil size={18} />} label={ru ? "Имя и описание" : "Edit bot"} onClick={() => setEditingEnvironment(environment)} />
        <SupportAction product="NEXELOQ" support={support} onSupport={onSupport} />
      </Card>
    </>
  );
}
