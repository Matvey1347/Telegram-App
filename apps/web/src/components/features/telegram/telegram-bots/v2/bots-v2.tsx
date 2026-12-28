"use client";

import { useRouter } from "next/navigation";
import type { UseQueryResult } from "@tanstack/react-query";
import { Settings } from "lucide-react";
import type {
  SupportBotView,
  SupportProduct,
  TelegramBotRuntimeEnvironment,
} from "@telegram-system/shared";
import { CardMenuLink } from "@/components/ui/card-actions-menu";
import { ErrorState } from "@/components/ui/primitives";
import { QueryContentState } from "@/components/ui/query-content-state";
import { AddButton, PageHeader, SegmentedControl } from "@/components/ui/v2/primitives";
import type { TelegramBot } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { SystemBotProfile } from "../system-bot-profile";
import { useSystemBot } from "../use-system-bot";
import { ManagedBotCard, SystemBotCardV2 } from "./bot-card-v2";
import { SupportInboxV2 } from "./support-inbox-v2";
import { useUiText } from "@/i18n/ui-text";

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

/** Bots of the v2 design: a card per bot with its figures, versions and support; Groshly opens its panel. */
export function BotsV2(props: BotsV2Props) {
  const tx = useUiText();
  const { tab, product, onProduct, supportBots, botsQuery, onConnect } = props;
  const router = useRouter();
  const ru = useOptionalI18n()?.locale === "ru";
  const system = useSystemBot();
  const bots = botsQuery.data ?? [];
  const systemBot = system.systemBot?.runtimes.length ? system.systemBot : null;
  const openSupport = (value: SupportProduct) => {
    onProduct(value);
    router.push("/telegram-bots?tab=support", { scroll: false });
  };
  const supportOf = (value: SupportProduct) => supportBots.find((item) => item.product === value);

  const open = supportBots.reduce((total, item) => total + item.open, 0);
  return (
    <div className="space-y-4">
      <PageHeader
        title={ru ? "Боты" : "Telegram Bots"}
        action={tab === "bots" ? <AddButton label={ru ? "Подключить бота" : "Connect bot"} onClick={onConnect} /> : undefined}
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
        <SupportInboxV2 product={product} onProduct={onProduct} />
      ) : (
        <>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {systemBot ? (
              <SystemBotCardV2 system={system} support={supportOf("NEXELOQ")} onSupport={openSupport} />
            ) : system.overview.isError ? (
              <ErrorState text={tx("Could not load system bot analytics.")} onRetry={() => void system.overview.refetch()} />
            ) : null}
            {!bots.length && !botsQuery.isLoading && !botsQuery.isError ? (
              // Nothing to list: one line, and only once it is known there is no system bot either.
              !systemBot && system.overview.isSuccess ? (
                <p className="text-sm text-neutral-400">{ru ? "Подключённых ботов пока нет." : "No connected bots yet."}</p>
              ) : null
            ) : <QueryContentState
              isLoading={botsQuery.isLoading}
              isError={botsQuery.isError}
              isEmpty={!bots.length}
              loadingText={tx("Loading bots")}
              errorText={tx("Failed to load Telegram bots.")}
              emptyText=""
            >
              {bots.map((item) => (
                <ManagedBotCard key={item.id} {...props} bot={item} support={supportOf("GROSHLY")} onSupport={openSupport} />
              ))}
            </QueryContentState>}
          </div>
          <SystemBotProfile system={system} />
        </>
      )}
    </div>
  );
}
