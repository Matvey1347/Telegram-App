"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { UseQueryResult } from "@tanstack/react-query";
import { Plus, Settings } from "lucide-react";
import type {
  SupportBotView,
  SupportProduct,
  TelegramBotRuntimeEnvironment,
} from "@telegram-system/shared";
import { CardMenuLink } from "@/components/ui/card-actions-menu";
import { ErrorState } from "@/components/ui/primitives";
import { QueryContentState } from "@/components/ui/query-content-state";
import { Button, PageHeader, Row, SegmentedControl, StatusPill } from "@/components/ui/v2/primitives";
import type { TelegramBot } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { BotRuntimeAvatar } from "../bot-runtime-avatar";
import { SystemBotProfile } from "../system-bot-profile";
import { TelegramSupportInbox } from "../telegram-support-inbox";
import { useSystemBot } from "../use-system-bot";
import { ManagedBotCard, SystemBotCardV2 } from "./bot-card-v2";
import { botAvatarUrl, botName, botPurpose, botStatus, userName } from "./bot-presentation";

export type BotsV2Props = {
  tab: "bots" | "support";
  product?: SupportProduct;
  onProduct: (product?: SupportProduct) => void;
  supportBots: SupportBotView[];
  botsQuery: UseQueryResult<TelegramBot[]>;
  checking?: { id: string; environment: TelegramBotRuntimeEnvironment } | null;
  onConnect: () => void;
  onCheck: (botId: string, environment: TelegramBotRuntimeEnvironment) => void;
  onRequestDelete: (bot: TelegramBot, environment: TelegramBotRuntimeEnvironment) => void;
  onSwitch: (bot: TelegramBot) => void;
  onConfigureRuntime: (bot: TelegramBot, environment: TelegramBotRuntimeEnvironment) => void;
  onEditProfile: (bot: TelegramBot, environment: TelegramBotRuntimeEnvironment) => void;
};

/** Bots of the v2 design: a list of rows; a row opens the bot card in place of the list. */
export function BotsV2(props: BotsV2Props) {
  const { tab, product, onProduct, supportBots, botsQuery, onConnect } = props;
  const router = useRouter();
  const ru = useOptionalI18n()?.locale === "ru";
  const system = useSystemBot();
  const [selected, setSelected] = useState<string | null>(null);
  const bots = botsQuery.data ?? [];
  const systemBot = system.systemBot?.runtimes.length ? system.systemBot : null;
  const systemRuntime =
    systemBot?.runtimes.find((item) => item.selected) ?? systemBot?.runtimes[0];
  const openSupport = (value: SupportProduct) => {
    setSelected(null);
    onProduct(value);
    router.push("/telegram-bots?tab=support", { scroll: false });
  };
  const bot = bots.find((item) => item.id === selected);

  if (tab === "bots" && (bot || (selected === "system" && systemBot))) {
    const support = supportBots.find(
      (item) => item.product === (bot ? "GROSHLY" : "NEXELOQ"),
    );
    return (
      <div className="space-y-3">
        <Button variant="secondary" onClick={() => setSelected(null)}>
          {ru ? "Все боты" : "All bots"}
        </Button>
        {bot ? (
          <ManagedBotCard {...props} bot={bot} support={support} onSupport={openSupport} />
        ) : (
          <SystemBotCardV2 system={system} support={support} onSupport={openSupport} />
        )}
        <SystemBotProfile system={system} />
      </div>
    );
  }

  const open = supportBots.reduce((total, item) => total + item.open, 0);
  return (
    <div className="space-y-4">
      <PageHeader
        title={ru ? "Боты" : "Telegram Bots"}
        menu={{
          label: ru ? "Ещё" : "More",
          children: (
            <CardMenuLink
              href="/telegram-bots/global-config"
              label={ru ? "Платежи для всех ботов" : "Global config"}
              icon={<Settings size={16} />}
            />
          ),
        }}
      />
      <SegmentedControl
        tabs
        ariaLabel={ru ? "Разделы ботов" : "Telegram Bots sections"}
        value={tab}
        onChange={(next) => {
          if (next !== tab)
            router.push(next === "support" ? "/telegram-bots?tab=support" : "/telegram-bots", { scroll: false });
        }}
        options={[
          { value: "bots", label: ru ? "Боты" : "Bots" },
          { value: "support", label: `${ru ? "Поддержка" : "Support"} · ${open}` },
        ]}
      />
      {tab === "support" ? (
        <TelegramSupportInbox product={product} onProduct={onProduct} />
      ) : (
        <>
          <Button className="w-full" onClick={onConnect}>
            <Plus size={18} aria-hidden />
            {ru ? "Подключить бота" : "Connect bot"}
          </Button>
          <div>
            {systemRuntime ? (
              <BotRow
                onOpen={() => setSelected("system")}
                avatar={<BotRuntimeAvatar type="NONE" avatarUrl={systemRuntime.avatarUrl} refreshKey={system.overview.dataUpdatedAt} />}
                title={systemRuntime.name || systemRuntime.username || "System Bot"}
                caption={[userName(systemRuntime.username), ru ? "системный" : "system"]}
                amount={`${systemBot!.analytics.registeredUsers} ${ru ? "чел." : "users"}`}
                status={
                  <StatusPill
                    tone={systemRuntime.configured ? "paid" : "muted"}
                    value={systemRuntime.configured ? (ru ? "подключён" : "connected") : ru ? "не подключён" : "not connected"}
                  />
                }
              />
            ) : system.overview.isError ? (
              <ErrorState text="Could not load system bot analytics." onRetry={() => void system.overview.refetch()} />
            ) : null}
            {!bots.length && !botsQuery.isLoading && !botsQuery.isError ? (
              // Nothing to list: one line, and only once it is known there is no system bot either.
              !systemRuntime && system.overview.isSuccess ? (
                <p className="text-sm text-neutral-400">{ru ? "Подключённых ботов пока нет." : "No connected bots yet."}</p>
              ) : null
            ) : <QueryContentState
              isLoading={botsQuery.isLoading}
              isError={botsQuery.isError}
              isEmpty={!bots.length}
              loadingText="Loading bots"
              errorText="Failed to load Telegram bots."
              emptyText=""
            >
              {bots.map((item) => {
                const runtime =
                  item.runtimes.find((entry) => entry.environment === "PRODUCTION") ?? item.runtimes[0];
                const finance = item.applicationSummary?.finance;
                const users = (finance?.PRODUCTION ?? finance?.LOCAL)?.registeredUsers;
                return (
                  <BotRow
                    key={item.id}
                    onOpen={() => setSelected(item.id)}
                    avatar={<BotRuntimeAvatar type={item.applicationType} avatarUrl={botAvatarUrl(item, runtime)} />}
                    title={botName(item, runtime)}
                    caption={[userName(runtime?.username), botPurpose(item.applicationType, ru)]}
                    amount={
                      item.applicationType === "FINANCE"
                        ? users !== undefined && `${users} ${ru ? "чел." : "users"}`
                        : `${item.channelAccessSummary.totalChannels} ${ru ? "кан." : "channels"}`
                    }
                    status={<StatusPill {...botStatus(runtime, ru)} />}
                  />
                );
              })}
            </QueryContentState>}
          </div>
        </>
      )}
    </div>
  );
}

function BotRow({ onOpen, caption, ...row }: {
  onOpen: () => void;
  avatar: ReactNode;
  title: string;
  caption: Array<string | null>;
  amount: ReactNode;
  status: ReactNode;
}) {
  return (
    <button type="button" className="block min-h-11 w-full border-b border-neutral-800 text-left last:border-0" onClick={onOpen}>
      <Row {...row} caption={caption.filter(Boolean).join(" · ")} />
    </button>
  );
}
